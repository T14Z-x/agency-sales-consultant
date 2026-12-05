-- Phase 4.2: Partial composite index for per-conversation AI spending lookups.

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_conversation_status
    ON ai_usage_logs(conversation_id, status)
    WHERE conversation_id IS NOT NULL;

-- Reversible rollback reference (run manually only if rolling back Phase 4.2):
-- DROP INDEX IF EXISTS idx_ai_usage_logs_conversation_status;
