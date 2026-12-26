-- "Signed-in devices" [27]: a name to show for each session and an id to remove it by. Safe to run again.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS client text NOT NULL DEFAULT 'web' CHECK (client IN ('web', 'phone'));
CREATE UNIQUE INDEX IF NOT EXISTS sessions_id_idx ON sessions (id);
