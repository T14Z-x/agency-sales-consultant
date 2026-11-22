import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import llm_adapter
from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AdminUser
from app.sales_intelligence import ExtractedField, ExtractedProfileUpdate


@pytest.fixture
def intel_env(monkeypatch):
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
        yield client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def _login(client: TestClient, email: str, password: str):
    return client.post(
        "/api/admin/auth/login",
        json={"email": email, "password": password},
    )


def test_service_catalog_rbac_and_approval_lifecycle(intel_env):
    client = intel_env

    # Operator cannot create services
    assert _login(client, "sales@agency.local", "SuperSecureSales123!").status_code == 200
    assert (
        client.post(
            "/api/admin/services",
            json={
                "name": "E-commerce Website",
                "description": "Sell products online with cart and checkout.",
                "capabilities": ["product catalogue", "checkout", "orders"],
                "exclusions": ["native mobile app"],
            },
        ).status_code
        == 403
    )

    # Admin creates, approves, edits (resets to draft), and archives
    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    created = client.post(
        "/api/admin/services",
        json={
            "name": "E-commerce Website",
            "description": "Sell products online with cart and checkout.",
            "capabilities": ["product catalogue", "checkout", "orders"],
            "exclusions": ["native mobile app"],
        },
    )
    assert created.status_code == 201
    svc_id = created.json()["id"]
    assert created.json()["approval_status"] == "draft"

    approved = client.post(f"/api/admin/services/{svc_id}/approve")
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "approved"

    edited = client.patch(
        f"/api/admin/services/{svc_id}",
        json={"name": "E-commerce Storefront"},
    )
    assert edited.status_code == 200
    assert edited.json()["approval_status"] == "draft"
    assert edited.json()["version"] == 2

    archived = client.post(f"/api/admin/services/{svc_id}/archive")
    assert archived.status_code == 200
    assert archived.json()["approval_status"] == "archived"


def test_profile_extraction_matching_and_operator_fact_protection(
    intel_env,
    monkeypatch,
):
    client = intel_env
    captured_contexts: list[str | None] = []

    def fake_extract(messages, image_summary=None):
        latest = messages[-1][1]
        if "bakery" in latest.lower():
            return ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Bakery",
                    evidence_quote="I run a bakery",
                ),
                website_goal=ExtractedField(
                    value="Sell cakes and accept online orders",
                    evidence_quote="accept online orders",
                ),
                required_features=ExtractedField(
                    value="Product catalogue, cart, checkout, bKash payment",
                    evidence_quote="online orders and checkout",
                ),
            )
        return ExtractedProfileUpdate(
            business_type=ExtractedField(
                value="Wrong AI Guess",
                evidence_quote="some follow-up",
            ),
            timeline=ExtractedField(
                value="Next month",
                evidence_quote="launch next month",
            ),
        )

    def fake_reply(messages, preferred_language="auto", sales_context=None):
        captured_contexts.append(sales_context)
        return "Got it! Roughly how many products do you want to list?"

    monkeypatch.setattr("app.main.extract_profile_facts", fake_extract)
    monkeypatch.setattr("app.main.generate_reply", fake_reply)

    # Admin creates & approves E-commerce Website
    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    svc_id = client.post(
        "/api/admin/services",
        json={
            "name": "E-commerce Website",
            "description": "Online store with product catalogue, cart, and checkout.",
            "capabilities": ["product catalogue", "online orders", "checkout", "payment"],
            "exclusions": ["native mobile app"],
        },
    ).json()["id"]
    client.post(f"/api/admin/services/{svc_id}/approve")

    # Prospect sends first message -> extracts facts & matches E-commerce Website
    conv_id = client.post("/api/conversations", json={}).json()["id"]
    turn1 = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "intel-msg-1",
            "content": "I run a bakery and want to accept online orders and checkout.",
        },
    )
    assert turn1.status_code == 200
    assert captured_contexts[-1] is not None
    assert "E-commerce Website" in captured_contexts[-1]

    # Operator checks lead & corrects business_type
    leads = client.get("/api/admin/leads").json()
    assert leads["total"] == 1
    lead_id = leads["items"][0]["id"]
    assert leads["items"][0]["recommended_service_slug"] == "e-commerce-website"

    detail = client.get(f"/api/admin/leads/{lead_id}").json()
    biz_fact = next(f for f in detail["facts"] if f["field_name"] == "business_type")
    corrected = client.patch(
        f"/api/admin/leads/{lead_id}/facts/{biz_fact['id']}",
        json={
            "confirmation_status": "corrected",
            "value_text": "Artisan Pastry Bakery",
        },
    )
    assert corrected.status_code == 200

    # Prospect sends follow-up -> AI tries to overwrite business_type, but operator correction is preserved
    turn2 = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "intel-msg-2",
            "content": "We want to launch next month.",
        },
    )
    assert turn2.status_code == 200

    detail_after = client.get(f"/api/admin/leads/{lead_id}").json()
    biz_after = next(
        f for f in detail_after["facts"] if f["field_name"] == "business_type"
    )
    assert biz_after["value_text"] == "Artisan Pastry Bakery"
    assert biz_after["confirmation_status"] == "corrected"
    assert detail_after["readiness_level"] == "high"
    assert detail_after["stage"] == "qualified"


def test_llm_adapter_extract_profile_facts_validates_schema(monkeypatch):
    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            return SimpleNamespace(
                output_text=(
                    '{"business_type":{"value":"Dental Clinic","evidence_quote":"I run a dental clinic"},'
                    '"website_goal":{"value":"Online appointment booking","evidence_quote":"book appointments online"}}'
                )
            )

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    result = llm_adapter.extract_profile_facts(
        [("user", "I run a dental clinic and want patients to book appointments online.")]
    )

    assert result.business_type is not None
    assert result.business_type.value == "Dental Clinic"
    assert result.website_goal is not None
    assert result.timeline is None


def test_multi_division_matching_across_ads_branding_and_ai(
    intel_env,
    monkeypatch,
):
    client = intel_env

    def fake_extract(messages, image_summary=None):
        return ExtractedProfileUpdate(
            business_type=ExtractedField(
                value="D2C Skincare Brand",
                evidence_quote="skincare brand",
            ),
            service_interest_area=ExtractedField(
                value="Meta ads, logo branding, and n8n AI chatbot",
                evidence_quote="Meta ads, branding, and an AI chatbot",
            ),
            website_goal=ExtractedField(
                value="Launch brand, run paid ads, and automate customer support",
                evidence_quote="run Meta ads and automate support",
            ),
            required_features=ExtractedField(
                value="Logo design, Facebook and Instagram ads, AI chatbot, n8n automation",
                evidence_quote="logo, Meta ads, chatbot, n8n",
            ),
        )

    monkeypatch.setattr("app.main.extract_profile_facts", fake_extract)
    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda messages, preferred_language="auto", sales_context=None: (
            "Great mix! Are you starting from scratch with the brand identity or refreshing an existing logo?"
        ),
    )

    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    for payload in [
        {
            "division": "brand-creative",
            "name": "Brand Strategy & Identity",
            "description": "Logo design, visual identity, and brand guidelines.",
            "capabilities": ["logo design", "branding", "visual identity"],
            "requires_discovery": False,
        },
        {
            "division": "digital-growth",
            "name": "Performance Marketing & Paid Ads",
            "description": "Meta (Facebook and Instagram) and Google paid ads.",
            "capabilities": ["Meta ads", "Facebook and Instagram ads", "paid ads"],
            "requires_discovery": False,
        },
        {
            "division": "ai-automation",
            "name": "AI Customer Support Chatbots",
            "description": "AI chatbot and n8n workflow automation.",
            "capabilities": ["AI chatbot", "support", "n8n automation"],
            "requires_discovery": True,
        },
    ]:
        svc_id = client.post("/api/admin/services", json=payload).json()["id"]
        client.post(f"/api/admin/services/{svc_id}/approve")

    conv_id = client.post("/api/conversations", json={}).json()["id"]
    turn = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "multi-div-1",
            "content": "I run a skincare brand and need a logo, Meta ads, and an AI chatbot with n8n.",
        },
    )
    assert turn.status_code == 200

    leads = client.get("/api/admin/leads").json()
    assert leads["total"] == 1
    lead = leads["items"][0]
    assert len(lead["recommended_services"]) >= 2
    assert lead["requires_technical_review"] is True


def test_missing_facts_do_not_force_service_match(intel_env, monkeypatch):
    client = intel_env

    monkeypatch.setattr(
        "app.main.extract_profile_facts",
        lambda messages, image_summary=None: ExtractedProfileUpdate(),
    )
    monkeypatch.setattr(
        "app.main.generate_reply",
        lambda messages, preferred_language="auto", sales_context=None: (
            "Hi! Tell me a bit about your business and what you're hoping to build."
        ),
    )

    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    svc_id = client.post(
        "/api/admin/services",
        json={
            "division": "tech-products",
            "name": "Business Website",
            "description": "Company website.",
            "capabilities": ["company profile", "contact form"],
        },
    ).json()["id"]
    client.post(f"/api/admin/services/{svc_id}/approve")

    conv_id = client.post("/api/conversations", json={}).json()["id"]
    res = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={"client_message_id": "vague-1", "content": "Hi, I need some help."},
    )
    assert res.status_code == 200

    leads = client.get("/api/admin/leads").json()
    assert leads["total"] == 1
    assert leads["items"][0]["recommended_services"] == []
    assert leads["items"][0]["recommendation_confidence"] == "unknown"


def test_knowledge_base_grounding_and_handoff_workflow(intel_env, monkeypatch):
    client = intel_env
    captured_contexts: list[str | None] = []

    def fake_extract(messages, image_summary=None):
        return ExtractedProfileUpdate(
            business_type=ExtractedField(
                value="Manufacturing company",
                evidence_quote="manufacturing company",
            ),
            website_goal=ExtractedField(
                value="Digitize inventory and sales pipeline with ERP",
                evidence_quote="custom ERP system",
            ),
            required_features=ExtractedField(
                value="ERP, CRM, inventory management, operational reporting",
                evidence_quote="ERP, CRM, and inventory",
            ),
        )

    def fake_reply(messages, preferred_language="auto", sales_context=None):
        captured_contexts.append(sales_context)
        return "We start CRM and ERP projects with a discovery phase. Can I get your email so our team can reach out?"

    monkeypatch.setattr("app.main.extract_profile_facts", fake_extract)
    monkeypatch.setattr("app.main.generate_reply", fake_reply)

    # Operator cannot create knowledge docs
    assert _login(client, "sales@agency.local", "SuperSecureSales123!").status_code == 200
    assert (
        client.post(
            "/api/admin/knowledge",
            json={
                "title": "Should Fail",
                "category": "faq",
                "content": "Operators cannot publish knowledge directly.",
            },
        ).status_code
        == 403
    )

    # Admin creates & approves CRM/ERP service + one customer_facing doc + one internal_only doc
    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    svc_id = client.post(
        "/api/admin/services",
        json={
            "division": "tech-products",
            "name": "CRM & ERP Systems",
            "description": "Custom CRM and ERP business management systems.",
            "capabilities": ["CRM", "ERP", "inventory", "operational reporting"],
            "requires_discovery": True,
        },
    ).json()["id"]
    client.post(f"/api/admin/services/{svc_id}/approve")

    public_kb = client.post(
        "/api/admin/knowledge",
        json={
            "title": "Engagement Models",
            "category": "engagement_model",
            "audience": "customer_facing",
            "content": "CRM and ERP engagements begin with a scoped discovery phase.",
        },
    ).json()["id"]
    client.post(f"/api/admin/knowledge/{public_kb}/approve")

    internal_kb = client.post(
        "/api/admin/knowledge",
        json={
            "title": "Internal Margin Notes",
            "category": "policy",
            "audience": "internal_only",
            "content": "SECRET_INTERNAL_MARGIN_RULE",
        },
    ).json()["id"]
    client.post(f"/api/admin/knowledge/{internal_kb}/approve")

    # Prospect asks about ERP -> matches CRM & ERP (discovery_required) -> creates handoff + injects only public KB
    conv_id = client.post("/api/conversations", json={"preferred_language": "bn"}).json()["id"]
    turn = client.post(
        f"/api/conversations/{conv_id}/messages",
        json={
            "client_message_id": "erp-bn-1",
            "content": "আমাদের manufacturing company-র জন্য custom ERP, CRM আর inventory দরকার। মানুষের সাথে কথা বলতে চাই।",
        },
    )
    assert turn.status_code == 200
    assert turn.json()["handoff_suggested"] is True
    assert turn.json()["handoff_id"] is not None
    assert captured_contexts[-1] is not None
    assert "scoped discovery phase" in captured_contexts[-1]
    assert "SECRET_INTERNAL_MARGIN_RULE" not in captured_contexts[-1]

    # Visitor submits contact details via /handoff
    submitted = client.post(
        f"/api/conversations/{conv_id}/handoff",
        json={
            "reason": "human_requested",
            "contact_name": "Rahim Uddin",
            "contact_email": "rahim@example.com",
            "contact_phone": "+8801700000000",
            "follow_up_consent": True,
            "policy_version": "privacy_policy_v1",
        },
    )
    assert submitted.status_code == 200
    handoff_id = submitted.json()["id"]

    # Operator resolves handoff in /api/admin/handoffs
    assert _login(client, "sales@agency.local", "SuperSecureSales123!").status_code == 200
    handoffs = client.get("/api/admin/handoffs?status=open").json()
    assert len(handoffs) == 1
    assert handoffs[0]["contact_email"] == "rahim@example.com"

    resolved = client.patch(
        f"/api/admin/handoffs/{handoff_id}",
        json={"status": "resolved", "resolution_note": "Scheduled discovery call."},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"
    assert resolved.json()["resolved_at"] is not None
    assert resolved.json()["resolution_note"] == "Scheduled discovery call."


def test_no_duplicate_api_routes_registered():
    from fastapi.routing import APIRoute
    from app.main import app

    seen: dict[tuple[str, str], str] = {}
    duplicates: list[tuple[str, str]] = []
    for route in app.routes:
        if isinstance(route, APIRoute):
            for method in route.methods or ():
                key = (method, route.path)
                if key in seen:
                    duplicates.append(key)
                seen[key] = route.name
    assert duplicates == []


def test_knowledge_update_resets_approval_and_archive_excludes_from_retrieval(intel_env):
    client = intel_env

    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    created = client.post(
        "/api/admin/knowledge",
        json={
            "title": "Revision Policy",
            "category": "policy",
            "audience": "customer_facing",
            "content": "Two rounds of design revisions are included.",
        },
    )
    assert created.status_code == 201
    doc_id = created.json()["id"]

    approved = client.post(f"/api/admin/knowledge/{doc_id}/approve")
    assert approved.status_code == 200
    assert approved.json()["approval_status"] == "approved"

    # Operator cannot edit or archive knowledge docs
    assert _login(client, "sales@agency.local", "SuperSecureSales123!").status_code == 200
    assert (
        client.patch(
            f"/api/admin/knowledge/{doc_id}",
            json={"content": "Unauthorized edit"},
        ).status_code
        == 403
    )
    assert client.post(f"/api/admin/knowledge/{doc_id}/archive").status_code == 403

    # Admin edit resets approval_status back to draft
    assert _login(client, "admin@agency.local", "SuperSecureAdmin123!").status_code == 200
    updated = client.patch(
        f"/api/admin/knowledge/{doc_id}",
        json={"content": "Three rounds of design revisions are included."},
    )
    assert updated.status_code == 200
    assert updated.json()["approval_status"] == "draft"
    assert updated.json()["approved_at"] is None

    # Archive transitions to archived
    archived = client.post(f"/api/admin/knowledge/{doc_id}/archive")
    assert archived.status_code == 200
    assert archived.json()["approval_status"] == "archived"
