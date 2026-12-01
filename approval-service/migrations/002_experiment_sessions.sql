ALTER TABLE rig_sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'conversation'
  CHECK (scope IN ('conversation', 'experiment'));
ALTER TABLE proposals ADD COLUMN claimed_at INTEGER;
