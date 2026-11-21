CREATE TABLE IF NOT EXISTS knowledge_documents (
    id VARCHAR(64) PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    title VARCHAR(255) NOT NULL,
    category VARCHAR(64) NOT NULL
        CHECK (category IN ('faq', 'engagement_model', 'policy', 'process', 'portfolio', 'agency_profile')),
    audience VARCHAR(32) NOT NULL DEFAULT 'customer_facing'
        CHECK (audience IN ('customer_facing', 'internal_only')),
    content TEXT NOT NULL,
    approval_status VARCHAR(24) NOT NULL DEFAULT 'draft'
        CHECK (approval_status IN ('draft', 'approved', 'archived')),
    approved_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS handoff_requests (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    lead_id VARCHAR(64) REFERENCES leads(id) ON DELETE SET NULL,
    reason VARCHAR(64) NOT NULL
        CHECK (reason IN ('human_requested', 'quote_requested', 'discovery_required', 'other')),
    status VARCHAR(24) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'resolved')),
    contact_name VARCHAR(255),
    contact_email VARCHAR(255),
    contact_phone VARCHAR(64),
    notes TEXT,
    assigned_to VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    resolution_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_handoff_requests_status ON handoff_requests(status);
CREATE INDEX IF NOT EXISTS idx_handoff_requests_conversation_id ON handoff_requests(conversation_id);

INSERT INTO knowledge_documents (
    id,
    slug,
    title,
    category,
    audience,
    content,
    approval_status
)
VALUES
(
    'kb_engagement_models',
    'engagement-models',
    'Engagement Models (Project, Retainer, Discovery)',
    'engagement_model',
    'customer_facing',
    'We work in three engagement models: (1) Project-based engagement with defined scope, deliverables, milestones, and acceptance criteria—ideal for branding, websites, e-commerce, and specific automations; (2) Monthly retainer with defined monthly capacity and reporting—ideal for social media, paid ads, SEO, and ongoing maintenance; (3) Discovery and consulting—a focused scoping phase for complex software, CRM, ERP, and AI projects before preparing a fixed proposal.',
    'draft'
),
(
    'kb_passthrough_costs',
    'third-party-passthrough-costs',
    'Third-Party & Pass-Through Costs',
    'policy',
    'customer_facing',
    'Unless explicitly stated in a written proposal, third-party and pass-through costs are separate from agency service fees. These include paid advertising media spend (Meta/Google), domain registration and hosting, paid themes/plugins/fonts/stock assets, AI model API usage and token consumption, third-party SaaS subscriptions, and payment gateway transaction charges.',
    'draft'
),
(
    'kb_outcomes_policy',
    'outcomes-and-guarantees-policy',
    'Outcomes & Guarantees Policy',
    'policy',
    'customer_facing',
    'We define clear deliverables, measurable objectives, and testing/acceptance criteria for every engagement, but we never guarantee specific revenue, sales volume, search engine rankings, or paid advertising ROAS where outcomes depend on market or external platform factors.',
    'draft'
),
(
    'kb_onboarding_collaboration',
    'client-onboarding-and-inputs',
    'Client Onboarding & Required Inputs',
    'process',
    'customer_facing',
    'Every project starts with understanding business goals, audience, and current challenges. During onboarding, clients typically share brand/product details, relevant system or platform access, approved copy/media assets, and a designated decision-maker for feedback and approvals.',
    'draft'
)
ON CONFLICT (slug) DO NOTHING;
