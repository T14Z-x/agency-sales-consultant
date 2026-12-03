-- ISS-06 Phase 3.1: Enforce at most one published prompt version per style_key.
-- First archive any accidental duplicate published rows safely without deleting history.

WITH ranked_published AS (
    SELECT
        pv.id,
        ROW_NUMBER() OVER (
            PARTITION BY pv.style_key
            ORDER BY
                CASE
                    WHEN EXISTS (
                        SELECT 1
                        FROM app_settings s
                        WHERE s.key = 'active_prompt_version_id'
                          AND s.value = pv.id
                    ) THEN 0
                    ELSE 1
                END,
                pv.published_at DESC NULLS LAST,
                pv.version DESC,
                pv.created_at DESC
        ) AS rn
    FROM prompt_versions pv
    WHERE pv.status = 'published'
)
UPDATE prompt_versions
SET status = 'archived'
WHERE id IN (SELECT id FROM ranked_published WHERE rn > 1);

CREATE UNIQUE INDEX IF NOT EXISTS uq_prompt_versions_one_published_per_style
    ON prompt_versions(style_key)
    WHERE status = 'published';

-- Reversible rollback reference:
-- DROP INDEX IF EXISTS uq_prompt_versions_one_published_per_style;
