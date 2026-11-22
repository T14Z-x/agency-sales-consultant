-- ISS-07 Phase 1: Support forced password change after admin-triggered temporary password reset.

ALTER TABLE admin_users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

-- Reversible rollback reference (run manually only if rolling back ISS-07):
-- ALTER TABLE admin_users DROP COLUMN IF EXISTS must_change_password;
