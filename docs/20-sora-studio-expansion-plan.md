# 20 — Multi-Division Agency Expansion Plan

**Status:** `in_progress` (Phases 1–3 implemented; Phase 4 planned) — based on [`docs/Services_and_Capabilities_v1.md`](Services_and_Capabilities_v1.md)<br>
**Goal:** Evolve the assistant from a single-focus "website agency" consultant into a full multi-division AI Sales Consultant covering **Brand & Creative**, **Digital Growth**, **Technology & Digital Products**, and **AI & Automation**—without hardcoding an unconfirmed agency brand name.

---

## 1. What Changes From the Current Prototype

| Area | Current State | Target State |
|---|---|---|
| **Brand & Scope** | Prompts & UI say *"Website development agency"* | Configurable agency profile (no hardcoded brand name) across 4 divisions (*Creative, Marketing, Software & AI*) |
| **Service Catalogue** | 9 website-only draft services | **19 services** grouped by **4 divisions** + deliverables, exclusions, and engagement models |
| **Recommendations** | Single `recommended_service_slug` | **Multi-service matching** (supports integrated solutions across divisions, e.g., *E-commerce + Paid Ads + Brand*) |
| **Profile Extraction** | Website-centric (`website_goal`) | Division-aware (`primary_goal`, `service_area`, `needed_capabilities`, `engagement_model`, `current_tools_or_channels`) |
| **Commercial & Policy Rules** | Website pricing/timeline guardrails | Adds Section 6 rules: **ad spend separate**, **pass-through API/hosting costs**, **no guaranteed rankings/ROAS**, **CRM/ERP requires discovery** |
| **Frontend Landing** | 4 website starter chips | 4 division starter chips (*Brand & Design*, *Growth & Paid Ads*, *Web, Apps & CRM*, *AI & Automation*) |

---

## 2. Phased Implementation Plan

### Phase 1 — Multi-Division Service Catalogue & Seed Data (Backend + `/admin/services`)
1. **Migration `008_expand_service_catalog_divisions.sql`:**
   - Add `division` (`brand-creative`, `digital-growth`, `tech-products`, `ai-automation`), `deliverables_json`, `engagement_models_json`, and `requires_discovery` (`BOOLEAN`) to `service_catalog`.
   - Seed all **19 services** from [`Services_and_Capabilities_v1.md`](Services_and_Capabilities_v1.md) as `draft` (and archive/map the initial 9 website-only seeds cleanly so there are no duplicates).
2. **Update `/api/admin/services` & `/admin/services` UI:**
   - Add division filter & grouping (`Brand & Creative Studio`, `Digital Growth Studio`, `Technology & Digital Products`, `AI & Automation Lab`).
   - Show deliverables, exclusions, and "Requires Discovery" badge so you can review and **Approve** each service you're ready to sell.

### Phase 2 — Multi-Division Prompts & General-Purpose Extraction
1. **Update `prompts/human.md` & `prompts/classic.md`:**
   - Broaden persona from *"website consultant"* to *"senior consultant for a creative, marketing, software, and AI agency"* (never hardcoding an unconfirmed brand name).
   - Add the **non-negotiable commercial boundaries** from Section 6:
     - Never guarantee SEO rankings, ROAS, traffic, or revenue.
     - Clarify when relevant that ad spend, hosting/domains, and third-party API/AI usage are separate from service fees.
     - State that CRM/ERP and complex AI builds require a dedicated discovery/scoping phase before fixed pricing.
2. **Update `backend/app/sales_intelligence.py` & `llm_adapter.py`:**
   - Broaden `ExtractedProfileUpdate` so it captures needs across all 4 divisions (e.g., `business_type`, `industry`, `primary_goal`, `required_capabilities`, `current_channels_or_tools`, `design_or_brand_notes`, `engagement_model_preference`, `timeline`, `budget_signal`).
   - Upgrade `recompute_lead_intelligence()` to return **1 primary + up to 2 complementary approved services** (e.g., *E-commerce Development* + *Performance Marketing* + *Brand Identity*) and flag `requires_technical_review` for CRM/ERP/Custom AI.

### Phase 3 — Frontend Division Refresh (`/` + `/admin`)
1. **Update `frontend/app/page.tsx` (English & Bangla):**
   - Replace *"Website development agency"* with a neutral, configurable label (e.g., *"Creative, Digital & AI Agency"*).
   - Update the 4 starter chips to cover all 4 divisions:
     1. **Brand & Design** (logo, UI/UX, video/motion, creatives)
     2. **Growth & Marketing** (Meta/Google ads, SEO, social media)
     3. **Web, Apps & CRM** (websites, e-commerce, custom software, ERP)
     4. **AI & Automation** (chatbots, AI sales agents, n8n/Make, RAG)
   - Keep the image dropzone relevant to **screenshots, brand references, ad creatives, or UI mockups**.
2. **Update `/admin/leads` & `/admin/leads/[id]`:**
   - Display primary + complementary matched services and division tags.

### Phase 4 — Approved Knowledge Base & Human Handoff (Next After Phase 3)
1. **Knowledge Base (`knowledge_documents` + `/admin/knowledge`):**
   - Store approved answers for Engagement Models (*Project*, *Retainer*, *Discovery*), Delivery Standards, Pass-through Costs, and Case Studies so the AI cites approved company policy instead of guessing.
2. **Human Handoff Queue (`handoff_requests` + `/admin/handoffs`):**
   - Trigger real handoff records when a prospect requests a human, asks for a quote/retainer, or needs CRM/ERP/AI discovery.

---

## 3. Suggested Execution Order

| Step | Scope | Ready to start? |
|---|---|---|
| **Step 1** | **Phase 1 + Phase 2 + Phase 3** (19-service multi-division catalogue + upgraded extraction & multi-service matching + updated prompts & UI) | **Yes — can build immediately** |
| **Step 2** | **You review & approve** the delivered services in `/admin/services` | Right after Step 1 |
| **Step 3** | **Phase 4** (Knowledge Base manager + Human Handoff queue + Live Prompt editor) | Next slice |
