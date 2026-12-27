CREATE TABLE IF NOT EXISTS friendships (
  id TEXT PRIMARY KEY NOT NULL,
  requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  accepted_at TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS friendships_pair_idx ON friendships(requester_id, addressee_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS friendships_addressee_idx ON friendships(addressee_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS direct_messages (
  id TEXT PRIMARY KEY NOT NULL,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS direct_messages_receiver_idx ON direct_messages(receiver_id, read_at, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS direct_messages_pair_idx ON direct_messages(sender_id, receiver_id, created_at);
