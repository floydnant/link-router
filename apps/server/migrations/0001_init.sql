PRAGMA foreign_keys = ON;
CREATE TABLE users (
  id TEXT PRIMARY KEY, notion_user_id TEXT NOT NULL UNIQUE, name TEXT, email TEXT, avatar_url TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE notion_connections (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL, workspace_name TEXT, workspace_icon TEXT, bot_id TEXT NOT NULL,
  access_token_enc TEXT NOT NULL, refresh_token_enc TEXT,
  status TEXT NOT NULL CHECK(status IN ('active','needs_reauth')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(user_id, workspace_id)
);
CREATE TABLE destinations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'notion' CHECK(kind = 'notion'),
  connection_id TEXT NOT NULL REFERENCES notion_connections(id),
  notion_data_source_id TEXT NOT NULL, notion_database_id TEXT NOT NULL, name TEXT NOT NULL,
  mapping_json TEXT NOT NULL, schema_json TEXT, schema_fetched_at TEXT,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX destinations_one_default ON destinations(user_id) WHERE is_default = 1;
CREATE TABLE api_keys (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, prefix TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL, last_used_at TEXT, revoked_at TEXT
);
CREATE TABLE captures (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url TEXT NOT NULL, normalized_url TEXT NOT NULL, title TEXT, note TEXT, tags_json TEXT NOT NULL,
  source TEXT NOT NULL, metadata_json TEXT,
  status TEXT NOT NULL CHECK(status IN ('pending','delivered','failed')), created_at TEXT NOT NULL
);
CREATE INDEX captures_user_url ON captures(user_id, normalized_url);
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY, capture_id TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
  destination_id TEXT REFERENCES destinations(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','delivered','failed')), external_id TEXT, external_url TEXT,
  duplicate_of TEXT REFERENCES deliveries(id), error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX deliveries_capture ON deliveries(capture_id);
CREATE INDEX deliveries_destination ON deliveries(destination_id, status);
