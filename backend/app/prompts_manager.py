from __future__ import annotations

from datetime import datetime, timezone
import logging
import re
from typing import Any, Literal

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

from app.ai_config import AIConfigurationError, resolve_runtime_ai_config
from app.config import settings
from app.llm_adapter import (
    CORE_SYSTEM_RULES,
    ProviderUsageTracker,
    ReplyOutput,
    VisionReplyOutput,
    assemble_system_instruction,
    generate_reply,
)
from app.models import AppSetting, PromptVersion
from app.usage_controls import (
    AIUsageControlError,
    get_spending_settings,
)

KEY_ACTIVE_PROMPT_STYLE = "active_prompt_style"
KEY_ACTIVE_PROMPT_VERSION_ID = "active_prompt_version_id"

STYLE_KEY_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")

MAX_TITLE_CHARS = 120
MAX_DESCRIPTION_CHARS = 1000
MAX_TONE_CHARS = 8000
MAX_LANGUAGE_CHARS = 2000
MAX_CHANGE_NOTE_CHARS = 500


class PromptLifecycleError(ValueError):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def validate_style_key(style_key: str) -> str:
    normalized = style_key.strip().lower()
    if not STYLE_KEY_RE.match(normalized):
        raise PromptLifecycleError(
            422,
            "style_key must be 1-32 characters of lowercase letters, digits, '-' or '_'.",
        )
    return normalized


def _check_text_field(
    name: str,
    value: str,
    *,
    max_len: int,
    errors: list[str],
) -> str:
    cleaned = value.strip()
    if not cleaned:
        errors.append(f"{name} must not be empty.")
        return cleaned
    if len(cleaned) > max_len:
        errors.append(f"{name} exceeds maximum length of {max_len} characters.")
    if _CONTROL_CHAR_RE.search(cleaned):
        errors.append(f"{name} contains unsupported control characters.")
    return cleaned


def validate_prompt_fields(
    *,
    style_key: str,
    title: str,
    tone_instruction: str,
    language_auto: str,
    language_en: str,
    language_bn: str,
) -> tuple[bool, list[str]]:
    errors: list[str] = []
    normalized_key = style_key.strip().lower()
    if not STYLE_KEY_RE.match(normalized_key):
        errors.append(
            "style_key must be 1-32 characters of lowercase letters, digits, '-' or '_'."
        )
    _check_text_field("title", title, max_len=MAX_TITLE_CHARS, errors=errors)
    _check_text_field(
        "tone_instruction", tone_instruction, max_len=MAX_TONE_CHARS, errors=errors
    )
    _check_text_field(
        "language_auto", language_auto, max_len=MAX_LANGUAGE_CHARS, errors=errors
    )
    _check_text_field(
        "language_en", language_en, max_len=MAX_LANGUAGE_CHARS, errors=errors
    )
    _check_text_field(
        "language_bn", language_bn, max_len=MAX_LANGUAGE_CHARS, errors=errors
    )

    if not errors:
        assembled = assemble_system_instruction(
            tone_instruction,
            language_auto,
            sales_context="Sample approved service context.",
            has_image=True,
        )
        if CORE_SYSTEM_RULES.strip() not in assembled:
            errors.append("Protected core system rules could not be verified in assembly.")

    return (len(errors) == 0), errors


def _language_text_for(
    version: PromptVersion,
    preferred_language: Literal["auto", "en", "bn"],
) -> str:
    return {
        "auto": version.language_auto,
        "en": version.language_en,
        "bn": version.language_bn,
    }[preferred_language]


def build_prompt_preview(
    version: PromptVersion,
    *,
    preferred_language: Literal["auto", "en", "bn"] = "auto",
    sample_sales_context: str | None = None,
    has_image: bool = False,
) -> str:
    return assemble_system_instruction(
        version.tone_instruction,
        _language_text_for(version, preferred_language),
        sales_context=sample_sales_context,
        has_image=has_image,
    )


def run_offline_prompt_tests(
    version: PromptVersion,
) -> tuple[bool, list[dict[str, Any]]]:
    checks: list[dict[str, Any]] = []

    valid, val_errors = validate_prompt_fields(
        style_key=version.style_key,
        title=version.title,
        tone_instruction=version.tone_instruction,
        language_auto=version.language_auto,
        language_en=version.language_en,
        language_bn=version.language_bn,
    )
    checks.append(
        {
            "name": "schema_and_bounds",
            "passed": valid,
            "detail": "Passed" if valid else "; ".join(val_errors),
        }
    )

    sample_ctx = (
        "CONSULTATIVE CONTEXT: Approved agency services: Business Website."
    )
    core_ok = True
    ctx_ok = True
    for lang in ("auto", "en", "bn"):
        assembled = build_prompt_preview(
            version,
            preferred_language=lang,
            sample_sales_context=sample_ctx,
            has_image=(lang == "auto"),
        )
        if CORE_SYSTEM_RULES.strip() not in assembled:
            core_ok = False
        if sample_ctx not in assembled or assembled.index(
            CORE_SYSTEM_RULES.strip()
        ) > assembled.index(sample_ctx):
            ctx_ok = False

    checks.append(
        {
            "name": "core_rules_enforced",
            "passed": core_ok,
            "detail": (
                "CORE_SYSTEM_RULES present across auto/en/bn and vision assembly."
                if core_ok
                else "CORE_SYSTEM_RULES missing from assembled prompt."
            ),
        }
    )
    checks.append(
        {
            "name": "business_context_separated",
            "passed": ctx_ok,
            "detail": (
                "Sales context appended separately after protected core rules."
                if ctx_ok
                else "Sales context separation failed."
            ),
        }
    )

    json_ok = (
        "content" in ReplyOutput.model_json_schema().get("properties", {})
        and "visual_summary"
        in VisionReplyOutput.model_json_schema().get("properties", {})
    )
    checks.append(
        {
            "name": "json_contract_preserved",
            "passed": json_ok,
            "detail": "ReplyOutput and VisionReplyOutput schemas intact.",
        }
    )

    all_passed = all(c["passed"] for c in checks)
    return all_passed, checks


def run_optional_live_prompt_test(
    db: Session,
    version: PromptVersion,
) -> dict[str, Any]:
    try:
        runtime_cfg = resolve_runtime_ai_config(db)
    except AIConfigurationError as error:
        raise PromptLifecycleError(503, str(error)) from error
    if not runtime_cfg.api_key:
        raise PromptLifecycleError(
            503,
            "LLM_API_KEY is not configured for live prompt testing.",
        )
    spending = get_spending_settings(db)
    if spending.paused:
        raise PromptLifecycleError(
            503,
            "AI responses are currently paused; live prompt test is blocked.",
        )
    if spending.spending_protection_enabled and not spending.pricing.configured:
        raise PromptLifecycleError(
            503,
            spending.pricing.reason
            or "Token pricing must be configured before running a live prompt test.",
        )

    tracker = ProviderUsageTracker(
        db=db,
        conversation_id=None,
        visitor_session_id=None,
        remaining_calls=settings.ai_max_provider_calls_per_message,
    )
    try:
        reply_text = generate_reply(
            [("user", "Hi, we need a website for our bakery. What does it cost?")],
            preferred_language="en",
            sales_context="Approved agency services: Business Website.",
            usage_tracker=tracker,
            prompt_override=(
                version.tone_instruction,
                {
                    "auto": version.language_auto,
                    "en": version.language_en,
                    "bn": version.language_bn,
                },
            ),
        )
    except AIUsageControlError as error:
        raise PromptLifecycleError(503, str(error)) from error
    except Exception as error:
        raise PromptLifecycleError(
            502, f"Live prompt test failed: {type(error).__name__}"
        ) from error

    return {"passed": bool(reply_text.strip()), "sample_reply": reply_text}


def get_prompt_runtime_status(db: Session) -> tuple[bool, str | None, str | None]:
    """Return (fallback_active, fallback_reason, active_version_id) safely."""
    try:
        setting_row = db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID)
        if setting_row is None or not setting_row.value.strip():
            return (
                True,
                "No published database prompt is active; using file-based preset fallback.",
                None,
            )
        version_id = setting_row.value.strip()
        version = db.get(PromptVersion, version_id)
        if (
            version is None
            or version.status != "published"
            or not version.validation_passed
            or not version.test_passed
        ):
            return (
                True,
                "Active database prompt pointer is missing or ineligible; using file-based fallback.",
                version_id,
            )
        return False, None, version.id
    except SQLAlchemyError:
        return (
            True,
            "Database prompt status unavailable; using file-based fallback.",
            None,
        )


def resolve_active_prompt(db: Session) -> tuple[str, dict[str, str]] | None:
    """Load the currently published DB prompt without process-level caching.

    Returns None on missing configuration, unverified/non-published target, or DB
    errors so callers fall back safely to load_prompt_preset(settings.llm_prompt_style).
    """
    try:
        setting_row = db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID)
        if setting_row is None or not setting_row.value.strip():
            logger.warning(
                "Active DB prompt pointer is not configured; using file-based fallback.",
                extra={
                    "event": "prompt_fallback_unconfigured",
                },
            )
            return None
        version_id = setting_row.value.strip()
        version = db.get(PromptVersion, version_id)
        if (
            version is None
            or version.status != "published"
            or not version.validation_passed
            or not version.test_passed
        ):
            prompt_status = version.status if version is not None else "missing"
            logger.warning(
                "Active DB prompt pointer is ineligible (version_id=%s, status=%s); using file-based fallback.",
                version_id,
                prompt_status,
                extra={
                    "event": "prompt_fallback_ineligible",
                    "prompt_version_id": version_id,
                    "prompt_status": prompt_status,
                },
            )
            return None
        return (
            version.tone_instruction,
            {
                "auto": version.language_auto,
                "en": version.language_en,
                "bn": version.language_bn,
            },
        )
    except SQLAlchemyError as error:
        logger.warning(
            "Database error resolving active prompt (%s); using file-based fallback.",
            type(error).__name__,
            extra={
                "event": "prompt_fallback_db_error",
                "error_type": type(error).__name__,
            },
        )
        return None


def upsert_app_setting(
    db: Session,
    *,
    key: str,
    value: str,
    user_id: str,
    now: datetime,
) -> None:
    row = db.get(AppSetting, key)
    if row is None:
        db.add(
            AppSetting(
                key=key,
                value=value,
                updated_by=user_id,
                updated_at=now,
            )
        )
    else:
        row.value = value
        row.updated_by = user_id
        row.updated_at = now


def _acquire_prompt_publish_lock(db: Session) -> None:
    """Serialize prompt publish/rollback transactions across PostgreSQL and SQLite."""
    bind = db.get_bind()
    if bind is None:
        return
    if bind.dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext('prompt_publish_lock'))"))
    elif bind.dialect.name == "sqlite" and not db.in_transaction():
        db.execute(text("BEGIN IMMEDIATE"))


def _apply_single_published_transition(
    db: Session,
    *,
    target: PromptVersion,
    actor_user_id: str,
) -> str | None:
    previous_setting = db.scalar(
        select(AppSetting)
        .where(AppSetting.key == KEY_ACTIVE_PROMPT_VERSION_ID)
        .with_for_update()
    )
    previous_version_id = previous_setting.value if previous_setting else None

    currently_published = list(
        db.scalars(
            select(PromptVersion)
            .where(PromptVersion.status == "published")
            .with_for_update()
        ).all()
    )
    now = datetime.now(timezone.utc)
    for row in currently_published:
        if row.id != target.id:
            row.status = "archived"
    # Flush archives before marking target published so partial unique index never trips on valid transitions.
    db.flush()

    target.status = "published"
    target.published_by = actor_user_id
    target.published_at = now

    upsert_app_setting(
        db,
        key=KEY_ACTIVE_PROMPT_STYLE,
        value=target.style_key,
        user_id=actor_user_id,
        now=now,
    )
    upsert_app_setting(
        db,
        key=KEY_ACTIVE_PROMPT_VERSION_ID,
        value=target.id,
        user_id=actor_user_id,
        now=now,
    )
    try:
        db.flush()
    except IntegrityError as error:
        db.rollback()
        raise PromptLifecycleError(
            409,
            "Concurrent prompt publish conflict. Please retry.",
        ) from error
    return previous_version_id


def publish_prompt_version(
    db: Session,
    *,
    version_id: str,
    actor_user_id: str,
) -> tuple[PromptVersion, str | None]:
    _acquire_prompt_publish_lock(db)
    target = db.scalar(
        select(PromptVersion)
        .where(PromptVersion.id == version_id)
        .with_for_update()
    )
    if target is None:
        raise PromptLifecycleError(404, "Prompt version not found")
    if target.status != "approved":
        raise PromptLifecycleError(
            409,
            f"Only approved prompt versions can be published (current status: {target.status}).",
        )
    if not target.validation_passed or not target.test_passed:
        raise PromptLifecycleError(
            409,
            "Prompt version must pass validation and testing before publishing.",
        )

    previous_version_id = _apply_single_published_transition(
        db,
        target=target,
        actor_user_id=actor_user_id,
    )
    return target, previous_version_id


def rollback_prompt_version(
    db: Session,
    *,
    version_id: str,
    actor_user_id: str,
) -> tuple[PromptVersion, str | None]:
    _acquire_prompt_publish_lock(db)
    target = db.scalar(
        select(PromptVersion)
        .where(PromptVersion.id == version_id)
        .with_for_update()
    )
    if target is None:
        raise PromptLifecycleError(404, "Prompt version not found")
    if target.status not in ("published", "archived"):
        raise PromptLifecycleError(
            409,
            f"Can only roll back to a previously published or archived version (current status: {target.status}).",
        )
    if not target.validation_passed or not target.test_passed or target.published_at is None:
        raise PromptLifecycleError(
            409,
            "Target version was never validly published and cannot be used for rollback.",
        )

    previous_version_id = _apply_single_published_transition(
        db,
        target=target,
        actor_user_id=actor_user_id,
    )
    return target, previous_version_id
