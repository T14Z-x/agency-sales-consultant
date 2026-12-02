from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import threading

from pydantic import ValidationError
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, settings
from app.database import Base, get_db
from app.main import (
    MAX_MESSAGE_LEASE_SECONDS,
    _effective_message_lease_seconds,
    _release_message_lease_failed,
    _renew_message_lease,
    _worst_case_processing_seconds,
    app,
)
from app.llm_adapter import ModelProviderError, RepeatedReplyError
from app.models import AppSetting, Message
from app.sales_intelligence import ExtractedProfileUpdate

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 32
VALID_WEBP_BYTES = b"RIFF\x24\x00\x00\x00WEBP" + b"\x00" * 24


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(
        "app.main.extract_profile_facts",
        lambda *args, **kwargs: ExtractedProfileUpdate(),
    )
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
    test_session = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    def override_get_db():
        db = test_session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def test_health_endpoint_returns_service_status(client):
    response = client.get("/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["app"] == "AI Sales Consultant"
    assert isinstance(body["database_connected"], bool)


def test_create_conversation_returns_valid_payload(client):
    response = client.post(
        "/api/conversations",
        json={
            "title": "New lead",
            "initial_message": "I need a modern business website.",
            "preferred_language": "bn",
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["title"] == "New lead"
    assert body["status"] == "active"
    assert body["preferred_language"] == "bn"
    assert body["messages"][0]["role"] == "user"
    assert body["messages"][0]["content"] == "I need a modern business website."


def test_messages_are_stored_and_returned_in_order(client, monkeypatch):
    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda messages, preferred_language: "What is the primary outcome you want?",
    )
    created = client.post(
        "/api/conversations",
        json={"title": "Lead follow-up", "initial_message": "Hi"},
    )
    conversation_id = created.json()["id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "client_message_id": "msg-123",
            "content": "I need a new website for my consultancy.",
        },
    )

    assert response.status_code == 200
    assert response.json()["role"] == "assistant"
    assert "primary outcome" in response.json()["content"].lower()
    trace = response.json()["processing_trace"]
    assert [step["id"] for step in trace] == [
        "request_validated",
        "conversation_loaded",
        "idempotency_check",
        "context_loaded",
        "reply_generated",
        "turn_persisted",
        "response_sent",
    ]
    assert all(step["status"] == "completed" for step in trace)

    fetched = client.get(f"/api/conversations/{conversation_id}")
    messages = fetched.json()["messages"]
    assert [message["role"] for message in messages] == ["user", "user", "assistant"]
    assert [message["content"] for message in messages][1] == (
        "I need a new website for my consultancy."
    )


def test_duplicate_client_message_id_returns_existing_reply(client, monkeypatch):
    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda messages, preferred_language: "How can the site help?",
    )
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]
    payload = {"client_message_id": "duplicate-id", "content": "Hello"}

    first = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )
    duplicate = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )

    assert first.status_code == 200
    assert duplicate.status_code == 200
    assert duplicate.json()["id"] == first.json()["id"]
    assert duplicate.json()["processing_trace"][-1]["status"] == "replayed"


def test_provider_failure_keeps_user_message_and_allows_same_request_retry(
    client,
    monkeypatch,
):
    attempts = 0

    def fail_once(messages, preferred_language):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise ModelProviderError("temporary failure")
        return "What would you like the website to achieve?"

    monkeypatch.setattr("app.main.generate_reply", fail_once)
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]
    payload = {
        "client_message_id": "retryable-message",
        "content": "I need a business website.",
    }

    failed = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )
    stored_after_failure = client.get(
        f"/api/conversations/{conversation_id}"
    ).json()["messages"]
    retried = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )

    assert failed.status_code == 503
    detail = failed.json()["detail"]
    assert detail["message"].startswith("Your message was saved")
    assert next(
        step for step in detail["processing_trace"] if step["id"] == "reply_generated"
    )["status"] == "failed"
    assert [message["role"] for message in stored_after_failure] == ["user"]
    assert retried.status_code == 200
    stored_after_retry = client.get(
        f"/api/conversations/{conversation_id}"
    ).json()["messages"]
    assert [message["role"] for message in stored_after_retry] == ["user", "assistant"]


def test_repeated_model_reply_is_reported_and_not_stored(client, monkeypatch):
    def repeated_reply(messages, preferred_language):
        raise RepeatedReplyError("repeated")

    monkeypatch.setattr("app.main.generate_reply", repeated_reply)
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    failed = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"client_message_id": "repeated-reply-message", "content": "More orders"},
    )

    assert failed.status_code == 503
    detail = failed.json()["detail"]
    assert detail["message"].startswith("The AI repeated an earlier reply")
    assert next(
        step for step in detail["processing_trace"] if step["id"] == "reply_generated"
    )["status"] == "failed"
    stored = client.get(f"/api/conversations/{conversation_id}").json()["messages"]
    assert [message["role"] for message in stored] == ["user"]


def test_missing_conversation_returns_404(client):
    # Establish a valid visitor session first; missing IDs must still return 404.
    assert client.post("/api/conversations", json={}).status_code == 200
    response = client.get("/api/conversations/does-not-exist")

    assert response.status_code == 404


def test_message_over_limit_is_rejected(client):
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={"client_message_id": "large-message", "content": "x" * 4001},
    )

    assert response.status_code == 422


def test_message_language_preference_is_persisted_and_passed_to_model(
    client,
    monkeypatch,
):
    calls = []

    def reply(messages, preferred_language):
        calls.append(preferred_language)
        return "আপনার ব্যবসার প্রধান লক্ষ্য কী?"

    monkeypatch.setattr("app.main.generate_reply", reply)
    created = client.post(
        "/api/conversations",
        json={"preferred_language": "auto"},
    )
    conversation_id = created.json()["id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "client_message_id": "bangla-message",
            "content": "আমার একটি ওয়েবসাইট দরকার।",
            "preferred_language": "bn",
        },
    )

    assert response.status_code == 200
    assert response.json()["content"] == "আপনার ব্যবসার প্রধান লক্ষ্য কী?"
    assert calls == ["bn"]
    fetched = client.get(f"/api/conversations/{conversation_id}")
    assert fetched.json()["preferred_language"] == "bn"


def test_unsupported_conversation_language_is_rejected(client):
    response = client.post(
        "/api/conversations",
        json={"preferred_language": "fr"},
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    ("filename", "payload", "expected_mime"),
    [
        ("mockup.png", VALID_PNG_BYTES, "image/png"),
        ("site.jpg", VALID_JPEG_BYTES, "image/jpeg"),
        ("design.webp", VALID_WEBP_BYTES, "image/webp"),
    ],
)
def test_upload_and_fetch_valid_image_attachment(
    client,
    filename,
    payload,
    expected_mime,
):
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    uploaded = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": (filename, payload, expected_mime)},
    )

    assert uploaded.status_code == 201
    body = uploaded.json()
    assert body["mime_type"] == expected_mime
    assert body["size_bytes"] == len(payload)
    assert body["original_filename"] == filename

    fetched = client.get(body["url"])
    assert fetched.status_code == 200
    assert fetched.content == payload
    assert fetched.headers["content-type"] == expected_mime
    assert fetched.headers["x-content-type-options"] == "nosniff"


def test_upload_rejects_svg_and_spoofed_mime(client):
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    svg_response = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("evil.svg", b"<svg></svg>", "image/svg+xml")},
    )
    spoofed_response = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("fake.png", b"not actually a png", "image/png")},
    )

    assert svg_response.status_code == 415
    assert spoofed_response.status_code == 415


def test_upload_rejects_oversized_image(client, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_bytes", 64)
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("large.png", VALID_PNG_BYTES + b"x" * 100, "image/png")},
    )

    assert response.status_code == 413


def test_message_with_attachment_stores_visual_summary_for_followup_turns(
    client,
    monkeypatch,
):
    vision_calls = []
    text_calls = []

    def fake_vision_reply(messages, image, preferred_language):
        vision_calls.append((messages, image, preferred_language))
        return (
            "That bakery layout looks clean. What is the main goal for your site?",
            "Light-mode bakery homepage mockup with hero banner and product grid.",
        )

    def fake_text_reply(messages, preferred_language):
        text_calls.append((messages, preferred_language))
        return "Would you like customers to order online directly?"

    monkeypatch.setattr("app.main.generate_reply_with_image", fake_vision_reply)
    monkeypatch.setattr("app.main.generate_reply", fake_text_reply)

    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]

    uploaded = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("bakery.png", VALID_PNG_BYTES, "image/png")},
    )
    attachment_id = uploaded.json()["id"]

    first_turn = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "client_message_id": "msg-with-img",
            "content": "I like this website design for my bakery.",
            "attachment_id": attachment_id,
        },
    )

    assert first_turn.status_code == 200
    assert len(vision_calls) == 1
    assert vision_calls[0][1].mime_type == "image/png"
    assert vision_calls[0][1].data == VALID_PNG_BYTES
    assert "attachment_loaded" in [
        step["id"] for step in first_turn.json()["processing_trace"]
    ]

    second_turn = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "client_message_id": "msg-followup",
            "content": "Can we keep a similar header?",
        },
    )

    assert second_turn.status_code == 200
    assert len(text_calls) == 1
    followup_history = text_calls[0][0]
    assert any(
        "[Attached image summary: Light-mode bakery homepage mockup with hero banner and product grid.]"
        in content
        for role, content in followup_history
        if role == "user"
    )

    fetched = client.get(f"/api/conversations/{conversation_id}").json()
    assert fetched["messages"][0]["attachment"]["id"] == attachment_id


def test_attachment_retry_after_provider_failure_reuses_same_attachment(
    client,
    monkeypatch,
):
    attempts = 0

    def fail_then_succeed(messages, image, preferred_language):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise ModelProviderError("temporary vision outage")
        return (
            "Thanks for sharing the screenshot. What do you want to improve?",
            "Screenshot of an existing small business homepage.",
        )

    monkeypatch.setattr("app.main.generate_reply_with_image", fail_then_succeed)

    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]
    attachment_id = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("site.jpg", VALID_JPEG_BYTES, "image/jpeg")},
    ).json()["id"]

    payload = {
        "client_message_id": "retry-img-turn",
        "content": "Here is my current site.",
        "attachment_id": attachment_id,
    }
    failed = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )
    retried = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json=payload,
    )

    assert failed.status_code == 503
    assert retried.status_code == 200
    assert "screenshot" in retried.json()["content"].lower()


def test_message_with_image_requires_non_empty_text(client):
    created = client.post("/api/conversations", json={})
    conversation_id = created.json()["id"]
    attachment_id = client.post(
        f"/api/conversations/{conversation_id}/attachments",
        files={"file": ("site.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]

    response = client.post(
        f"/api/conversations/{conversation_id}/messages",
        json={
            "client_message_id": "empty-text-with-img",
            "content": "",
            "attachment_id": attachment_id,
        },
    )

    assert response.status_code == 422


@pytest.fixture
def file_db_env(tmp_path, monkeypatch):
    """File-backed SQLite fixture for multi-connection concurrency & fencing tests."""
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(
        "app.main.extract_profile_facts",
        lambda *args, **kwargs: ExtractedProfileUpdate(),
    )
    db_file = tmp_path / "stage2_turn_concurrency.db"
    test_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    Base.metadata.create_all(bind=test_engine)
    SessionMaker = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    def override_get_db():
        db = SessionMaker()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield SessionMaker
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def test_in_flight_same_client_message_id_returns_409_without_second_gemini_call(
    file_db_env, monkeypatch
):
    SessionMaker = file_db_env
    entered_llm = threading.Event()
    release_llm = threading.Event()
    llm_calls = {"count": 0}
    lock = threading.Lock()

    def slow_reply(messages, preferred_language):
        with lock:
            llm_calls["count"] += 1
        entered_llm.set()
        assert release_llm.wait(timeout=5)
        return "Single reply for concurrent retry."

    monkeypatch.setattr("app.main.generate_reply", slow_reply)

    with TestClient(app) as bootstrap:
        conv_id = bootstrap.post("/api/conversations", json={}).json()["id"]
        cookie_val = bootstrap.cookies.get("visitor_session")

    payload = {"client_message_id": "inflight-dup-1", "content": "Build my store"}

    def run_first():
        with TestClient(app) as c1:
            c1.cookies.set("visitor_session", cookie_val)
            return c1.post(f"/api/conversations/{conv_id}/messages", json=payload)

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut1 = pool.submit(run_first)
        assert entered_llm.wait(timeout=5)

        with TestClient(app) as c2:
            c2.cookies.set("visitor_session", cookie_val)
            second = c2.post(f"/api/conversations/{conv_id}/messages", json=payload)

        release_llm.set()
        first = fut1.result(timeout=5)

    assert first.status_code == 200
    assert second.status_code == 409
    assert second.json()["detail"]["code"] == "message_in_progress"
    assert second.headers.get("Retry-After") == "3"
    assert llm_calls["count"] == 1

    with SessionMaker() as db:
        rows = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv_id)
            .order_by(Message.sequence_no)
        ).all()
        assert [r.role for r in rows] == ["user", "assistant"]
        assert rows[0].processing_status == "completed"
        assert rows[0].processing_lease_token is None
        assert rows[1].reply_to_message_id == "inflight-dup-1"


def test_mismatched_content_for_existing_client_message_id_returns_409(
    client, monkeypatch
):
    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda messages, preferred_language: "First reply",
    )
    conv_id = client.post("/api/conversations", json={}).json()["id"]
    ok = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={"client_message_id": "same-key", "content": "Original text"},
    )
    assert ok.status_code == 200

    conflict = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={"client_message_id": "same-key", "content": "Different text"},
    )
    assert conflict.status_code == 409


def test_expired_lease_can_be_reclaimed_and_stale_worker_is_fenced(
    file_db_env, monkeypatch
):
    """Verify lease expiry reclaim, fencing against stale persist, and fencing against stale fail."""
    SessionMaker = file_db_env
    worker1_in_llm = threading.Event()
    worker1_resume = threading.Event()
    call_idx = {"n": 0}
    lock = threading.Lock()

    def controlled_reply(messages, preferred_language):
        with lock:
            call_idx["n"] += 1
            my_call = call_idx["n"]
        if my_call == 1:
            worker1_in_llm.set()
            assert worker1_resume.wait(timeout=5)
            return "STALE worker 1 reply"
        return "FRESH worker 2 reply"

    monkeypatch.setattr("app.main.generate_reply", controlled_reply)

    with TestClient(app) as bootstrap:
        conv_id = bootstrap.post("/api/conversations", json={}).json()["id"]
        cookie_val = bootstrap.cookies.get("visitor_session")

    payload = {"client_message_id": "reclaim-fence-1", "content": "Need redesign"}

    def run_worker1():
        with TestClient(app) as c1:
            c1.cookies.set("visitor_session", cookie_val)
            return c1.post(f"/api/conversations/{conv_id}/messages", json=payload)

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut1 = pool.submit(run_worker1)
        assert worker1_in_llm.wait(timeout=5)

        # Simulate worker 1's lease expiring while it is stalled inside Gemini.
        with SessionMaker() as db:
            msg = db.get(Message, "reclaim-fence-1")
            assert msg is not None and msg.processing_status == "in_progress"
            old_token = msg.processing_lease_token
            assert old_token is not None
            msg.processing_lease_expires_at = datetime.now(timezone.utc) - timedelta(seconds=10)
            db.commit()

        # Worker 2 reclaims the expired lease and completes normally.
        with TestClient(app) as c2:
            c2.cookies.set("visitor_session", cookie_val)
            res2 = c2.post(f"/api/conversations/{conv_id}/messages", json=payload)

        assert res2.status_code == 200
        assert res2.json()["content"] == "FRESH worker 2 reply"

        # Now let stale Worker 1 finish Gemini and try to persist.
        worker1_resume.set()
        res1 = fut1.result(timeout=5)

    # Stale worker 1 MUST be fenced (409 message_superseded) and must not overwrite worker 2.
    assert res1.status_code == 409
    assert res1.json()["detail"]["code"] == "message_superseded"

    with SessionMaker() as db:
        rows = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv_id)
            .order_by(Message.sequence_no)
        ).all()
        assert [r.role for r in rows] == ["user", "assistant"]
        assert rows[0].processing_status == "completed"
        assert rows[1].content == "FRESH worker 2 reply"
        assert rows[1].reply_to_message_id == "reclaim-fence-1"


def test_lease_renewal_and_failure_cleanup_are_fenced_by_token(file_db_env):
    SessionMaker = file_db_env
    with TestClient(app) as c:
        conv_id = c.post("/api/conversations", json={}).json()["id"]

    with SessionMaker() as db:
        future_exp = datetime.now(timezone.utc) + timedelta(seconds=60)
        db.add(
            Message(
                id="fence-unit-msg",
                conversation_id=conv_id,
                sequence_no=1,
                role="user",
                content="Fence unit test",
                processing_status="in_progress",
                processing_lease_expires_at=future_exp,
                processing_lease_token="token-current",
            )
        )
        db.commit()

        # Wrong token cannot renew or mark failed.
        assert _renew_message_lease(db, message_id="fence-unit-msg", lease_token="token-stale") is False
        assert (
            _release_message_lease_failed(
                db, message_id="fence-unit-msg", lease_token="token-stale"
            )
            is False
        )

        # Current token still owns the active lease untouched.
        refreshed = db.get(Message, "fence-unit-msg")
        assert refreshed.processing_status == "in_progress"
        assert refreshed.processing_lease_token == "token-current"

        # Current token CAN renew and CAN release to failed.
        assert _renew_message_lease(db, message_id="fence-unit-msg", lease_token="token-current") is True
        assert (
            _release_message_lease_failed(
                db, message_id="fence-unit-msg", lease_token="token-current"
            )
            is True
        )

    with SessionMaker() as observer:
        final_msg = observer.get(Message, "fence-unit-msg")
        assert final_msg.processing_status == "failed"
        assert final_msg.processing_lease_token is None
        assert final_msg.processing_lease_expires_at is None


def test_consent_withdrawal_and_spending_pause_clear_processing_lease(
    file_db_env, monkeypatch
):
    SessionMaker = file_db_env
    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]

        # 1) Withdraw AI consent -> 403 must clear lease to failed.
        consent_res = client.post(
            f"/api/conversations/{conv_id}/consent",
            json={
                "purpose": "chat_ai_processing",
                "state": "withdrawn",
                "policy_version": settings.privacy_policy_version,
                "source": "chat_ui",
            },
        )
        assert consent_res.status_code == 200
        blocked_consent = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "consent-fail-1", "content": "Hello"},
        )
        assert blocked_consent.status_code == 403

        # Re-grant consent, then enable emergency AI pause -> 503 must clear lease to failed.
        assert (
            client.post(
                f"/api/conversations/{conv_id}/consent",
                json={
                    "purpose": "chat_ai_processing",
                    "state": "granted",
                    "policy_version": settings.privacy_policy_version,
                    "source": "chat_ui",
                },
            ).status_code
            == 200
        )
        with SessionMaker() as db:
            db.merge(AppSetting(key="ai_spending_paused", value="true"))
            db.commit()

        blocked_pause = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "pause-fail-1", "content": "Still there?"},
        )
        assert blocked_pause.status_code == 503

    with SessionMaker() as observer:
        for msg_id in ("consent-fail-1", "pause-fail-1"):
            row = observer.get(Message, msg_id)
            assert row is not None
            assert row.processing_status == "failed"
            assert row.processing_lease_token is None
            assert row.processing_lease_expires_at is None


def test_historical_completed_message_without_reply_to_id_replays_correctly(file_db_env):
    SessionMaker = file_db_env
    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]

        # Seed pre-migration-017 rows (reply_to_message_id=None, processing_status="completed").
        with SessionMaker() as db:
            db.add_all(
                [
                    Message(
                        id="legacy-user-1",
                        conversation_id=conv_id,
                        sequence_no=1,
                        role="user",
                        content="Legacy question",
                        reply_to_message_id=None,
                        processing_status="completed",
                    ),
                    Message(
                        id="legacy-asst-1",
                        conversation_id=conv_id,
                        sequence_no=2,
                        role="assistant",
                        content="Legacy answer",
                        reply_to_message_id=None,
                        processing_status="completed",
                    ),
                ]
            )
            db.commit()

        replayed = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "legacy-user-1", "content": "Legacy question"},
        )
        assert replayed.status_code == 200
        assert replayed.json()["id"] == "legacy-asst-1"
        assert replayed.json()["content"] == "Legacy answer"
        assert replayed.json()["processing_trace"][-1]["status"] == "replayed"


def test_two_distinct_messages_process_concurrently_with_linked_monotonic_replies(
    file_db_env, monkeypatch
):
    SessionMaker = file_db_env
    entered_first = threading.Event()
    entered_second = threading.Event()
    release_second = threading.Event()

    def concurrent_reply(messages, preferred_language):
        latest = messages[-1][1]
        if "First concurrent" in latest:
            entered_first.set()
            # Wait until the second distinct message is ALSO concurrently in-flight in Gemini.
            assert entered_second.wait(timeout=5)
            return f"Reply to: {latest}"
        entered_second.set()
        # Let the first turn finish its Step F commit before the second enters Step F
        # (SQLite ignores SELECT ... FOR UPDATE; simultaneous Step F locking is covered
        # in test_postgres_concurrency.py against real PostgreSQL).
        assert release_second.wait(timeout=5)
        return f"Reply to: {latest}"

    monkeypatch.setattr("app.main.generate_reply", concurrent_reply)

    with TestClient(app) as bootstrap:
        conv_id = bootstrap.post("/api/conversations", json={}).json()["id"]
        cookie_val = bootstrap.cookies.get("visitor_session")

    def send_turn(msg_id: str, text: str):
        with TestClient(app) as c:
            c.cookies.set("visitor_session", cookie_val)
            return c.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": msg_id, "content": text},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(send_turn, "distinct-1", "First concurrent question")
        assert entered_first.wait(timeout=5)
        f2 = pool.submit(send_turn, "distinct-2", "Second concurrent question")
        r1 = f1.result(timeout=10)
        release_second.set()
        r2 = f2.result(timeout=10)

    assert r1.status_code == 200
    assert r2.status_code == 200

    with SessionMaker() as db:
        rows = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv_id)
            .order_by(Message.sequence_no)
        ).all()
        assert len(rows) == 4
        assert [r.sequence_no for r in rows] == [1, 2, 3, 4]
        assert [r.role for r in rows] == ["user", "user", "assistant", "assistant"]
        assistants = {r.reply_to_message_id: r for r in rows if r.role == "assistant"}
        assert set(assistants.keys()) == {"distinct-1", "distinct-2"}
        users = {r.id: r for r in rows if r.role == "user"}
        assert users["distinct-1"].processing_status == "completed"
        assert users["distinct-2"].processing_status == "completed"


def test_lease_duration_exceeds_worst_case_for_default_and_max_timeouts(monkeypatch):
    # 1) Default settings (llm_timeout_seconds=30, message_processing_lease_seconds=120)
    monkeypatch.setattr(settings, "llm_timeout_seconds", 30)
    monkeypatch.setattr(settings, "message_processing_lease_seconds", 120)
    default_worst = _worst_case_processing_seconds()
    default_lease = _effective_message_lease_seconds()
    assert default_worst == 205
    assert default_lease >= default_worst
    assert default_lease <= MAX_MESSAGE_LEASE_SECONDS

    # 2) Maximum supported timeout (llm_timeout_seconds=120)
    monkeypatch.setattr(settings, "llm_timeout_seconds", 120)
    max_worst = _worst_case_processing_seconds()
    max_lease = _effective_message_lease_seconds()
    assert max_worst == 565
    assert max_lease >= max_worst
    assert max_lease <= MAX_MESSAGE_LEASE_SECONDS

    # 3) 600s cap cannot silently produce an unsafe lease even if runtime value is overridden
    monkeypatch.setattr(settings, "llm_timeout_seconds", 200)
    oversized_worst = _worst_case_processing_seconds()
    oversized_lease = _effective_message_lease_seconds()
    assert oversized_worst > MAX_MESSAGE_LEASE_SECONDS
    assert oversized_lease >= oversized_worst


def test_invalid_llm_timeout_values_rejected_by_settings_validation():
    with pytest.raises(ValidationError):
        Settings(llm_timeout_seconds=4)
    with pytest.raises(ValidationError):
        Settings(llm_timeout_seconds=121)
    with pytest.raises(ValidationError):
        Settings(message_processing_lease_seconds=29)
    with pytest.raises(ValidationError):
        Settings(message_processing_lease_seconds=601)

    valid_min = Settings(llm_timeout_seconds=5, message_processing_lease_seconds=30)
    valid_max = Settings(llm_timeout_seconds=120, message_processing_lease_seconds=600)
    assert valid_min.llm_timeout_seconds == 5
    assert valid_max.llm_timeout_seconds == 120


def test_ready_endpoint_returns_200_when_db_available_and_503_when_unavailable(
    client, monkeypatch
):
    monkeypatch.setattr("app.main.database_is_available", lambda: True)
    ok_res = client.get("/ready")
    assert ok_res.status_code == 200
    assert ok_res.json() == {"status": "ready", "database_connected": True}

    monkeypatch.setattr("app.main.database_is_available", lambda: False)
    down_res = client.get("/ready")
    assert down_res.status_code == 503
    assert down_res.json() == {
        "status": "not_ready",
        "database_connected": False,
        "detail": "Database is unavailable.",
    }

    # Existing /health liveness contract remains backward-compatible.
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["status"] == "ok"
    assert health_res.json()["database_connected"] is False


def test_visitor_endpoints_return_503_without_leaking_details_on_db_outage(client):
    from sqlalchemy.exc import OperationalError

    class BrokenSession:
        def execute(self, *args, **kwargs):
            raise OperationalError(
                "SELECT 1 FROM secret_table",
                {},
                Exception("password=supersecret_db_pw connection refused"),
            )

        def scalar(self, *args, **kwargs):
            raise OperationalError(
                "SELECT 1 FROM secret_table",
                {},
                Exception("password=supersecret_db_pw connection refused"),
            )

        def get(self, *args, **kwargs):
            raise OperationalError(
                "SELECT 1 FROM secret_table",
                {},
                Exception("password=supersecret_db_pw connection refused"),
            )

        def get_bind(self):
            raise OperationalError(
                "SELECT 1 FROM secret_table",
                {},
                Exception("password=supersecret_db_pw connection refused"),
            )

        def close(self):
            return None

    def broken_get_db():
        yield BrokenSession()

    previous_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = broken_get_db
    try:
        with TestClient(app, raise_server_exceptions=False) as outage_client:
            create_res = outage_client.post(
                "/api/conversations",
                json={"title": "Outage check", "preferred_language": "en"},
            )
            assert create_res.status_code == 503
            create_body = create_res.json()
            assert create_body == {
                "detail": "Service temporarily unavailable. Please try again shortly."
            }
            assert "supersecret_db_pw" not in create_res.text
            assert "secret_table" not in create_res.text

            msg_res = outage_client.post(
                "/api/conversations/conv-outage/messages",
                json={"content": "Hello", "client_message_id": "msg-outage-1"},
                cookies={"visitor_session": "stale-token"},
            )
            assert msg_res.status_code == 503
            assert msg_res.json() == {
                "detail": "Service temporarily unavailable. Please try again shortly."
            }
            assert "supersecret_db_pw" not in msg_res.text
    finally:
        if previous_override is not None:
            app.dependency_overrides[get_db] = previous_override
        else:
            app.dependency_overrides.pop(get_db, None)
