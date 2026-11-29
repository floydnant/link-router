-- One-time codes for extension browser sign-in (PKCE). Only the code's SHA-256 is stored; the device
-- key itself is created when the code is redeemed, so no plaintext key is ever persisted.
CREATE TABLE device_authorizations (
  code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL, redirect_uri TEXT NOT NULL, code_challenge TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX device_authorizations_expiry ON device_authorizations(expires_at);
