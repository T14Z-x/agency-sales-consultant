import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.llm_adapter import ModelProviderError, RepeatedReplyError

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
VALID_JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 32
VALID_WEBP_BYTES = b"RIFF\x24\x00\x00\x00WEBP" + b"\x00" * 24


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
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
