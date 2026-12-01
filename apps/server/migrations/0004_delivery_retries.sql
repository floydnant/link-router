ALTER TABLE deliveries ADD COLUMN retryable INTEGER NOT NULL DEFAULT 0 CHECK (retryable IN (0, 1));
ALTER TABLE deliveries ADD COLUMN next_attempt_at TEXT;
ALTER TABLE deliveries ADD COLUMN last_status INTEGER;
ALTER TABLE deliveries ADD COLUMN last_error_code TEXT;
CREATE INDEX deliveries_due ON deliveries(next_attempt_at)
  WHERE status = 'failed' AND retryable = 1;
