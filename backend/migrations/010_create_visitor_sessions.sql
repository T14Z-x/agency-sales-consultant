-- M4.1: Visitor session authentication for public conversation endpoints.
-- Preserves existing conversations (visitor_session_id remains NULL and fails closed for public access).

CREATE TABLE IF NOT EXISTS visitor_sessions (
    id VARCHAR(64) PRIMARY KEY,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    rotated_from_id VARCHAR(64) REFERENCES visitor_sessions(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_visitor_sessions_expires_at
    ON visitor_sessions(expires_at);

ALTER TABLE conversations
    ADD COLUMN IF NOT EXISTS visitor_session_id VARCHAR(64)
    REFERENCES visitor_sessions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_visitor_session_id
    ON conversations(visitor_session_id);

-- Reversible rollback reference (run manually only if rolling back M4.1):
-- DROP INDEX IF EXISTS idx_conversations_visitor_session_id;
-- ALTER TABLE conversations DROP COLUMN IF EXISTS visitor_session_id;
-- DROP INDEX IF EXISTS idx_visitor_sessions_expires_at;
-- DROP TABLE IF EXISTS visitor_sessions;
