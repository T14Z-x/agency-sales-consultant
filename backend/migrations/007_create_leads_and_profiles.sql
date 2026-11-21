CREATE TABLE IF NOT EXISTS leads (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
    contact_name VARCHAR(255),
    contact_email VARCHAR(255),
    contact_phone VARCHAR(64),
    company_name VARCHAR(255),
    stage VARCHAR(32) NOT NULL DEFAULT 'discovery'
        CHECK (stage IN ('new', 'discovery', 'qualified', 'handoff', 'won', 'lost')),
    fit_level VARCHAR(16) NOT NULL DEFAULT 'unknown'
        CHECK (fit_level IN ('unknown', 'low', 'medium', 'high')),
    intent_level VARCHAR(16) NOT NULL DEFAULT 'unknown'
        CHECK (intent_level IN ('unknown', 'low', 'medium', 'high')),
    readiness_level VARCHAR(16) NOT NULL DEFAULT 'unknown'
        CHECK (readiness_level IN ('unknown', 'low', 'medium', 'high')),
    recommended_service_slug VARCHAR(64),
    recommendation_confidence VARCHAR(16) NOT NULL DEFAULT 'unknown'
        CHECK (recommendation_confidence IN ('unknown', 'low', 'medium', 'high')),
    recommendation_reason TEXT,
    missing_info_json JSON NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS profile_facts (
    id VARCHAR(64) PRIMARY KEY,
    lead_id VARCHAR(64) NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    field_name VARCHAR(64) NOT NULL,
    value_text TEXT NOT NULL,
    evidence_message_id VARCHAR(64) REFERENCES messages(id) ON DELETE SET NULL,
    evidence_quote TEXT,
    source VARCHAR(24) NOT NULL DEFAULT 'conversation'
        CHECK (source IN ('conversation', 'operator', 'system')),
    confidence REAL NOT NULL DEFAULT 0.7,
    confirmation_status VARCHAR(24) NOT NULL DEFAULT 'unconfirmed'
        CHECK (confirmation_status IN ('unconfirmed', 'confirmed', 'corrected', 'rejected')),
    updated_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (lead_id, field_name)
);

CREATE INDEX IF NOT EXISTS idx_profile_facts_lead_id ON profile_facts(lead_id);

CREATE TABLE IF NOT EXISTS lead_notes (
    id VARCHAR(64) PRIMARY KEY,
    lead_id VARCHAR(64) NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    author_user_id VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_notes_lead_id ON lead_notes(lead_id);
