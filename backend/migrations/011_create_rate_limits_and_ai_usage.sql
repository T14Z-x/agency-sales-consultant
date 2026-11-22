-- M4.2: Rate limiting counters, rate-limit events, app_settings, and AI usage/spending logs.

CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed singleton budget guard row and default emergency pause state idempotently.
INSERT INTO app_settings (key, value)
VALUES ('ai_budget_guard', 'active')
ON CONFLICT (key) DO NOTHING;

INSERT INTO app_settings (key, value)
VALUES ('ai_spending_paused', 'false')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS rate_limit_counters (
    bucket_key VARCHAR(255) PRIMARY KEY,
    hit_count INTEGER NOT NULL DEFAULT 0,
    window_expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_counters_expires_at
    ON rate_limit_counters(window_expires_at);

CREATE TABLE IF NOT EXISTS rate_limit_events (
    id VARCHAR(64) PRIMARY KEY,
    endpoint VARCHAR(128) NOT NULL,
    scope_type VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_events_created_at
    ON rate_limit_events(created_at DESC);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id VARCHAR(64) PRIMARY KEY,
    conversation_id VARCHAR(64) REFERENCES conversations(id) ON DELETE SET NULL,
    visitor_session_id VARCHAR(64) REFERENCES visitor_sessions(id) ON DELETE SET NULL,
    operation VARCHAR(32) NOT NULL,
    provider VARCHAR(32) NOT NULL,
    model VARCHAR(64) NOT NULL,
    status VARCHAR(24) NOT NULL CHECK (status IN ('pending', 'completed', 'failed', 'released')),
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    reserved_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
    estimated_cost_usd NUMERIC(12, 6),
    latency_ms INTEGER,
    lease_expires_at TIMESTAMPTZ NOT NULL,
    error_code VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created_at
    ON ai_usage_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_status_lease
    ON ai_usage_logs(status, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_session_created
    ON ai_usage_logs(visitor_session_id, created_at DESC);

-- Reversible rollback reference (run manually only if rolling back M4.2):
-- DROP INDEX IF EXISTS idx_ai_usage_logs_session_created;
-- DROP INDEX IF EXISTS idx_ai_usage_logs_status_lease;
-- DROP INDEX IF EXISTS idx_ai_usage_logs_created_at;
-- DROP TABLE IF EXISTS ai_usage_logs;
-- DROP INDEX IF EXISTS idx_rate_limit_events_created_at;
-- DROP TABLE IF EXISTS rate_limit_events;
-- DROP INDEX IF EXISTS idx_rate_limit_counters_expires_at;
-- DROP TABLE IF EXISTS rate_limit_counters;
-- DELETE FROM app_settings WHERE key IN ('ai_budget_guard', 'ai_spending_paused');
