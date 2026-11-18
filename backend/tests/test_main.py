import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.llm_adapter import ModelProviderError, RepeatedReplyError


@pytest.fixture
def client():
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
