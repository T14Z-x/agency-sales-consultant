from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Conversation, Lead, LeadNote, ProfileFact, ServiceCatalog
from app.sales_intelligence import (
    ExtractedField,
    ExtractedProfileUpdate,
    build_sales_context_prompt,
    classify_fact_change,
    get_unresolved_conflicts,
    recompute_lead_intelligence,
    upsert_lead_and_merge_facts,
)


def _make_memory_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    return engine, SessionLocal


def test_detects_conflicting_business_type_and_preserves_original_until_clarified():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        conv = Conversation(id="conv-1", title="Eval 11", preferred_language="en")
        db.add(conv)
        db.commit()

        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-1",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Restaurant",
                    evidence_quote="I own a restaurant",
                )
            ),
            evidence_message_id=None,
            latest_user_message="I own a restaurant",
        )
        assert len(lead.facts) == 1
        assert lead.facts[0].value_text == "Restaurant"
        assert get_unresolved_conflicts(lead) == []

        # New conflicting business_type without explicit correction
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-1",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Clothing Brand",
                    evidence_quote="for our clothing brand",
                )
            ),
            evidence_message_id=None,
            latest_user_message="We need product pages for our clothing brand",
        )
        db.commit()

        assert len(lead.facts) == 1
        assert lead.facts[0].value_text == "Restaurant"
        conflicts = get_unresolved_conflicts(lead)
        assert len(conflicts) == 1
        assert conflicts[0].field_name == "business_type"
        assert conflicts[0].previous_value == "Restaurant"
        assert conflicts[0].new_value == "Clothing Brand"

        prompt = build_sales_context_prompt(lead, [])
        assert "Unresolved profile contradictions" in prompt
        assert "Restaurant" in prompt
        assert "Clothing Brand" in prompt


def test_explicit_customer_correction_updates_fact_and_resolves_conflict():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-2", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-2",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Restaurant",
                    evidence_quote="restaurant",
                )
            ),
            evidence_message_id=None,
            latest_user_message="We run a restaurant",
        )
        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-2",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Clothing Brand",
                    evidence_quote="clothing brand",
                )
            ),
            evidence_message_id=None,
            latest_user_message="for a clothing brand",
        )

        # Explicit correction clears conflict and updates stored fact
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-2",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Clothing Brand",
                    evidence_quote="Actually we are a clothing brand",
                )
            ),
            evidence_message_id=None,
            latest_user_message="Actually, we are a clothing brand, not a restaurant.",
        )
        db.commit()

        assert lead.facts[0].value_text == "Clothing Brand"
        assert get_unresolved_conflicts(lead) == []
        assert any("[RESOLVED:business_type]" in n.body for n in lead.notes)


def test_budget_update_and_expanded_service_requirements_not_flagged_as_contradictions():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-3", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-3",
            extracted=ExtractedProfileUpdate(
                budget_signal=ExtractedField(
                    value="50,000 BDT",
                    evidence_quote="around 50,000",
                ),
                required_features=ExtractedField(
                    value="Website only",
                    evidence_quote="website only",
                ),
            ),
            evidence_message_id=None,
            latest_user_message="Budget is around 50,000 for website only",
        )

        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-3",
            extracted=ExtractedProfileUpdate(
                budget_signal=ExtractedField(
                    value="80,000 BDT",
                    evidence_quote="can go up to 80,000",
                ),
                required_features=ExtractedField(
                    value="Website and mobile app",
                    evidence_quote="website and mobile app",
                ),
            ),
            evidence_message_id=None,
            latest_user_message="We can go up to 80,000 for website and mobile app",
        )
        db.commit()

        facts_by_name = {f.field_name: f.value_text for f in lead.facts}
        assert facts_by_name["budget_signal"] == "80,000 BDT"
        assert facts_by_name["required_features"] == "Website and mobile app"
        assert get_unresolved_conflicts(lead) == []


def test_detects_project_status_and_target_audience_conflicts():
    status_res = classify_fact_change(
        "current_challenges",
        "Planning stage",
        "Already launched",
        latest_user_message="Our platform is already launched",
    )
    assert status_res.kind == "contradiction"
    assert status_res.resolved_value == "Planning stage"

    audience_res = classify_fact_change(
        "target_audience",
        "Local customers",
        "International customers",
        latest_user_message="We sell to international customers",
    )
    assert audience_res.kind == "contradiction"
    assert audience_res.resolved_value == "Local customers"


def test_preserves_unresolved_conflicts_and_avoids_duplicate_facts_or_notes():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-4", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-4",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(value="Restaurant", evidence_quote="restaurant")
            ),
            evidence_message_id=None,
        )
        # Same conflict repeated twice + unrelated timeline update
        for _ in range(2):
            upsert_lead_and_merge_facts(
                db,
                conversation_id="conv-4",
                extracted=ExtractedProfileUpdate(
                    business_type=ExtractedField(
                        value="Clothing Brand", evidence_quote="clothing"
                    ),
                    timeline=ExtractedField(
                        value="Next month", evidence_quote="next month"
                    ),
                ),
                evidence_message_id=None,
            )
        db.commit()

        facts = db.scalars(select(ProfileFact).where(ProfileFact.lead_id != "")).all()
        assert len([f for f in facts if f.field_name == "business_type"]) == 1
        conflict_notes = [
            n
            for n in db.scalars(select(LeadNote)).all()
            if n.body.startswith("[CONFLICT:business_type]")
        ]
        assert len(conflict_notes) == 1

        lead = db.scalar(select(Lead).where(Lead.conversation_id == "conv-4"))
        assert lead is not None
        assert len(get_unresolved_conflicts(lead)) == 1


def test_explicit_correction_updates_downstream_qualification_and_matching():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-5", title="Eval 11", preferred_language="en"))
        db.add(
            ServiceCatalog(
                id="svc-ecom",
                slug="ecommerce-store",
                name="E-commerce Store",
                division="tech-products",
                description="Online store with checkout and cart",
                capabilities_json=["ecommerce", "store", "cart", "checkout", "shop"],
                exclusions_json=[],
                approval_status="approved",
                requires_discovery=False,
            )
        )
        db.add(
            ServiceCatalog(
                id="svc-booking",
                slug="booking-website",
                name="Booking Website",
                division="tech-products",
                description="Appointment booking and schedule for clinics",
                capabilities_json=["booking", "appointment", "schedule", "clinic"],
                exclusions_json=[],
                approval_status="approved",
                requires_discovery=False,
            )
        )
        db.commit()

        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-5",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(value="Clinic", evidence_quote="clinic"),
                website_goal=ExtractedField(
                    value="Appointment booking", evidence_quote="booking"
                ),
                required_features=ExtractedField(
                    value="Appointment schedule", evidence_quote="schedule"
                ),
            ),
            evidence_message_id=None,
        )
        recompute_lead_intelligence(db, lead)
        assert lead.recommended_service_slug == "booking-website"

        # Explicit correction switches business & features to e-commerce
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-5",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Online Shop", evidence_quote="Actually an online shop"
                ),
                website_goal=ExtractedField(
                    value="Sell products online", evidence_quote="sell products"
                ),
                required_features=ExtractedField(
                    value="Cart and checkout", evidence_quote="cart and checkout"
                ),
                timeline=ExtractedField(value="Next month", evidence_quote="next month"),
            ),
            evidence_message_id=None,
            latest_user_message="Actually I meant an online shop with cart and checkout, not a clinic.",
        )
        recompute_lead_intelligence(db, lead)
        assert lead.recommended_service_slug == "ecommerce-store"
        assert lead.readiness_level == "high"
        assert lead.stage == "qualified"


def test_handles_missing_or_incomplete_profile_information_safely():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-6", title="Eval 11", preferred_language="en"))
        db.commit()

        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-6",
            extracted=ExtractedProfileUpdate(),
            evidence_message_id=None,
            latest_user_message="Hi there",
        )
        recompute_lead_intelligence(db, lead)
        assert lead.facts == []
        assert lead.fit_level == "unknown"
        assert lead.intent_level == "unknown"
        assert lead.readiness_level == "unknown"
        assert get_unresolved_conflicts(lead) == []


def test_explicit_correction_is_scoped_to_matching_field_in_multi_field_message():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-multi", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-multi",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Restaurant", evidence_quote="restaurant"
                ),
                target_audience=ExtractedField(
                    value="Local customers", evidence_quote="local customers"
                ),
            ),
            evidence_message_id=None,
            latest_user_message="We are a restaurant serving local customers",
        )

        # Correction is scoped to business_type clause; target_audience clause has no correction marker
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-multi",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Bakery", evidence_quote="Actually we are a Bakery"
                ),
                target_audience=ExtractedField(
                    value="International customers",
                    evidence_quote="international customers",
                ),
            ),
            evidence_message_id=None,
            latest_user_message=(
                "Actually we are a Bakery, and we target international customers."
            ),
        )
        db.commit()

        facts = {f.field_name: f.value_text for f in lead.facts}
        assert facts["business_type"] == "Bakery"
        assert facts["target_audience"] == "Local customers"
        conflicts = get_unresolved_conflicts(lead)
        assert len(conflicts) == 1
        assert conflicts[0].field_name == "target_audience"


def test_conflict_storage_handles_apostrophes_quotes_and_special_chars():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-quote", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-quote",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Men's Clothing", evidence_quote="Men's Clothing"
                )
            ),
            evidence_message_id=None,
        )
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-quote",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value='Women\'s "Luxury" Salon',
                    evidence_quote='Women\'s "Luxury" Salon',
                )
            ),
            evidence_message_id=None,
        )
        db.commit()
        db.expire_all()

        reloaded = db.scalar(select(Lead).where(Lead.conversation_id == "conv-quote"))
        assert reloaded is not None
        conflicts = get_unresolved_conflicts(reloaded)
        assert len(conflicts) == 1
        assert conflicts[0].previous_value == "Men's Clothing"
        assert conflicts[0].new_value == 'Women\'s "Luxury" Salon'


def test_equivalent_wording_avoids_false_contradictions():
    assert (
        classify_fact_change("business_type", "Ecommerce Store", "Online Shop").kind
        != "contradiction"
    )
    assert (
        classify_fact_change("industry", "Apparel", "Fashion").kind
        != "contradiction"
    )
    assert (
        classify_fact_change(
            "website_goal", "Sell online", "Accept online orders"
        ).kind
        != "contradiction"
    )
    assert (
        classify_fact_change("business_type", "Restaurant", "Clothing Brand").kind
        == "contradiction"
    )


def test_conflict_resolution_persists_across_db_reload_and_allows_recurrence():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-reload", title="Eval 11", preferred_language="en"))
        db.commit()

        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-reload",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(value="Restaurant", evidence_quote="rest")
            ),
            evidence_message_id=None,
        )
        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-reload",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Clothing Brand", evidence_quote="cloth"
                )
            ),
            evidence_message_id=None,
        )
        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-reload",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(
                    value="Clothing Brand",
                    evidence_quote="Actually we are a clothing brand",
                )
            ),
            evidence_message_id=None,
            latest_user_message="Actually we are a clothing brand",
        )
        db.commit()
        db.expire_all()

        reloaded = db.scalar(select(Lead).where(Lead.conversation_id == "conv-reload"))
        assert reloaded is not None
        assert get_unresolved_conflicts(reloaded) == []

        # Genuine new contradiction back to Restaurant after resolution
        upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-reload",
            extracted=ExtractedProfileUpdate(
                business_type=ExtractedField(value="Restaurant", evidence_quote="rest")
            ),
            evidence_message_id=None,
        )
        db.commit()
        conflicts = get_unresolved_conflicts(reloaded)
        assert len(conflicts) == 1
        assert conflicts[0].previous_value == "Clothing Brand"
        assert conflicts[0].new_value == "Restaurant"


def test_explicit_correction_updates_denormalized_lead_company_and_contact():
    _, SessionLocal = _make_memory_db()
    with SessionLocal() as db:
        db.add(Conversation(id="conv-sync", title="Eval 11", preferred_language="en"))
        db.commit()

        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-sync",
            extracted=ExtractedProfileUpdate(
                company_name=ExtractedField(
                    value="Alpha Labs", evidence_quote="Alpha Labs"
                )
            ),
            evidence_message_id=None,
        )
        assert lead.company_name == "Alpha Labs"

        # Ambiguous change without correction phrase preserves Lead.company_name
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-sync",
            extracted=ExtractedProfileUpdate(
                company_name=ExtractedField(
                    value="Beta Studio", evidence_quote="Beta Studio"
                )
            ),
            evidence_message_id=None,
            latest_user_message="We saw Beta Studio online",
        )
        assert lead.company_name == "Alpha Labs"

        # Explicit correction updates both ProfileFact and Lead.company_name
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id="conv-sync",
            extracted=ExtractedProfileUpdate(
                company_name=ExtractedField(
                    value="Beta Studio",
                    evidence_quote="Actually our company is Beta Studio",
                )
            ),
            evidence_message_id=None,
            latest_user_message="Actually our company is Beta Studio, not Alpha Labs.",
        )
        assert lead.company_name == "Beta Studio"


def test_supports_bangla_and_banglish_explicit_corrections_heuristically():
    bn_res = classify_fact_change(
        "business_type",
        "রেস্টুরেন্ট",
        "ক্লোথিং ব্র্যান্ড",
        latest_user_message="আসলে আমাদের ব্যবসা ক্লোথিং ব্র্যান্ড",
    )
    assert bn_res.kind == "explicit_correction"

    banglish_res = classify_fact_change(
        "business_type",
        "Restaurant",
        "Clothing Brand",
        latest_user_message="asole amra clothing brand",
    )
    assert banglish_res.kind == "explicit_correction"


def test_bounds_additive_field_concatenation():
    long_existing = "Feature " + ("x" * 480)
    res = classify_fact_change(
        "required_features",
        long_existing,
        "Mobile app integration and payment gateway",
    )
    assert res.kind == "unchanged"
    assert res.resolved_value == long_existing
