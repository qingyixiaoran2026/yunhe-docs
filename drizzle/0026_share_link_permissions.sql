ALTER TABLE share_links ADD COLUMN invite_email TEXT;
ALTER TABLE share_links ADD COLUMN watermark TEXT;
ALTER TABLE share_links ADD COLUMN allow_copy INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS shared_file_access (
  file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  link_token_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer',
  expires_at TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (file_id, user_id)
);
CREATE INDEX IF NOT EXISTS shared_file_access_user_idx ON shared_file_access(user_id, expires_at);
