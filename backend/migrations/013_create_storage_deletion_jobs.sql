-- M4.3 remediation: Durable storage deletion retry queue.

CREATE TABLE IF NOT EXISTS storage_deletion_jobs (
    id VARCHAR(64) PRIMARY KEY,
    storage_key VARCHAR(255) NOT NULL,
    status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_storage_deletion_jobs_status_created
    ON storage_deletion_jobs(status, created_at);

-- Reversible rollback reference (run manually only if rolling back):
-- DROP INDEX IF EXISTS idx_storage_deletion_jobs_status_created;
-- DROP TABLE IF EXISTS storage_deletion_jobs;
