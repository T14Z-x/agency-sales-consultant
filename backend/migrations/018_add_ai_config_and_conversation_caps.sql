-- Phase 4.1: Encrypted runtime AI provider credentials storage.
-- Per-conversation spending caps and indexes are deferred to Phase 4.2.

CREATE TABLE IF NOT EXISTS ai_provider_credentials (
    provider VARCHAR(32) PRIMARY KEY,
    encrypted_api_key TEXT NOT NULL,
    key_version VARCHAR(32) NOT NULL DEFAULT 'v1',
    last_tested_at TIMESTAMPTZ,
    last_test_status VARCHAR(24)
        CHECK (last_test_status IS NULL OR last_test_status IN ('passed', 'failed')),
    updated_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Reversible rollback reference (run manually only if rolling back Phase 4.1):
-- DROP TABLE IF EXISTS ai_provider_credentials;
