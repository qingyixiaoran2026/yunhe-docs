CREATE TABLE IF NOT EXISTS password_reset_codes (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS message_preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  peer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  muted INTEGER NOT NULL DEFAULT 0,
  cleared_before TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, peer_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS message_preferences_peer_idx ON message_preferences(peer_id);
