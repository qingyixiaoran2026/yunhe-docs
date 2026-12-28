CREATE TABLE IF NOT EXISTS message_attachments (
  id TEXT PRIMARY KEY NOT NULL,
  message_id TEXT NOT NULL REFERENCES direct_messages(id) ON DELETE CASCADE,
  uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  object_key TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS message_attachments_message_idx ON message_attachments(message_id, created_at);
--> statement-breakpoint
ALTER TABLE workspaces ADD COLUMN icon_key TEXT;
--> statement-breakpoint
ALTER TABLE workspaces ADD COLUMN icon_mime TEXT;
