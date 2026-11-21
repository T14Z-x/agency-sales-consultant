# 21 — What Was Added Today (English & বাংলা)

**Date:** 2026-11-21<br>
**Summary:** Today's updates turned the project from a website-only chat into a **multi-division AI Sales Consultant & Lead Intelligence system** covering all 4 agency divisions (*Brand & Creative*, *Digital Growth*, *Tech & Products*, and *AI & Automation*).

---

## Part 1 — English Explanation

### 1. Multi-Division Service Catalogue (`/admin/services`)
- **What was added:**
  - Database table `service_catalog` (migrations `006` and `008`) + backend API (`/api/admin/services*`) + Admin UI at `/admin/services`.
  - Seeded services across **4 divisions**:
    1. **Brand & Creative:** Brand Strategy & Identity, UI/UX & Website Design, Graphic Design & Creative Production, Video/Motion & AI-Assisted Creative.
    2. **Digital Growth:** Digital Marketing Strategy, Performance Marketing & Paid Ads, Social Media Management, SEO, E-commerce Growth Marketing.
    3. **Tech & Products:** Business Website, E-commerce Website, Landing Page, Custom Website, Portfolio, Booking Website, Website Redesign, Website Maintenance & SEO, Custom Web Application, CRM & ERP Systems.
    4. **AI & Automation:** AI Customer Support Chatbots, AI Sales Agents & Lead Qualification, Business Process & Workflow Automation (n8n/Make), AI Integrations & Consulting, RAG & Knowledge-Base Solutions.
- **What it does:**
  - Every service starts in **`draft`** status.
  - The AI is **only allowed to recommend services marked `approved`** by an admin in `/admin/services`.
  - Each service tracks **capabilities**, **exclusions**, **deliverables**, **engagement models** (`project`, `retainer`, `discovery`), and whether **discovery scoping is required**.

### 2. Automatic Customer Profile Extraction (`backend/app/sales_intelligence.py` + `llm_adapter.py`)
- **What was added:**
  - Database tables `leads`, `profile_facts`, and `lead_notes` (migration `007`).
  - `extract_profile_facts()` in `llm_adapter.py` and `upsert_lead_and_merge_facts()` in `sales_intelligence.py`.
- **What it does:**
  - After each visitor message (or uploaded image), the backend automatically extracts structured facts—such as `business_type`, `industry`, `service_interest_area`, `website_goal`, `required_features`, `current_channels_or_tools`, `design_preferences`, `current_challenges`, `engagement_model_preference`, `timeline`, `budget_signal`, and contact details (`contact_name`, `contact_email`, `contact_phone`, `company_name`).
  - Every extracted fact saves an **evidence quote** and links to the **exact message ID** (`evidence_message_id`) that proved it.
  - Uploaded image visual summaries are also saved automatically as `design_preferences`.
  - **Operator protection:** If your team confirms or edits a fact, the AI will **never overwrite** it on future messages.

### 3. Lead Qualification & Multi-Service Matching (`sales_intelligence.py`)
- **What it does:**
  - **Separate qualification scores:** Computes `fit_level`, `intent_level`, and `readiness_level` (`unknown` / `low` / `medium` / `high`) deterministically from known facts—and promotes `discovery` → `qualified` when readiness is `high`.
  - **Multi-service recommendation:** Matches the prospect's needs against **approved** services across all 4 divisions, picking **1 primary + up to 2 complementary services** (for example, *Brand Strategy* + *Performance Marketing* + *AI Support Chatbot*), and flags `requires_technical_review` if any matched service requires discovery scoping.
  - **Smart AI context:** Feeds known facts, missing info, and approved services into the AI prompt so the assistant **does not repeat already-answered questions** and only recommends approved services.

### 4. Leads & Profiles Admin Pages (`/admin/leads` & `/admin/leads/[id]`)
- **What it does:**
  - `/admin/leads`: Searchable pipeline table showing each lead's business/contact, stage, Fit/Intent/Readiness badges, matched services, and fact count.
  - `/admin/leads/[id]`: Full lead brief where operators/admins can edit contact info & stage, **Confirm / Edit / Reject** AI-extracted facts with their evidence quotes, jump straight to the chat transcript, and add internal team notes.

### 5. Updated Prompts & Multi-Division Chat Landing (`prompts/` & `frontend/app/page.tsx`)
- **What it does:**
  - Updated `prompts/human.md` and `prompts/classic.md` to cover all 4 divisions without hardcoding an unconfirmed agency brand name, and enforced commercial rules (no guaranteed SEO/ROAS/revenue; ad spend, domains/hosting, and third-party API fees are separate; CRM/ERP and complex AI need discovery).
  - Updated the visitor chat landing page (`/`) in both **English and Bangla** with 4 division starter chips: **Brand & Design**, **Growth & Marketing**, **Web, Apps & CRM**, and **AI & Automation**.

### 6. What Should Be Implemented Today
The multi-division foundation is in progress, but it is not ready for a public or commercial launch. Today should focus on proving that the foundation is correct before adding more features.

| Priority | Requirement / document | Task to implement today | Why it is needed |
|---|---|---|---|
| 1 | `Milestone 2`, `FR-002`-`FR-013`, `NFR-010` | Verify the uncommitted multi-division changes, run migrations, backend tests, frontend lint and production build, then fix any failure | A passing, reproducible baseline is required before the next feature is added. This avoids carrying bugs through the catalogue and handoff work. |
| 2 | `Q-004`, `docs/15-business-knowledge-inventory.md` | Review and approve the 19 draft services in `/admin/services`, and confirm the agency profile, service exclusions, engagement models and escalation contact | Approved services are the only services the assistant may recommend. Unapproved or incomplete entries must remain in draft. |
| 3 | `Milestone 2` acceptance criteria | Add profile, recommendation and full workflow test scenarios covering one approved primary service, one primary plus complementary services, missing facts, and a CRM/ERP or complex-AI technical-review case | This validates that recommendations are evidence-based and do not force a match when requirements are uncertain. |
| 4 | `Milestone 3`, `FR-014`, `FR-017`-`FR-018` | Add approved-source knowledge storage and a real human-handoff queue: trigger handoff for human requests, quote/retainer requests and complex CRM/ERP/AI discovery | The assistant must ground customer-facing claims and must create an actual operator task instead of promising a follow-up that may never occur. |
| 5 | `Milestone 3`, `ADR-003` | Establish the human approval path for commercial drafts; record approver, approval time and approved content/version | Prices, discounts, scopes and commitments must remain human-approved and auditable. |
| 6 | `Milestone 6`, Bangla/Banglish evaluation | Add and manually review Bangla and Banglish conversation scenarios for naturalness, fact extraction and commercial-policy compliance | Fluent-speaker review is required because passing automated tests does not prove response quality. |

**Suggested implementation order for today:** baseline verification → service and agency approvals → workflow tests → knowledge and handoff implementation → human review of representative Bangla/English conversations.

---

## Part 2 — বাংলা ব্যাখ্যা (Bangla Explanation)

আজকের আপডেটে আপনার প্রজেক্টটি শুধু ওয়েবসাইট বিক্রির চ্যাটবট থেকে পুরো এজেন্সির **৪টি ডিভিশনের জন্য পূর্ণাঙ্গ AI সেলস কনসালট্যান্ট ও লিড ম্যানেজমেন্ট সিস্টেমে** রূপান্তরিত হয়েছে।

### ১. মাল্টি-ডিভিশন সার্ভিস ক্যাটালগ (`/admin/services`)
- **নতুন কী যোগ হয়েছে:**
  - ডাটাবেসে `service_catalog` টেবিল (মাইগ্রেশন `006` ও `008`), ব্যাকএন্ড API (`/api/admin/services*`) এবং `/admin/services` অ্যাডমিন পেজ।
  - এজেন্সির **৪টি ডিভিশনের** সব সার্ভিস যোগ করা হয়েছে:
    1. **Brand & Creative:** ব্র্যান্ড স্ট্র্যাটেজি ও আইডেন্টিটি, UI/UX ও ওয়েবসাইট ডিজাইন, গ্রাফিক ডিজাইন, ভিডিও/মোশন ও AI ক্রিয়েটিভ।
    2. **Digital Growth:** ডিজিটাল মার্কেটিং স্ট্র্যাটেজি, Meta/Google পেইড অ্যাডস, সোশ্যাল মিডিয়া ম্যানেজমেন্ট, SEO, ই-কমার্স গ্রোথ মার্কেটিং।
    3. **Tech & Products:** বিজনেস ওয়েবসাইট, ই-কমার্স, ল্যান্ডিং পেজ, কাস্টম ওয়েবসাইট, পোর্টফোলিও, বুকিং ওয়েবসাইট, রিডিজাইন, মেইনটেন্যান্স, কাস্টম ওয়েব অ্যাপ এবং CRM ও ERP সিস্টেম।
    4. **AI & Automation:** AI সাপোর্ট চ্যাটবট, AI সেলস এজেন্ট, ওয়ার্কফ্লো অটোমেশন (n8n/Make), AI ইন্টিগ্রেশন ও কনসাল্টিং এবং RAG নলেজ-বেস সলিউশন।
- **এটি কী করে:**
  - শুরুতে সব সার্ভিস **`draft`** অবস্থায় থাকে।
  - আপনি `/admin/services` থেকে যেসব সার্ভিস **`Approve`** করবেন, AI **শুধুমাত্র সেগুলোই** ক্লায়েন্টকে সাজেস্ট করতে পারবে—কোনো বানানো বা অনুমোদনহীন সার্ভিস বলতে পারবে না।

### ২. অটোমেটিক কাস্টমার প্রোফাইল এক্সট্র্যাকশন (`sales_intelligence.py` + `llm_adapter.py`)
- **নতুন কী যোগ হয়েছে:**
  - ডাটাবেসে `leads`, `profile_facts` এবং `lead_notes` টেবিল (মাইগ্রেশন `007`)।
  - প্রতিটি মেসেজ বা ছবির পর স্বয়ংক্রিয়ভাবে তথ্য বের করার লজিক।
- **এটি কী করে:**
  - ক্লায়েন্ট চ্যাটে যা বলে (যেমন: ব্যবসার ধরন, লক্ষ্য, কী ফিচার চায়, বাজেট বা টাইমলাইন, কোন ডিজাইন পছন্দ, বা ফোন/ইমেইল)—সিস্টেম নিজে থেকেই সেগুলো আলাদা আলাদা ফিল্ডে গুছিয়ে সেভ করে।
  - প্রতিটি তথ্যের সাথে **প্রমাণ (evidence quote ও message ID)** সেভ থাকে। ক্লায়েন্ট কোনো ছবি দিলে ছবির সারসংক্ষেপও `design_preferences` হিসেবে সেভ হয়।
  - **নিরাপত্তা:** আপনার টিম কোনো তথ্য **Confirm** বা **Edit** করলে AI ভবিষ্যতে আর সেটি পরিবর্তন করতে পারবে না।

### ৩. লিড কোয়ালিফিকেশন ও একাধিক সার্ভিস ম্যাচিং
- **এটি কী করে:**
  - ক্লায়েন্টের তথ্য অনুযায়ী সিস্টেম আলাদাভাবে **Fit**, **Intent**, এবং **Readiness** (`low` / `medium` / `high`) নির্ধারণ করে এবং যথেষ্ট তথ্য পাওয়া গেলে লিডকে `qualified` স্টেজে নিয়ে যায়।
  - ক্লায়েন্টের প্রয়োজন অনুযায়ী অনুমোদিত সার্ভিসগুলো থেকে **১টি মূল সার্ভিস + সর্বোচ্চ ২টি সহায়ক সার্ভিস** ম্যাচ করে (যেমন: *Brand Identity* + *Meta Ads* + *AI Chatbot*)। কোনো সার্ভিসে টেকনিক্যাল স্কোপিং দরকার হলে (যেমন CRM/ERP বা কাস্টম AI) সেটি **`Discovery required`** হিসেবে চিহ্নিত করে।
  - আগে থেকে জানা তথ্যগুলো AI-কে জানিয়ে দেওয়া হয়, যাতে AI **একই প্রশ্ন বারবার না করে**।

### ৪. লিড ও প্রোফাইল অ্যাডমিন ড্যাশবোর্ড (`/admin/leads`)
- **এটি কী করে:**
  - `/admin/leads` পেজে সব লিডের তালিকা, তাদের স্টেজ, Fit/Intent/Readiness এবং ম্যাচ হওয়া সার্ভিস এক নজরে দেখা যায়।
  - লিডের ভেতরে ঢুকে (`/admin/leads/[id]`) কন্টাক্ট তথ্য ও স্টেজ আপডেট করা, AI-এর বের করা তথ্য **Confirm / Edit / Reject** করা, মূল চ্যাট দেখা এবং টিমের জন্য ইন্টারনাল নোট লেখা যায়।

### ৫. আপডেটেড প্রম্পট ও ৪-ডিভিশন চ্যাট পেজ (`prompts/` ও `frontend/app/page.tsx`)
- **এটি কী করে:**
  - `prompts/human.md` এবং `prompts/classic.md` আপডেট করা হয়েছে যাতে অ্যাসিস্ট্যান্ট কোনো অনির্ধারিত ব্র্যান্ড নাম না বলে পুরো এজেন্সির ৪টি ডিভিশন নিয়েই কথা বলতে পারে—এবং SEO/ROAS-এর মিথ্যা গ্যারান্টি না দেয়, অ্যাড খরচ/হোস্টিং/API খরচ আলাদা বলে, ও CRM/ERP-এর জন্য ডিসকভারি ফেজের কথা জানায়।
  - চ্যাটের হোম পেজে (`/`) বাংলা ও ইংরেজিতে ৪টি স্টুডিওর স্টার্টার বাটন যোগ করা হয়েছে: **ব্র্যান্ড ও ডিজাইন**, **গ্রোথ ও মার্কেটিং**, **ওয়েব, অ্যাপ ও CRM**, এবং **এআই ও অটোমেশন**।

### ৬. আজ কী ইমপ্লিমেন্ট করতে হবে
মাল্টি-ডিভিশন ফাউন্ডেশন থাকলেও প্রজেক্টটি এখনও পাবলিক বা কমার্শিয়াল লঞ্চের জন্য প্রস্তুত নয়। তাই আজ আগে বর্তমান কাজগুলো সঠিকভাবে যাচাই করে তার ওপর ভিত্তি করে পরের ফিচার যোগ করা উচিত।

| অগ্রাধিকার | প্রয়োজন / ডকুমেন্ট | আজকের ইমপ্লিমেন্টেশন কাজ | কেন এটি দরকার |
|---|---|---|---|
| ১ | `Milestone 2`, `FR-002`-`FR-013`, `NFR-010` | এখনও কমিট না করা মাল্টি-ডিভিশন পরিবর্তন যাচাই করা, মাইগ্রেশন প্রয়োগ করা, ব্যাকএন্ড টেস্ট, frontend lint এবং production build চালানো, তারপর সব ভাঙা বা failed অংশ ঠিক করা | পরের ফিচারে যাওয়ার আগে একটি পরিষ্কার এবং পুনরায় চালানোযোগ্য বেসলাইন দরকার। এতে নতুন ফিচার তৈরি করতে গিয়ে পুরোনো বাগ বহন হবে না। |
| ২ | `Q-004`, `docs/15-business-knowledge-inventory.md` | `/admin/services`-এ থাকা 19টি draft সার্ভিস রিভিউ ও Approve করা; এজেন্সির প্রোফাইল, সার্ভিসের scope/exclusion, engagement model এবং escalation contact নিশ্চিত করা | অ্যাসিস্ট্যান্ট কেবল admin-এর অনুমোদিত সার্ভিসই সাজেস্ট করতে পারবে। যাচাইবিহীন বা অসম্পূর্ণ সার্ভিস draft অবস্থায় থাকবে। |
| ৩ | `Milestone 2` acceptance criteria | এক approved primary service, এক primary ও complementary services, কম তথ্য থাকা, এবং CRM/ERP বা জটিল AI technical-review-এর জন্য profile/recommendation/workflow টেস্ট যোগ করা | নিশ্চিত করা হবে যে রিকোমেন্ডেশন কেবল known facts-এর ওপর ভিত্তি করে হবে এবং অনিশ্চিত হলে জোর করে কোনো ম্যাচ দেওয়া হবে না। |
| ৪ | `Milestone 3`, `FR-014`, `FR-017`-`FR-018` | Approved-source knowledge storage এবং আসল human-handoff queue তৈরি করা; human request, quote/retainer request বা CRM/ERP/AI discovery হলে handoff record তৈরি হবে | অ্যাসিস্ট্যান্ট অনুমোদিত তথ্য থেকেই উত্তর দিতে পারবে এবং ফলো-আপের ভুয়া প্রতিশ্রুতি না দিয়ে operator-এর জন্য একটি বাস্তব টাস্ক তৈরি করবে। |
| ৫ | `Milestone 3`, `ADR-003` | কমার্শিয়াল ড্রাফটের জন্য human approval flow তৈরি করা; approver, approval timestamp এবং approved content/version সেভ করা | দাম, ডিসকাউন্ট, scope বা কোনো commitment শুধু human approve করতে পারবে এবং সব সিদ্ধান্ত audit trail-এ থাকবে। |
| ৬ | `Milestone 6`, Bangla/Banglish evaluation | বাংলা ও বাংলিশে কথোপকথনের test scenario যোগ করা এবং naturalness, fact extraction ও commercial-policy compliance manually review করা | Automated test পাস করলেও বাংলার response quality যাচাই হয় না; fluent-speaker review বাধ্যতামূলক। |

**আজকের implementation order:** baseline verification → service ও agency approval → workflow test → knowledge ও handoff implementation → representative বাংলা/ইংরেজি conversation-এর human review।

---

## Verified Today (আজকের ভেরিফিকেশন)
- `python backend/run_migrations.py` → **`Applied 8 migration(s).`**
- `cd backend && pytest -q` → **38 passed, 0 failed**
- `npm --prefix frontend run lint && npm --prefix frontend run build` → **passed** (`0` errors, all 10 routes built)
