-- Re-pairing: after an approval session closes, the rig may pair the same
-- local session (experiment) again with a new session id. A local session may
-- have only one open (pairing or active) approval session at a time, and a
-- proposal id is unique within an approval session, so a request still waiting
-- at the rig can be published again after re-pairing.
-- SQLite cannot drop a table constraint, so both tables are rebuilt. The store
-- runs migrations with foreign keys off and checks them before each commit.
--
-- Also records why the rig withdrew a proposal (withdraw_reason, rig_status,
-- withdrawn_at) and why it refused a delivered decision (ack_reason).

CREATE TABLE rig_sessions_new (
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
  scope TEXT NOT NULL DEFAULT 'conversation' CHECK (scope IN ('conversation', 'experiment')),
  owner_name TEXT,
  owner_email TEXT
);
INSERT INTO rig_sessions_new(id,rig_id,run_id,rig_name,owner_issuer,owner_subject,status,pairing_hash,pairing_expires,created_at,closed_at,scope,owner_name,owner_email)
  SELECT id,rig_id,run_id,rig_name,owner_issuer,owner_subject,status,pairing_hash,pairing_expires,created_at,closed_at,scope,owner_name,owner_email FROM rig_sessions;
DROP TABLE rig_sessions;
ALTER TABLE rig_sessions_new RENAME TO rig_sessions;
CREATE INDEX rig_sessions_owner ON rig_sessions(owner_issuer, owner_subject, status);
CREATE UNIQUE INDEX rig_sessions_open ON rig_sessions(rig_id, run_id) WHERE status IN ('pairing', 'active');

CREATE TABLE proposals_new (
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
  claimed_at INTEGER,
  withdrawn_at INTEGER,
  withdraw_reason TEXT,
  rig_status TEXT,
  ack_reason TEXT,
  UNIQUE(rig_id, session_id, proposal_id)
);
INSERT INTO proposals_new(public_id,rig_id,session_id,proposal_id,payload,digest,created_at,expires_at,status,decided_at,decision_id,
    delivered_at,delivery_status,execution_status,execution_outcome,execution_at,claimed_at)
  SELECT public_id,rig_id,session_id,proposal_id,payload,digest,created_at,expires_at,status,decided_at,decision_id,
    delivered_at,delivery_status,execution_status,execution_outcome,execution_at,claimed_at FROM proposals;
DROP TABLE proposals;
ALTER TABLE proposals_new RENAME TO proposals;
CREATE INDEX proposals_session ON proposals(session_id, status, created_at);
CREATE INDEX proposals_delivery ON proposals(rig_id, delivery_status, status);
CREATE INDEX proposals_rig_proposal ON proposals(rig_id, proposal_id);
