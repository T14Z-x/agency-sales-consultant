"""Tests for Phase 3 Step 2A backend production hardening."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import Response
from fastapi.testclient import TestClient

from app.admin_auth import clear_session_cookie, require_origin_check, set_session_cookie
from app.config import (
    DEFAULT_APP_SECRET_KEY,
    DEFAULT_DATABASE_URL,
    Settings,
    settings,
    validate_production_settings,
)
from app.main import (
    CORS_ALLOWED_HEADERS,
    CORS_ALLOWED_METHODS,
    app,
)
from app.rate_limit import get_client_ip

VALID_PROD_SECRET = "prod-s3cr3t-k3y-with-high-entropy-9876543210-XYZ!"
VALID_PROD_DB = "postgresql+psycopg://prod_user:s3cure_pw@db.internal.agency:5432/ai_sales_prod"
VALID_PROD_ORIGINS = "https://agency.example.com,https://admin.agency.example.com"


def _make_prod_settings(**overrides) -> Settings:
    data = {
        "app_env": "production",
        "app_secret_key": VALID_PROD_SECRET,
        "database_url": VALID_PROD_DB,
        "allowed_origins": VALID_PROD_ORIGINS,
    }
    data.update(overrides)
    return Settings(**data)


# ---------------------------------------------------------------------------
# 1. Production startup validation
# ---------------------------------------------------------------------------


def test_validate_production_settings_accepts_valid_production_config():
    cfg = _make_prod_settings()
    validate_production_settings(cfg)


@pytest.mark.parametrize("env_name", ["development", "test", "staging"])
def test_validate_production_settings_skips_non_production_environments(env_name: str):
    cfg = Settings(
        app_env=env_name,
        app_secret_key=DEFAULT_APP_SECRET_KEY,
        database_url=DEFAULT_DATABASE_URL,
        allowed_origins="http://localhost:3000",
    )
    validate_production_settings(cfg)


@pytest.mark.parametrize(
    "bad_secret",
    [
        "",
        "   ",
        DEFAULT_APP_SECRET_KEY,
        "change-me",
        "your-secret-key-that-is-over-32-characters-long",
        "short-secret-123",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    ],
)
def test_validate_production_settings_rejects_weak_secrets_without_leaking_value(
    bad_secret: str,
):
    cfg = _make_prod_settings(app_secret_key=bad_secret)
    with pytest.raises(ValueError) as exc_info:
        validate_production_settings(cfg)
    message = str(exc_info.value)
    assert "APP_SECRET_KEY" in message
    if bad_secret.strip():
        assert bad_secret.strip() not in message


@pytest.mark.parametrize(
    "bad_db_url",
    [
        "",
        DEFAULT_DATABASE_URL,
        "sqlite:///./local.db",
        "postgresql+psycopg://prod_user:superSecretPass99@localhost:5432/ai_sales",
        "postgresql+psycopg://prod_user:superSecretPass99@127.0.0.1:5432/ai_sales",
        "postgresql+psycopg://prod_user:superSecretPass99@[::1]:5432/ai_sales",
        "postgresql+psycopg://app:app@db.internal.agency:5432/ai_sales",
    ],
)
def test_validate_production_settings_rejects_insecure_database_urls_without_leaking_password(
    bad_db_url: str,
):
    cfg = _make_prod_settings(database_url=bad_db_url)
    with pytest.raises(ValueError) as exc_info:
        validate_production_settings(cfg)
    message = str(exc_info.value)
    assert "DATABASE_URL" in message
    assert "superSecretPass99" not in message


@pytest.mark.parametrize(
    "bad_origins",
    [
        "",
        "*",
        "https://agency.example.com,*",
        "http://agency.example.com",
        "https://localhost:3000",
        "https://127.0.0.1:3000",
        "https://agency.example.com/chat",
    ],
)
def test_validate_production_settings_rejects_invalid_allowed_origins(bad_origins: str):
    cfg = _make_prod_settings(allowed_origins=bad_origins)
    with pytest.raises(ValueError) as exc_info:
        validate_production_settings(cfg)
    assert "ALLOWED_ORIGINS" in str(exc_info.value)


def test_app_lifespan_fails_fast_on_insecure_production_startup(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "app_secret_key", DEFAULT_APP_SECRET_KEY)
    monkeypatch.setattr(settings, "database_url", DEFAULT_DATABASE_URL)
    monkeypatch.setattr(settings, "allowed_origins", "http://localhost:3000")

    with pytest.raises(ValueError, match="Invalid production configuration"):
        with TestClient(app):
            pass


def test_app_lifespan_succeeds_with_valid_production_settings(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "app_secret_key", VALID_PROD_SECRET)
    monkeypatch.setattr(settings, "database_url", VALID_PROD_DB)
    monkeypatch.setattr(settings, "allowed_origins", VALID_PROD_ORIGINS)

    with TestClient(app) as client:
        res = client.get("/health")
        assert res.status_code == 200


# ---------------------------------------------------------------------------
# 2. Docs / OpenAPI exposure & CORS
# ---------------------------------------------------------------------------


def test_docs_and_openapi_available_in_dev_and_disabled_in_production(monkeypatch):
    with TestClient(app) as dev_client:
        assert dev_client.get("/docs").status_code == 200
        assert dev_client.get("/redoc").status_code == 200
        assert dev_client.get("/openapi.json").status_code == 200

    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "app_secret_key", VALID_PROD_SECRET)
    monkeypatch.setattr(settings, "database_url", VALID_PROD_DB)
    monkeypatch.setattr(settings, "allowed_origins", VALID_PROD_ORIGINS)

    with TestClient(app) as prod_client:
        assert prod_client.get("/docs").status_code == 404
        assert prod_client.get("/redoc").status_code == 404
        assert prod_client.get("/openapi.json").status_code == 404


def test_cors_allows_configured_origin_and_explicit_methods_headers_and_rejects_unapproved():
    with TestClient(app) as client:
        allowed_preflight = client.options(
            "/api/conversations",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        assert allowed_preflight.status_code == 200
        assert allowed_preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"
        assert allowed_preflight.headers.get("access-control-allow-credentials") == "true"
        allow_methods = allowed_preflight.headers.get("access-control-allow-methods", "")
        for method in CORS_ALLOWED_METHODS:
            assert method in allow_methods
        assert "*" not in allow_methods
        allow_headers = allowed_preflight.headers.get("access-control-allow-headers", "")
        assert "Content-Type" in allow_headers
        assert "*" not in allow_headers

        disallowed_origin = client.options(
            "/api/conversations",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        assert disallowed_origin.headers.get("access-control-allow-origin") is None

        disallowed_method = client.options(
            "/api/conversations",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "TRACE",
            },
        )
        assert disallowed_method.status_code == 400


# ---------------------------------------------------------------------------
# 3. Security headers
# ---------------------------------------------------------------------------


def test_security_headers_present_and_hsts_only_on_production_https(monkeypatch):
    with TestClient(app) as dev_client:
        res = dev_client.get("/health")
        assert res.status_code == 200
        assert res.headers.get("x-content-type-options") == "nosniff"
        assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert res.headers.get("permissions-policy") == "camera=(), microphone=(), geolocation=()"
        assert res.headers.get("x-frame-options") == "DENY"
        assert "strict-transport-security" not in res.headers

        admin_res = dev_client.get("/api/admin/auth/me")
        assert admin_res.headers.get("cache-control") == "no-store"

    monkeypatch.setattr(settings, "app_env", "production")
    monkeypatch.setattr(settings, "app_secret_key", VALID_PROD_SECRET)
    monkeypatch.setattr(settings, "database_url", VALID_PROD_DB)
    monkeypatch.setattr(settings, "allowed_origins", VALID_PROD_ORIGINS)

    with TestClient(app, base_url="http://api.agency.example.com") as prod_http_client:
        http_res = prod_http_client.get("/health")
        assert "strict-transport-security" not in http_res.headers

    with TestClient(app, base_url="https://api.agency.example.com") as prod_https_client:
        https_res = prod_https_client.get("/health")
        assert (
            https_res.headers.get("strict-transport-security")
            == "max-age=31536000; includeSubDomains"
        )


# ---------------------------------------------------------------------------
# 4. Admin cookie deletion flags & production Origin/Referer enforcement
# ---------------------------------------------------------------------------


def test_admin_clear_session_cookie_matches_security_flags(monkeypatch):
    monkeypatch.setattr(settings, "app_env", "production")
    set_resp = Response()
    set_session_cookie(set_resp, "raw-token-value")
    clear_resp = Response()
    clear_session_cookie(clear_resp)

    set_header = set_resp.headers.get("set-cookie", "").lower()
    clear_header = clear_resp.headers.get("set-cookie", "").lower()
    assert "httponly" in set_header and "secure" in set_header and "samesite=lax" in set_header
    assert "httponly" in clear_header and "secure" in clear_header and "samesite=lax" in clear_header

    monkeypatch.setattr(settings, "app_env", "development")
    dev_clear_resp = Response()
    clear_session_cookie(dev_clear_resp)
    dev_clear_header = dev_clear_resp.headers.get("set-cookie", "").lower()
    assert "httponly" in dev_clear_header and "samesite=lax" in dev_clear_header
    assert "secure" not in dev_clear_header


def test_admin_require_origin_check_enforces_origin_or_referer_in_production(monkeypatch):
    monkeypatch.setattr(settings, "allowed_origins", "https://admin.agency.example.com")
    monkeypatch.setattr(settings, "app_env", "production")

    def _req(headers: dict[str, str]):
        return SimpleNamespace(headers=headers)

    # Missing both Origin and Referer -> 403 in production
    with pytest.raises(Exception) as exc_missing:
        require_origin_check(_req({}))
    assert getattr(exc_missing.value, "status_code", None) == 403

    # Invalid Origin -> 403
    with pytest.raises(Exception) as exc_bad_origin:
        require_origin_check(_req({"origin": "https://evil.example.com"}))
    assert getattr(exc_bad_origin.value, "status_code", None) == 403

    # Invalid Referer -> 403
    with pytest.raises(Exception) as exc_bad_ref:
        require_origin_check(_req({"referer": "https://evil.example.com/admin"}))
    assert getattr(exc_bad_ref.value, "status_code", None) == 403

    # Valid Origin -> passes
    require_origin_check(_req({"origin": "https://admin.agency.example.com"}))

    # Valid Referer -> passes
    require_origin_check(_req({"referer": "https://admin.agency.example.com/admin/leads"}))

    # Development remains compatible when Origin/Referer are absent
    monkeypatch.setattr(settings, "app_env", "development")
    require_origin_check(_req({}))


# ---------------------------------------------------------------------------
# 5. Trusted proxy IP parsing & X-Forwarded-For spoof resistance
# ---------------------------------------------------------------------------


def test_get_client_ip_resists_spoofed_xff_and_supports_cidr_ranges(monkeypatch):
    def _req(peer: str, xff: str | None = None):
        headers = {"x-forwarded-for": xff} if xff is not None else {}
        return SimpleNamespace(client=SimpleNamespace(host=peer), headers=headers)

    # Untrusted peer: always ignore X-Forwarded-For
    monkeypatch.setattr(settings, "trusted_proxy_ips", "10.0.0.0/8")
    assert get_client_ip(_req("198.51.100.7", "203.0.113.99")) == "198.51.100.7"

    # Trusted proxy via CIDR: client prepends spoofed IP, proxy appends real IP
    assert (
        get_client_ip(_req("10.0.1.5", "1.2.3.4, 203.0.113.50"))
        == "203.0.113.50"
    )

    # Multi-hop trusted proxies: walks right-to-left skipping trusted hops
    monkeypatch.setattr(settings, "trusted_proxy_ips", "10.0.0.0/8,172.16.0.0/12")
    assert (
        get_client_ip(_req("10.0.1.5", "1.2.3.4, 203.0.113.50, 172.16.4.9"))
        == "203.0.113.50"
    )

    # Empty X-Forwarded-For from trusted peer falls back to peer IP
    assert get_client_ip(_req("10.0.1.5", "")) == "10.0.1.5"
