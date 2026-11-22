"""Tests for ISS-07 Phase 1: Admin User Management API & Security Controls."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AdminSession, AdminUser, AuditLog


@pytest.fixture
def users_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "rate_limit_enabled", False)

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id="admin-1",
                    email="admin@agency.local",
                    password_hash=hash_password("SuperSecureAdmin123!"),
                    full_name="Primary Admin",
                    role="admin",
                    is_active=True,
                ),
                AdminUser(
                    id="op-1",
                    email="sales@agency.local",
                    password_hash=hash_password("SuperSecureSales123!"),
                    full_name="Sales Operator",
                    role="operator",
                    is_active=True,
                ),
            ]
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
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def test_user_management_permissions_and_csrf(users_env):
    with TestClient(app) as anon:
        assert anon.get("/api/admin/users").status_code == 401
        assert (
            anon.post(
                "/api/admin/users",
                json={
                    "email": "new@agency.local",
                    "full_name": "New",
                    "role": "operator",
                    "temporary_password": "TempPassword123!",
                },
            ).status_code
            == 401
        )

    with TestClient(app) as op:
        op.post(
            "/api/admin/auth/login",
            json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
        )
        assert op.get("/api/admin/users").status_code == 403
        assert (
            op.post(
                "/api/admin/users",
                json={
                    "email": "new@agency.local",
                    "full_name": "New",
                    "role": "operator",
                    "temporary_password": "TempPassword123!",
                },
            ).status_code
            == 403
        )
        assert (
            op.patch("/api/admin/users/admin-1", json={"is_active": False}).status_code
            == 403
        )
        assert (
            op.post(
                "/api/admin/users/admin-1/reset-password",
                json={"temporary_password": "TempPassword123!"},
            ).status_code
            == 403
        )
        assert op.post("/api/admin/users/admin-1/revoke-sessions").status_code == 403

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        csrf = admin.post(
            "/api/admin/users",
            json={
                "email": "new@agency.local",
                "full_name": "New",
                "role": "operator",
                "temporary_password": "TempPassword123!",
            },
            headers={"Origin": "https://evil.example"},
        )
        assert csrf.status_code == 403


def test_user_crud_validation_last_admin_self_lockout_and_session_revocation(users_env):
    SessionLocal = users_env

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )

        # Validation failures
        assert (
            admin.post(
                "/api/admin/users",
                json={
                    "email": "bad-email",
                    "full_name": "Bad",
                    "role": "operator",
                    "temporary_password": "TempPassword123!",
                },
            ).status_code
            == 422
        )
        assert (
            admin.post(
                "/api/admin/users",
                json={
                    "email": "dup@agency.local",
                    "full_name": "Invalid Role",
                    "role": "superadmin",
                    "temporary_password": "TempPassword123!",
                },
            ).status_code
            == 422
        )
        assert (
            admin.post(
                "/api/admin/users",
                json={
                    "email": "short@agency.local",
                    "full_name": "Short Pass",
                    "role": "operator",
                    "temporary_password": "short",
                },
            ).status_code
            == 422
        )

        # Duplicate email rejected
        assert (
            admin.post(
                "/api/admin/users",
                json={
                    "email": "SALES@agency.local",
                    "full_name": "Dup",
                    "role": "operator",
                    "temporary_password": "TempPassword123!",
                },
            ).status_code
            == 409
        )

        # Self-lockout prevented
        assert (
            admin.patch("/api/admin/users/admin-1", json={"is_active": False}).status_code
            == 409
        )
        assert (
            admin.patch("/api/admin/users/admin-1", json={"role": "operator"}).status_code
            == 409
        )

        # Create second admin -> never expose password_hash or raw password
        c_res = admin.post(
            "/api/admin/users",
            json={
                "email": "admin2@agency.local",
                "full_name": "Second Admin",
                "role": "admin",
                "temporary_password": "TempAdminPassword123!",
            },
        )
        assert c_res.status_code == 201
        assert "password_hash" not in c_res.text
        assert "TempAdminPassword123!" not in c_res.text
        admin2_id = c_res.json()["id"]
        assert c_res.json()["must_change_password"] is True

        # Second admin logs in, changes temporary password, and logs in with new password
        with TestClient(app) as admin2:
            l2 = admin2.post(
                "/api/admin/auth/login",
                json={
                    "email": "admin2@agency.local",
                    "password": "TempAdminPassword123!",
                },
            )
            assert l2.status_code == 200
            assert l2.json()["must_change_password"] is True

            cp = admin2.post(
                "/api/admin/auth/change-password",
                json={
                    "current_password": "TempAdminPassword123!",
                    "new_password": "PermanentAdminPassword123!",
                },
            )
            assert cp.status_code == 200
            assert cp.json()["must_change_password"] is False

            # Role change on admin2 -> revokes admin2's active sessions
            demote = admin.patch(
                f"/api/admin/users/{admin2_id}",
                json={"full_name": "Second Operator", "role": "operator"},
            )
            assert demote.status_code == 200
            assert demote.json()["role"] == "operator"
            assert demote.json()["full_name"] == "Second Operator"
            assert admin2.get("/api/admin/auth/me").status_code == 401

        # Deactivate operator and verify login blocked + sessions revoked
        with TestClient(app) as op_sess:
            op_sess.post(
                "/api/admin/auth/login",
                json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
            )
            assert op_sess.get("/api/admin/auth/me").status_code == 200

            deact = admin.patch("/api/admin/users/op-1", json={"is_active": False})
            assert deact.status_code == 200
            assert deact.json()["is_active"] is False
            assert op_sess.get("/api/admin/auth/me").status_code == 401

        # Reactivate + password reset sets must_change_password=True and revokes sessions
        assert admin.patch("/api/admin/users/op-1", json={"is_active": True}).status_code == 200
        with TestClient(app) as op_sess2:
            op_sess2.post(
                "/api/admin/auth/login",
                json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
            )
            rp = admin.post(
                "/api/admin/users/op-1/reset-password",
                json={"temporary_password": "ResetTempPassword999!"},
            )
            assert rp.status_code == 200
            assert rp.json()["must_change_password"] is True
            assert "ResetTempPassword999!" not in rp.text
            assert op_sess2.get("/api/admin/auth/me").status_code == 401

        # Manual revoke-sessions
        rev = admin.post(f"/api/admin/users/{admin2_id}/revoke-sessions")
        assert rev.status_code == 200

        # Audit logs recorded without passwords
        with SessionLocal() as db:
            logs = list(db.scalars(select(AuditLog)).all())
            actions = {l.action for l in logs}
            assert {
                "user.created",
                "user.updated",
                "user.role_changed",
                "user.deactivated",
                "user.activated",
                "user.password_reset",
                "user.sessions_revoked",
                "auth.password_changed",
            }.issubset(actions)
            for l in logs:
                meta = str(l.metadata_json or "")
                assert "TempAdminPassword123!" not in meta
                assert "ResetTempPassword999!" not in meta


def test_last_active_admin_protected_under_concurrent_demotion(tmp_path: Path):
    """Verify two admins cannot simultaneously demote/deactivate each other leaving 0 admins."""
    db_file = tmp_path / "concurrent_admins.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id="a1",
                    email="a1@agency.local",
                    password_hash=hash_password("Password12345!"),
                    full_name="Admin 1",
                    role="admin",
                    is_active=True,
                ),
                AdminUser(
                    id="a2",
                    email="a2@agency.local",
                    password_hash=hash_password("Password12345!"),
                    full_name="Admin 2",
                    role="admin",
                    is_active=True,
                ),
            ]
        )
        db.commit()

    from app.admin_routes import AdminUserUpdateRequest, update_admin_user

    def demote_target(actor_id: str, target_id: str):
        actor = AdminUser(
            id=actor_id,
            email=f"{actor_id}@agency.local",
            password_hash="x",
            full_name="Admin",
            role="admin",
            is_active=True,
        )
        with SessionLocal() as db:
            try:
                update_admin_user(
                    user_id=target_id,
                    payload=AdminUserUpdateRequest(is_active=False),
                    current_admin=actor,
                    db=db,
                )
                return "ok"
            except Exception as err:
                db.rollback()
                return f"err:{getattr(err, 'status_code', type(err).__name__)}"

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(demote_target, "a1", "a2")
        f2 = pool.submit(demote_target, "a2", "a1")
        results = [f1.result(), f2.result()]

    assert sorted(results) == ["err:409", "ok"]
    with SessionLocal() as db:
        active_admins = list(
            db.scalars(
                select(AdminUser).where(
                    AdminUser.role == "admin", AdminUser.is_active.is_(True)
                )
            ).all()
        )
        assert len(active_admins) == 1

    engine.dispose()


def test_must_change_password_blocks_protected_endpoints_until_changed(users_env):
    # Unauthenticated remains rejected
    with TestClient(app) as anon:
        assert anon.get("/api/admin/auth/me").status_code == 401
        assert anon.get("/api/admin/overview").status_code == 401
        assert anon.get("/api/admin/users").status_code == 401

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        # Ordinary admin with must_change_password=False retains access
        assert admin.get("/api/admin/users").status_code == 200

        # Provision a new admin and a new operator (both start with must_change_password=True)
        res_a = admin.post(
            "/api/admin/users",
            json={
                "email": "tempadmin@agency.local",
                "full_name": "Temp Admin",
                "role": "admin",
                "temporary_password": "TempPassword123!",
            },
        )
        assert res_a.status_code == 201
        res_o = admin.post(
            "/api/admin/users",
            json={
                "email": "tempop@agency.local",
                "full_name": "Temp Operator",
                "role": "operator",
                "temporary_password": "TempPassword123!",
            },
        )
        assert res_o.status_code == 201

    # Ordinary operator with must_change_password=False retains operator access
    with TestClient(app) as op:
        op.post(
            "/api/admin/auth/login",
            json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
        )
        assert op.get("/api/admin/overview").status_code == 200
        assert op.get("/api/admin/users").status_code == 403

    # Temp admin with must_change_password=True is blocked from operator & admin routes
    with TestClient(app) as temp_admin:
        temp_admin.post(
            "/api/admin/auth/login",
            json={"email": "tempadmin@agency.local", "password": "TempPassword123!"},
        )
        ov = temp_admin.get("/api/admin/overview")
        assert ov.status_code == 403
        assert ov.json()["detail"]["code"] == "password_change_required"

        convs = temp_admin.get("/api/admin/conversations")
        assert convs.status_code == 403
        assert convs.json()["detail"]["code"] == "password_change_required"

        users_res = temp_admin.get("/api/admin/users")
        assert users_res.status_code == 403
        assert users_res.json()["detail"]["code"] == "password_change_required"

        audit_res = temp_admin.get("/api/admin/audit-logs")
        assert audit_res.status_code == 403
        assert audit_res.json()["detail"]["code"] == "password_change_required"

        # /auth/me and /auth/logout remain accessible
        me_res = temp_admin.get("/api/admin/auth/me")
        assert me_res.status_code == 200
        assert me_res.json()["must_change_password"] is True
        assert temp_admin.post("/api/admin/auth/logout").status_code == 200

        # Log back in, change password, and verify same session now accesses admin routes
        temp_admin.post(
            "/api/admin/auth/login",
            json={"email": "tempadmin@agency.local", "password": "TempPassword123!"},
        )
        cp = temp_admin.post(
            "/api/admin/auth/change-password",
            json={
                "current_password": "TempPassword123!",
                "new_password": "NewPermanentPassword123!",
            },
        )
        assert cp.status_code == 200
        assert cp.json()["must_change_password"] is False
        assert temp_admin.get("/api/admin/overview").status_code == 200
        assert temp_admin.get("/api/admin/users").status_code == 200

    # Temp operator after changing password accesses operator routes but still 403 on admin routes
    with TestClient(app) as temp_op:
        temp_op.post(
            "/api/admin/auth/login",
            json={"email": "tempop@agency.local", "password": "TempPassword123!"},
        )
        assert temp_op.get("/api/admin/overview").status_code == 403
        assert (
            temp_op.post(
                "/api/admin/auth/change-password",
                json={
                    "current_password": "TempPassword123!",
                    "new_password": "NewOpPassword123!",
                },
            ).status_code
            == 200
        )
        assert temp_op.get("/api/admin/overview").status_code == 200
        assert temp_op.get("/api/admin/users").status_code == 403
