-- M4.3: Consent records and privacy requests (export/deletion governance).

CREATE TABLE IF NOT EXISTS consent_records (
    id VARCHAR(64) PRIMARY KEY,
    visitor_session_id VARCHAR(64) REFERENCES visitor_sessions(id) ON DELETE SET NULL,
    conversation_id VARCHAR(64) REFERENCES conversations(id) ON DELETE SET NULL,
    lead_id VARCHAR(64) REFERENCES leads(id) ON DELETE SET NULL,
    purpose VARCHAR(48) NOT NULL CHECK (purpose IN ('chat_ai_processing', 'contact_follow_up')),
    state VARCHAR(16) NOT NULL CHECK (state IN ('granted', 'withdrawn')),
    policy_version VARCHAR(32) NOT NULL,
    source VARCHAR(32) NOT NULL CHECK (source IN ('chat_ui', 'handoff_form', 'api')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consent_records_conversation_id
    ON consent_records(conversation_id);
CREATE INDEX IF NOT EXISTS idx_consent_records_visitor_session_id
    ON consent_records(visitor_session_id);
CREATE INDEX IF NOT EXISTS idx_consent_records_lead_id
    ON consent_records(lead_id);

CREATE TABLE IF NOT EXISTS privacy_requests (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) REFERENCES conversations(id) ON DELETE SET NULL,
    visitor_session_id VARCHAR(64) REFERENCES visitor_sessions(id) ON DELETE SET NULL,
    request_type VARCHAR(24) NOT NULL CHECK (request_type IN ('export', 'delete')),
    status VARCHAR(24) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'rejected')),
    contact_email VARCHAR(255),
    notes TEXT,
    handled_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_privacy_requests_status
    ON privacy_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_conversation_id
    ON privacy_requests(conversation_id);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_visitor_session_id
    ON privacy_requests(visitor_session_id);

-- Reversible rollback reference (run manually only if rolling back M4.3):
-- DROP INDEX IF EXISTS idx_privacy_requests_visitor_session_id;
-- DROP INDEX IF EXISTS idx_privacy_requests_conversation_id;
-- DROP INDEX IF EXISTS idx_privacy_requests_status;
-- DROP TABLE IF EXISTS privacy_requests;
-- DROP INDEX IF EXISTS idx_consent_records_lead_id;
-- DROP INDEX IF EXISTS idx_consent_records_visitor_session_id;
-- DROP INDEX IF EXISTS idx_consent_records_conversation_id;
-- DROP TABLE IF EXISTS consent_records;
