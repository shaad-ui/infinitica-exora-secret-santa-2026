CREATE TABLE events (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  title TEXT NOT NULL,
  exchange_at TEXT NOT NULL,
  budget INTEGER NOT NULL CHECK (budget > 0),
  rules TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'draft' CHECK (stage IN ('draft','live','closed')),
  revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE users (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('employee','admin'))
);
CREATE TABLE participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE REFERENCES users(email),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
);
CREATE TABLE exclusions (
  giver INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  recipient INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  PRIMARY KEY (giver, recipient),
  CHECK (giver <> recipient)
);
CREATE TABLE assignments (
  event_id INTEGER NOT NULL REFERENCES events(id),
  giver INTEGER NOT NULL REFERENCES participants(id),
  recipient INTEGER NOT NULL REFERENCES participants(id),
  revealed_at INTEGER,
  PRIMARY KEY (event_id, giver),
  UNIQUE (event_id, recipient),
  CHECK (giver <> recipient)
);
CREATE TABLE wishlists (
  participant INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (json_valid(content))
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  giver INTEGER NOT NULL,
  question TEXT NOT NULL,
  answer TEXT,
  FOREIGN KEY (event_id, giver) REFERENCES assignments(event_id, giver) ON DELETE CASCADE
);
CREATE TABLE gift_progress (
  event_id INTEGER NOT NULL,
  giver INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planning','purchased','ready')),
  PRIMARY KEY (event_id, giver),
  FOREIGN KEY (event_id, giver) REFERENCES assignments(event_id, giver) ON DELETE CASCADE
);
CREATE TABLE invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  sent_at INTEGER NOT NULL,
  provider_id TEXT NOT NULL
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  recorded_at INTEGER NOT NULL
);
CREATE TABLE login_codes (
  email TEXT PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY,
  email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);