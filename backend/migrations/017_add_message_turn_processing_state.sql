-- Track per-message AI turn processing state, bounded lease expiration,
-- unpredictable fencing token, and explicit user->assistant reply linkage
-- to prevent duplicate LLM calls on concurrent retries and sequence collisions.

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS reply_to_message_id VARCHAR(64)
        REFERENCES messages(id) ON DELETE SET NULL;

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS processing_status VARCHAR(16) NOT NULL DEFAULT 'completed';

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS processing_lease_expires_at TIMESTAMPTZ NULL;

ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS processing_lease_token VARCHAR(64) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_reply_to_message_id
    ON messages (reply_to_message_id)
    WHERE reply_to_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_messages_processing_status_lease
    ON messages (processing_status, processing_lease_expires_at)
    WHERE processing_status = 'in_progress';

-- Reversible rollback reference (run manually only if rolling back):
-- DROP INDEX IF EXISTS ix_messages_processing_status_lease;
-- DROP INDEX IF EXISTS uq_messages_reply_to_message_id;
-- ALTER TABLE messages DROP COLUMN IF EXISTS processing_lease_token;
-- ALTER TABLE messages DROP COLUMN IF EXISTS processing_lease_expires_at;
-- ALTER TABLE messages DROP COLUMN IF EXISTS processing_status;
-- ALTER TABLE messages DROP COLUMN IF EXISTS reply_to_message_id;
