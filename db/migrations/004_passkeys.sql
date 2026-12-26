-- Passkeys, and the one-time challenges used while registering or signing in with one. Safe to run again.
CREATE TABLE IF NOT EXISTS passkeys (
  id           text PRIMARY KEY,                               -- credential id from the device, base64url
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key   bytea NOT NULL,
  counter      bigint NOT NULL DEFAULT 0,
  name         text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS passkeys_user_idx ON passkeys (user_id);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id_hash    bytea PRIMARY KEY,                                -- sha256 of the cookie that asked
  user_id    uuid REFERENCES users(id) ON DELETE CASCADE,      -- set when registering, empty when signing in
  challenge  text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS webauthn_challenges_user_idx ON webauthn_challenges (user_id);
ALTER TABLE passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE webauthn_challenges ENABLE ROW LEVEL SECURITY;     -- no policies: only the server reads it
DROP POLICY IF EXISTS passkeys_own ON passkeys;
CREATE POLICY passkeys_own ON passkeys FOR SELECT USING (user_id = auth.uid());
