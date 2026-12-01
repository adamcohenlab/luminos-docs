-- The identity provider of each sign-in. The exchange accepts an email as a
-- member's only when it comes from a provider listed in APPROVAL_EXCHANGE_IDPS.
ALTER TABLE web_sessions ADD COLUMN idp TEXT;
ALTER TABLE web_sessions ADD COLUMN idp_name TEXT;

-- How a member presents themselves next to their packages.
CREATE TABLE IF NOT EXISTS exchange_profiles (
  issuer TEXT NOT NULL,
  subject TEXT NOT NULL,
  display_name TEXT NOT NULL,
  affiliation TEXT NOT NULL DEFAULT '',
  links TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (issuer, subject)
);

-- A package id belongs to the member who first uploaded it.
CREATE TABLE IF NOT EXISTS exchange_packages (
  id TEXT PRIMARY KEY,
  owner_issuer TEXT NOT NULL,
  owner_subject TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- upload_sha256 names the archive as uploaded; archive_sha256 the archive
-- rebuilt with the edited manifest at submission, which is what the
-- administrator reviews and members download.
CREATE TABLE IF NOT EXISTS exchange_versions (
  public_id TEXT PRIMARY KEY,
  package_id TEXT NOT NULL REFERENCES exchange_packages(id),
  version TEXT NOT NULL,
  version_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending', 'published', 'rejected', 'withdrawn')),
  manifest TEXT NOT NULL,
  upload_sha256 TEXT NOT NULL,
  archive_sha256 TEXT,
  archive_size INTEGER,
  preview_sha256 TEXT,
  preview_type TEXT,
  uploader_issuer TEXT NOT NULL,
  uploader_subject TEXT NOT NULL,
  uploader_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  submitted_at INTEGER,
  reviewed_at INTEGER,
  reviewer_name TEXT,
  review_note TEXT,
  UNIQUE(package_id, version)
);
CREATE INDEX IF NOT EXISTS exchange_versions_status ON exchange_versions(status, package_id, version_key);
CREATE INDEX IF NOT EXISTS exchange_versions_uploader ON exchange_versions(uploader_issuer, uploader_subject);
