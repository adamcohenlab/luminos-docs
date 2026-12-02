-- Signed-in people without exchange access, and the administrator's decision.
-- A granted row admits that CILogon identity (issuer and subject) whatever its
-- email; email, institution and provider are shown to help the decision.
CREATE TABLE IF NOT EXISTS exchange_access (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  idp TEXT,
  idp_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('requested', 'member', 'rejected')),
  requested_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  UNIQUE (issuer, subject)
);
CREATE INDEX IF NOT EXISTS exchange_access_status ON exchange_access(status, last_seen);
