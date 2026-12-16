CREATE TABLE participant_claims (
  participant INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  email TEXT,
  code_digest TEXT,
  code_expires_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0
);