ALTER TABLE messages ADD COLUMN IF NOT EXISTS sequence_no INTEGER;

WITH numbered_messages AS (
    SELECT
        id,
        ROW_NUMBER() OVER (
            PARTITION BY conversation_id
            ORDER BY created_at, id
        ) AS sequence_no
    FROM messages
)
UPDATE messages
SET sequence_no = numbered_messages.sequence_no
FROM numbered_messages
WHERE messages.id = numbered_messages.id
  AND messages.sequence_no IS NULL;

ALTER TABLE messages ALTER COLUMN sequence_no SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_conversation_sequence
    ON messages (conversation_id, sequence_no);
