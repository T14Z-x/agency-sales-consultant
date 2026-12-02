"""Guarded ASGI wrapper for Phase 2C-1 local real-backend integration tests.

Strictly validates that:
  1. DATABASE_URL points ONLY to 127.0.0.1:5433/ai_sales_test (never port 5432).
  2. UPLOAD_DIR resides inside /tmp/ (never repository uploads).
  3. LLM_API_KEY is empty (never calls live Google Gemini).

Patches LLM generation/extraction functions with deterministic stubs so real
FastAPI HTTP routes, HttpOnly cookies, rate limits, spending controls, and
PostgreSQL 16 persistence are exercised without external API calls or modifying
application source files.
"""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse


def assert_isolated_live_e2e_env() -> str:
    db_url = os.environ.get("DATABASE_URL", "").strip()
    parsed = urlparse(db_url)
    if (
        not db_url.startswith("postgresql")
        or parsed.hostname != "127.0.0.1"
        or parsed.port != 5433
        or parsed.path.lstrip("/") != "ai_sales_test"
    ):
        raise SystemExit(
            "SAFETY ABORT: DATABASE_URL must strictly point to "
            "127.0.0.1:5433/ai_sales_test for Phase 2C-1 integration tests."
        )

    upload_dir = os.environ.get("UPLOAD_DIR", "").strip()
    if not upload_dir or not str(Path(upload_dir).resolve()).startswith("/tmp/"):
        raise SystemExit(
            "SAFETY ABORT: UPLOAD_DIR must point inside /tmp/ for Phase 2C-1."
        )

    if os.environ.get("LLM_API_KEY", "").strip():
        raise SystemExit(
            "SAFETY ABORT: LLM_API_KEY must be empty during Phase 2C-1 stubbed integration."
        )

    return db_url


assert_isolated_live_e2e_env()

import app.main as app_main  # noqa: E402
from app.sales_intelligence import ExtractedField, ExtractedProfileUpdate  # noqa: E402


def _stub_generate_reply(
    messages: list[tuple[str, str]],
    preferred_language: str = "auto",
    sales_context: str | None = None,
    usage_tracker=None,
    prompt_override=None,
    on_attempt_start=None,
) -> str:
    if on_attempt_start is not None:
        on_attempt_start()
    last_user = next(
        (content for role, content in reversed(messages) if role == "user"),
        "",
    )
    turn_no = sum(1 for role, _ in messages if role == "user")
    if preferred_language == "bn":
        return f"ইন্টিগ্রেশন উত্তর ({turn_no}): আপনার বার্তা পেয়েছি। আপনার লক্ষ্য সময়সীমা কী?"
    return (
        f"Integration reply ({turn_no}): Received \"{last_user[:48]}\". "
        "What target timeline are you aiming for?"
    )


def _stub_generate_reply_with_image(
    messages: list[tuple[str, str]],
    image,
    preferred_language: str = "auto",
    sales_context: str | None = None,
    usage_tracker=None,
    prompt_override=None,
    on_attempt_start=None,
) -> tuple[str, str]:
    reply = _stub_generate_reply(
        messages,
        preferred_language=preferred_language,
        sales_context=sales_context,
        usage_tracker=usage_tracker,
        prompt_override=prompt_override,
        on_attempt_start=on_attempt_start,
    )
    return reply, "Deterministic stub visual summary of uploaded test PNG."


def _stub_extract_profile_facts(
    messages: list[tuple[str, str]],
    usage_tracker=None,
) -> ExtractedProfileUpdate:
    latest_user_message = next(
        (content for role, content in reversed(messages) if role == "user"),
        "",
    )
    lowered = latest_user_message.lower()
    business_type = (
        ExtractedField(
            value="SaaS Company",
            evidence_quote=latest_user_message[:120],
            confidence=0.9,
        )
        if "saas" in lowered or "website" in lowered
        else None
    )
    return ExtractedProfileUpdate(business_type=business_type)


app_main.generate_reply = _stub_generate_reply
app_main.generate_reply_with_image = _stub_generate_reply_with_image
app_main.extract_profile_facts = _stub_extract_profile_facts

app = app_main.app
