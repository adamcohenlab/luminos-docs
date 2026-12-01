PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS web_sessions (
  token_hash TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  display_name TEXT NOT NULL,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_transactions (
  token_hash TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  nonce TEXT NOT NULL,
  verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rig_sessions (
  id TEXT PRIMARY KEY,
  rig_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  rig_name TEXT NOT NULL,
  owner_issuer TEXT,
  owner_subject TEXT,
  status TEXT NOT NULL CHECK (status IN ('pairing', 'active', 'closed')),
  pairing_hash TEXT UNIQUE,
  pairing_expires INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  closed_at INTEGER,
  UNIQUE(rig_id, run_id)
);
CREATE INDEX IF NOT EXISTS rig_sessions_owner ON rig_sessions(owner_issuer, owner_subject, status);

CREATE TABLE IF NOT EXISTS proposals (
  public_id TEXT PRIMARY KEY,
  rig_id TEXT NOT NULL,
  session_id TEXT NOT NULL REFERENCES rig_sessions(id),
  proposal_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  digest TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'cancelled', 'invalidated')),
  decided_at INTEGER,
  decision_id TEXT UNIQUE,
  delivered_at INTEGER,
  delivery_status TEXT,
  execution_status TEXT,
  execution_outcome TEXT,
  execution_at INTEGER,
  UNIQUE(rig_id, proposal_id)
);
CREATE INDEX IF NOT EXISTS proposals_session ON proposals(session_id, status, created_at);
CREATE INDEX IF NOT EXISTS proposals_delivery ON proposals(rig_id, delivery_status, status);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  rig_id TEXT,
  session_id TEXT,
  public_id TEXT,
  actor_issuer TEXT,
  actor_subject TEXT,
  detail TEXT NOT NULL
);
