-- The audit log is now written: read by person for "Download my data", trimmed by age. Safe to run again.
CREATE INDEX IF NOT EXISTS audit_log_user_idx ON audit_log (user_id, at);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at);
