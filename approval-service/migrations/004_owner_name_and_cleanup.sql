ALTER TABLE web_sessions ADD COLUMN email TEXT;
ALTER TABLE rig_sessions ADD COLUMN owner_name TEXT;
ALTER TABLE rig_sessions ADD COLUMN owner_email TEXT;
CREATE INDEX IF NOT EXISTS auth_transactions_expiry ON auth_transactions(expires_at);
CREATE INDEX IF NOT EXISTS web_sessions_expiry ON web_sessions(expires_at);
