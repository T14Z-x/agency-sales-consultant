"""Regression and security tests for M4.1 Visitor Conversation Authentication."""

from datetime import datetime, timedelta, timezone
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.admin_auth import allowed_origins_list, hash_password, hash_session_token
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AdminUser, Conversation, VisitorSession
from app.visitor_auth import VISITOR_SESSION_COOKIE_NAME

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def visitor_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "allowed_origins", "http://localhost:3000, *")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    with SessionLocal() as db:
        db.add(
            AdminUser(
                id="admin-1",
                email="admin@agency.local",
                password_hash=hash_password("SuperSecureAdmin123!"),
                full_name="Agency Admin",
                role="admin",
                is_active=True,
            )
        )
        db.commit()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield SessionLocal
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def test_allowed_origins_strips_wildcard(visitor_env):
    origins = allowed_origins_list()
    assert "*" not in origins
    assert origins == ["http://localhost:3000"]


def test_valid_visitor_session_cookie_and_hashed_db_storage(visitor_env, monkeypatch):
    SessionLocal = visitor_env
    monkeypatch.setattr("app.main.generate_reply", lambda *args, **kwargs: "How can I help?")
    monkeypatch.setattr(
        "app.main.generate_reply_with_image",
        lambda *args, **kwargs: ("Nice reference!", "Clean landing page mockup."),
    )

    with TestClient(app) as client:
        create_res = client.post("/api/conversations", json={"preferred_language": "en"})
        assert create_res.status_code == 200
        body = create_res.json()
        conv_id = body["id"]

        # Raw session secret must never appear in JSON response
        raw_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        assert raw_token
        assert raw_token not in create_res.text

        set_cookie = create_res.headers.get("set-cookie", "")
        assert "HttpOnly" in set_cookie
        assert "SameSite=lax" in set_cookie

        # DB must store SHA-256 hash, never raw token
        with SessionLocal() as db:
            session_row = db.scalar(select(VisitorSession))
            assert session_row is not None
            assert session_row.token_hash != raw_token
            assert session_row.token_hash == hash_session_token(raw_token)

        # Valid visitor can read, upload/fetch attachment, and send message
        assert client.get(f"/api/conversations/{conv_id}").status_code == 200
        up_res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("ref.png", VALID_PNG_BYTES, "image/png")},
        )
        assert up_res.status_code == 201
        att_id = up_res.json()["id"]
        assert client.get(f"/api/conversations/{conv_id}/attachments/{att_id}").status_code == 200

        msg_res = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={
                "client_message_id": "v-msg-1",
                "content": "Looking for a brand refresh",
                "attachment_id": att_id,
            },
        )
        assert msg_res.status_code == 200


def test_missing_and_invalid_visitor_session_rejected(visitor_env):
    with TestClient(app) as owner:
        conv_id = owner.post("/api/conversations", json={}).json()["id"]
        att_id = owner.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("ref.png", VALID_PNG_BYTES, "image/png")},
        ).json()["id"]

    # Missing cookie -> 401
    with TestClient(app) as anon:
        assert anon.get(f"/api/conversations/{conv_id}").status_code == 401
        assert (
            anon.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "m1", "content": "hi"},
            ).status_code
            == 401
        )
        assert (
            anon.post(
                f"/api/conversations/{conv_id}/attachments",
                files={"file": ("x.png", VALID_PNG_BYTES, "image/png")},
            ).status_code
            == 401
        )
        assert anon.get(f"/api/conversations/{conv_id}/attachments/{att_id}").status_code == 401
        assert (
            anon.post(
                f"/api/conversations/{conv_id}/handoff",
                json={"reason": "human_requested", "contact_email": "a@b.com"},
            ).status_code
            == 401
        )

    # Forged cookie -> 401
    with TestClient(app, cookies={VISITOR_SESSION_COOKIE_NAME: "forged-token"}) as forged:
        assert forged.get(f"/api/conversations/{conv_id}").status_code == 401
        assert forged.post("/api/conversations", json={}).status_code == 401


def test_cross_visitor_access_and_cross_conversation_attachment_blocked(visitor_env):
    with TestClient(app) as visitor_a, TestClient(app) as visitor_b:
        conv_a = visitor_a.post("/api/conversations", json={}).json()["id"]
        att_a = visitor_a.post(
            f"/api/conversations/{conv_a}/attachments",
            files={"file": ("a.png", VALID_PNG_BYTES, "image/png")},
        ).json()["id"]

        conv_b = visitor_b.post("/api/conversations", json={}).json()["id"]

        # Visitor B cannot access Visitor A's conversation or attachments -> uniform 404
        assert visitor_b.get(f"/api/conversations/{conv_a}").status_code == 404
        assert (
            visitor_b.post(
                f"/api/conversations/{conv_a}/messages",
                json={"client_message_id": "x1", "content": "steal"},
            ).status_code
            == 404
        )
        assert (
            visitor_b.post(
                f"/api/conversations/{conv_a}/attachments",
                files={"file": ("b.png", VALID_PNG_BYTES, "image/png")},
            ).status_code
            == 404
        )
        assert visitor_b.get(f"/api/conversations/{conv_a}/attachments/{att_a}").status_code == 404
        assert (
            visitor_b.post(
                f"/api/conversations/{conv_a}/handoff",
                json={"reason": "human_requested", "contact_email": "b@b.com"},
            ).status_code
            == 404
        )

        # Attachment ID from conversation A cannot be fetched or linked via conversation B -> 404
        assert visitor_b.get(f"/api/conversations/{conv_b}/attachments/{att_a}").status_code == 404
        assert (
            visitor_b.post(
                f"/api/conversations/{conv_b}/messages",
                json={
                    "client_message_id": "x2",
                    "content": "use A attachment",
                    "attachment_id": att_a,
                },
            ).status_code
            == 404
        )


def test_expired_session_is_not_silently_renewed_and_revocation_blocks_access(visitor_env):
    SessionLocal = visitor_env

    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        raw_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)

        # Expire session directly in DB
        with SessionLocal() as db:
            row = db.scalar(
                select(VisitorSession).where(
                    VisitorSession.token_hash == hash_session_token(raw_token)
                )
            )
            row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
            db.commit()

        # Expired session must be rejected on read AND must not silently renew on POST /api/conversations
        assert client.get(f"/api/conversations/{conv_id}").status_code == 401
        retry_create = client.post("/api/conversations", json={})
        assert retry_create.status_code == 401

    # Explicit revocation immediately blocks access
    with TestClient(app) as client2:
        conv_2 = client2.post("/api/conversations", json={}).json()["id"]
        old_token = client2.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        revoke_res = client2.post("/api/visitor/session/revoke")
        assert revoke_res.status_code == 200
        assert client2.get(f"/api/conversations/{conv_2}").status_code == 401

        # Replaying the revoked token manually is still rejected
        with TestClient(app, cookies={VISITOR_SESSION_COOKIE_NAME: old_token}) as replay:
            assert replay.get(f"/api/conversations/{conv_2}").status_code == 401


def test_session_rotation_invalidates_old_token_and_preserves_ownership(visitor_env):
    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        old_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)

        # Handoff submission automatically rotates visitor session token
        handoff_res = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_email": "lead@example.com",
                "follow_up_consent": True,
                "policy_version": "privacy_policy_v1",
            },
        )
        assert handoff_res.status_code == 200
        new_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        assert new_token and new_token != old_token

        # New token retains ownership of existing conversation
        assert client.get(f"/api/conversations/{conv_id}").status_code == 200

        # Old token is immediately invalidated
        with TestClient(app, cookies={VISITOR_SESSION_COOKIE_NAME: old_token}) as stale:
            assert stale.get(f"/api/conversations/{conv_id}").status_code == 401


def test_legacy_unowned_conversation_fails_closed_for_visitor_but_admin_retains_access(visitor_env):
    SessionLocal = visitor_env
    legacy_id = uuid.uuid4().hex
    with SessionLocal() as db:
        db.add(
            Conversation(
                id=legacy_id,
                visitor_session_id=None,
                title="Legacy pre-M4.1 conversation",
                status="active",
                preferred_language="en",
            )
        )
        db.commit()

    # Visitor with valid session cannot access legacy unowned conversation -> uniform 404
    with TestClient(app) as visitor:
        visitor.post("/api/conversations", json={})
        assert visitor.get(f"/api/conversations/{legacy_id}").status_code == 404

    # Admin authentication remains independent and can inspect legacy conversation
    with TestClient(app) as admin_client:
        login_res = admin_client.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        assert login_res.status_code == 200
        assert admin_client.get(f"/api/admin/conversations/{legacy_id}").status_code == 200


def test_untrusted_cross_origin_state_changing_requests_rejected(visitor_env):
    with TestClient(app) as client:
        # Untrusted origin cannot create conversation
        bad_create = client.post(
            "/api/conversations",
            json={},
            headers={"Origin": "https://evil.example.com"},
        )
        assert bad_create.status_code == 403

        # Trusted origin succeeds
        good_create = client.post(
            "/api/conversations",
            json={},
            headers={"Origin": "http://localhost:3000"},
        )
        assert good_create.status_code == 200
        conv_id = good_create.json()["id"]

        # Untrusted origin cannot mutate owned conversation
        assert (
            client.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "m-csrf", "content": "hi"},
                headers={"Origin": "https://evil.example.com"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/conversations/{conv_id}/handoff",
                json={"reason": "human_requested", "contact_email": "x@y.com"},
                headers={"Origin": "https://evil.example.com"},
            ).status_code
            == 403
        )
        # Untrusted Referer when Origin is absent -> 403
        assert (
            client.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "m-ref", "content": "hi"},
                headers={"Referer": "https://evil.example.com/page"},
            ).status_code
            == 403
        )


def test_production_origin_requirement_and_secure_cookie_attributes(visitor_env, monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(
        settings,
        "app_secret_key",
        "prod-visitor-test-secret-with-high-entropy-9876543210!",
    )
    monkeypatch.setattr(
        settings,
        "database_url",
        "postgresql+psycopg://prod_user:s3cure_pw@db.internal.agency:5432/ai_sales_prod",
    )
    monkeypatch.setattr(settings, "allowed_origins", "https://agency.example.com")

    with TestClient(app, base_url="https://testserver") as client:
        # Missing both Origin and Referer in production -> 403
        assert client.post("/api/conversations", json={}).status_code == 403

        # Trusted Origin in production sets Secure, HttpOnly, SameSite=lax
        create_res = client.post(
            "/api/conversations",
            json={},
            headers={"Origin": "https://agency.example.com"},
        )
        assert create_res.status_code == 200
        set_cookie = create_res.headers.get("set-cookie", "")
        assert "HttpOnly" in set_cookie
        assert "Secure" in set_cookie
        assert "SameSite=lax" in set_cookie

        # Revocation in production clears cookie with Secure attribute
        revoke_res = client.post(
            "/api/visitor/session/revoke",
            headers={"Origin": "https://agency.example.com"},
        )
        assert revoke_res.status_code == 200
        del_cookie = revoke_res.headers.get("set-cookie", "")
        assert "Secure" in del_cookie


def test_explicit_rotation_concurrent_rotation_failure_and_handoff_retry(visitor_env):
    SessionLocal = visitor_env
    from app.models import HandoffRequest

    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        token_1 = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)

        # Explicit rotation endpoint rotates token and preserves ownership
        rot_res = client.post("/api/visitor/session/rotate")
        assert rot_res.status_code == 200
        token_2 = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        assert token_2 and token_2 != token_1
        assert client.get(f"/api/conversations/{conv_id}").status_code == 200

        # Sequential handoff retries preserve ownership and do not duplicate open handoffs
        h1 = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_email": "lead@example.com",
                "follow_up_consent": True,
                "policy_version": "privacy_policy_v1",
            },
        )
        assert h1.status_code == 200
        h2 = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_phone": "+8801700000000",
                "follow_up_consent": True,
                "policy_version": "privacy_policy_v1",
            },
        )
        assert h2.status_code == 200
        assert h1.json()["id"] == h2.json()["id"]
        assert client.get(f"/api/conversations/{conv_id}").status_code == 200

        with SessionLocal() as db:
            handoffs = db.scalars(
                select(HandoffRequest).where(HandoffRequest.conversation_id == conv_id)
            ).all()
            assert len(handoffs) == 1

    # Simulate concurrent rotation failure: session already revoked before rotate_visitor_session executes
    from fastapi import HTTPException, Response as FastAPIResponse
    from app.visitor_auth import rotate_visitor_session

    with SessionLocal() as db:
        with TestClient(app) as c3:
            c3.post("/api/conversations", json={})
            t3 = c3.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        sess = db.scalar(
            select(VisitorSession).where(VisitorSession.token_hash == hash_session_token(t3))
        )
        # Another worker already revoked sess
        sess.revoked_at = datetime.now(timezone.utc)
        db.commit()

        resp = FastAPIResponse()
        with pytest.raises(HTTPException) as exc_info:
            rotate_visitor_session(db, resp, sess)
        assert exc_info.value.status_code == 401
        assert "set-cookie" not in resp.headers


def test_post_handoff_message_succeeds_with_rotated_session_and_rejects_old_token(
    visitor_env, monkeypatch
):
    SessionLocal = visitor_env
    from app.models import HandoffRequest

    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda *args, **kwargs: "Happy to keep helping while our team reviews your request.",
    )

    with TestClient(app) as client:
        conv_id = client.post(
            "/api/conversations",
            json={"title": "Post-handoff continuity", "preferred_language": "en"},
        ).json()["id"]
        pre_handoff_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        assert pre_handoff_token

        turn_1 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={
                "content": "We need a custom web app and want to talk to your team.",
                "client_message_id": "post-ho-turn-1",
            },
        )
        assert turn_1.status_code == 200

        handoff_res = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_name": "Nadia",
                "contact_email": "nadia@example.com",
                "follow_up_consent": True,
                "policy_version": "privacy_policy_v1",
            },
        )
        assert handoff_res.status_code == 200
        handoff_id = handoff_res.json()["id"]

        rotated_token = client.cookies.get(VISITOR_SESSION_COOKIE_NAME)
        assert rotated_token and rotated_token != pre_handoff_token

        # Old pre-rotation session token must be rejected.
        with TestClient(app) as stale_client:
            stale_client.cookies.set(VISITOR_SESSION_COOKIE_NAME, pre_handoff_token)
            stale_res = stale_client.post(
                f"/api/conversations/{conv_id}/messages",
                json={
                    "content": "Attempt with stale cookie",
                    "client_message_id": "post-ho-stale",
                },
            )
            assert stale_res.status_code == 401

        # Follow-up message with rotated cookie succeeds and keeps conversation active.
        turn_2 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={
                "content": "One more question: do you also support integrations?",
                "client_message_id": "post-ho-turn-2",
            },
        )
        assert turn_2.status_code == 200
        assert (
            turn_2.json()["content"]
            == "Happy to keep helping while our team reviews your request."
        )

        fetched = client.get(f"/api/conversations/{conv_id}")
        assert fetched.status_code == 200
        body = fetched.json()
        assert body["status"] == "active"
        assert len(body["messages"]) == 4

        with SessionLocal() as db:
            handoff = db.scalar(
                select(HandoffRequest).where(HandoffRequest.id == handoff_id)
            )
            assert handoff is not None
            assert handoff.status == "open"
            assert handoff.contact_email == "nadia@example.com"
