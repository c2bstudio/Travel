// Removes what is no longer needed, as the privacy notice says.
import { pool } from "./db";

export async function purge() {
  const sessions = await pool.query("DELETE FROM sessions WHERE expires_at < now()");
  await pool.query("DELETE FROM webauthn_challenges WHERE expires_at < now()");
  const links = await pool.query("DELETE FROM email_tokens WHERE expires_at < now()");
  // sign-ups never confirmed: the address may not even belong to whoever typed it
  const accounts = await pool.query("DELETE FROM users WHERE verified_at IS NULL AND created_at < now() - interval '7 days'");
  return { sessions: sessions.rowCount ?? 0, links: links.rowCount ?? 0, accounts: accounts.rowCount ?? 0 };
}
