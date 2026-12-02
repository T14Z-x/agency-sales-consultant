import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AdminUser

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def admin_env(tmp_path, monkeypatch):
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

    with test_session() as db:
        db.add_all(
            [
                AdminUser(
                    id=uuid.uuid4().hex,
                    email="admin@agency.local",
                    password_hash=hash_password("SuperSecureAdmin123!"),
                    full_name="Agency Admin",
                    role="admin",
                    is_active=True,
                    created_at=datetime.now(timezone.utc),
                ),
                AdminUser(
                    id=uuid.uuid4().hex,
                    email="sales@agency.local",
                    password_hash=hash_password("SuperSecureSales123!"),
                    full_name="Sales Operator",
                    role="operator",
                    is_active=True,
                    created_at=datetime.now(timezone.utc),
                ),
            ]
        )
        db.commit()

    def override_get_db():
        db = test_session()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client, tmp_path / "uploads"
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def _login(client: TestClient, email: str, password: str):
    return client.post(
        "/api/admin/auth/login",
        json={"email": email, "password": password},
    )


def test_admin_endpoints_reject_unauthenticated_requests(admin_env):
    client, _ = admin_env

    assert client.get("/api/admin/auth/me").status_code == 401
    assert client.get("/api/admin/overview").status_code == 401
    assert client.get("/api/admin/conversations").status_code == 401
    assert client.get("/api/admin/audit-logs").status_code == 401


def test_login_logout_and_session_revocation(admin_env):
    client, _ = admin_env

    bad = _login(client, "admin@agency.local", "wrong-password")
    assert bad.status_code == 401

    ok = _login(client, "admin@agency.local", "SuperSecureAdmin123!")
    assert ok.status_code == 200
    assert ok.json()["role"] == "admin"
    assert "admin_session=" in ok.headers.get("set-cookie", "")

    me = client.get("/api/admin/auth/me")
    assert me.status_code == 200
    assert me.json()["email"] == "admin@agency.local"

    logout = client.post("/api/admin/auth/logout")
    assert logout.status_code == 200

    after_logout = client.get("/api/admin/auth/me")
    assert after_logout.status_code == 401


def test_operator_can_inspect_conversations_and_visual_summary_but_cannot_delete_or_view_audit(
    admin_env,
    monkeypatch,
):
    client, _ = admin_env
    monkeypatch.setattr(
        "app.main.generate_reply_with_image",
        lambda messages, image, preferred_language: (
            "Nice bakery layout! What is your goal?",
            "Minimal light-mode bakery landing page with pastry hero photo.",
        ),
    )

    conv_id = client.post(
        "/api/conversations",
        json={"title": "Bakery lead", "preferred_language": "en"},
    ).json()["id"]
    att_id = client.post(
        f"/api/conversations/{conv_id}/attachments",
        files={"file": ("bakery.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]
    client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "op-msg-1",
            "content": "Here is the design I like.",
            "attachment_id": att_id,
        },
    )

    assert _login(client, "sales@agency.local", "SuperSecureSales123!").status_code == 200

    overview = client.get("/api/admin/overview")
    assert overview.status_code == 200
    assert overview.json()["total_conversations"] == 1
    assert overview.json()["total_attachments"] == 1

    listed = client.get("/api/admin/conversations?has_attachments=true&q=Bakery")
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["attachment_count"] == 1

    detail = client.get(f"/api/admin/conversations/{conv_id}")
    assert detail.status_code == 200
    user_msg = detail.json()["messages"][0]
    assert (
        user_msg["attachment"]["visual_summary"]
        == "Minimal light-mode bakery landing page with pastry hero photo."
    )

    assert client.delete(f"/api/admin/conversations/{conv_id}").status_code == 403
    assert client.get("/api/admin/audit-logs").status_code == 403


def test_admin_delete_conversation_removes_files_and_writes_audit_log(
    admin_env,
    monkeypatch,
):
    client, upload_root = admin_env
    monkeypatch.setattr(
        "app.main.generate_reply_with_image",
        lambda messages, image, preferred_language: (
            "Got it!",
            "Wireframe sketch of a booking calendar.",
        ),
    )

    conv_id = client.post("/api/conversations", json={"title": "Delete me"}).json()["id"]
    att_id = client.post(
        f"/api/conversations/{conv_id}/attachments",
        files={"file": ("wireframe.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]
    client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "del-msg-1",
            "content": "Check this wireframe.",
            "attachment_id": att_id,
        },
    )

    stored_file = upload_root / conv_id / f"{att_id}.png"
    assert stored_file.is_file()

    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    deleted = client.delete(f"/api/admin/conversations/{conv_id}")
    assert deleted.status_code == 200
    assert not stored_file.exists()
    assert client.get(f"/api/admin/conversations/{conv_id}").status_code == 404

    audit = client.get("/api/admin/audit-logs")
    assert audit.status_code == 200
    actions = [item["action"] for item in audit.json()["items"]]
    assert "conversation.delete" in actions
    assert "auth.login" in actions


def test_admin_attachment_rejects_unauthenticated_request(admin_env):
    client, _ = admin_env

    conv_id = client.post(
        "/api/conversations",
        json={"title": "Unauth attachment check", "preferred_language": "en"},
    ).json()["id"]
    att_id = client.post(
        f"/api/conversations/{conv_id}/attachments",
        files={"file": ("sample.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]

    res = client.get(f"/api/admin/conversations/{conv_id}/attachments/{att_id}")
    assert res.status_code == 401


def test_admin_attachment_accessible_to_operator_and_admin_with_security_headers(
    admin_env,
):
    client, _ = admin_env

    conv_id = client.post(
        "/api/conversations",
        json={"title": "Attachment access check", "preferred_language": "en"},
    ).json()["id"]
    att_id = client.post(
        f"/api/conversations/{conv_id}/attachments",
        files={"file": ("design.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]

    for email, password in (
        ("sales@agency.local", "SuperSecureSales123!"),
        ("admin@agency.local", "SuperSecureAdmin123!"),
    ):
        assert _login(client, email, password).status_code == 200
        res = client.get(f"/api/admin/conversations/{conv_id}/attachments/{att_id}")
        assert res.status_code == 200
        assert res.content == VALID_PNG_BYTES
        assert res.headers["content-type"] == "image/png"
        assert res.headers["x-content-type-options"] == "nosniff"
        assert res.headers["content-disposition"] == "inline"
        assert res.headers["cache-control"] == "private, no-store"
        assert client.post("/api/admin/auth/logout").status_code == 200


def test_admin_attachment_returns_404_for_mismatched_conversation(admin_env):
    client, _ = admin_env

    conv_1 = client.post(
        "/api/conversations",
        json={"title": "Conversation 1", "preferred_language": "en"},
    ).json()["id"]
    conv_2 = client.post(
        "/api/conversations",
        json={"title": "Conversation 2", "preferred_language": "en"},
    ).json()["id"]
    att_id = client.post(
        f"/api/conversations/{conv_1}/attachments",
        files={"file": ("private.png", VALID_PNG_BYTES, "image/png")},
    ).json()["id"]

    for email, password in (
        ("sales@agency.local", "SuperSecureSales123!"),
        ("admin@agency.local", "SuperSecureAdmin123!"),
    ):
        assert _login(client, email, password).status_code == 200
        res = client.get(f"/api/admin/conversations/{conv_2}/attachments/{att_id}")
        assert res.status_code == 404
        assert client.post("/api/admin/auth/logout").status_code == 200


def test_admin_endpoints_return_503_without_leaking_details_on_db_outage(admin_env):
    from sqlalchemy.exc import OperationalError

    class BrokenSession:
        def execute(self, *args, **kwargs):
            raise OperationalError(
                "SELECT * FROM admin_users",
                {},
                Exception("postgresql://app:secret_pw@db:5432/ai_sales down"),
            )

        def scalar(self, *args, **kwargs):
            raise OperationalError(
                "SELECT * FROM admin_users",
                {},
                Exception("postgresql://app:secret_pw@db:5432/ai_sales down"),
            )

        def get(self, *args, **kwargs):
            raise OperationalError(
                "SELECT * FROM admin_users",
                {},
                Exception("postgresql://app:secret_pw@db:5432/ai_sales down"),
            )

        def close(self):
            return None

    def broken_get_db():
        yield BrokenSession()

    previous_override = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = broken_get_db
    try:
        with TestClient(app, raise_server_exceptions=False) as outage_client:
            for path in ("/api/admin/auth/me", "/api/admin/overview"):
                res = outage_client.get(
                    path,
                    cookies={"admin_session": "fake-session-token"},
                )
                assert res.status_code == 503
                assert res.json() == {
                    "detail": "Service temporarily unavailable. Please try again shortly."
                }
                assert "secret_pw" not in res.text
                assert "admin_users" not in res.text
    finally:
        if previous_override is not None:
            app.dependency_overrides[get_db] = previous_override
        else:
            app.dependency_overrides.pop(get_db, None)
