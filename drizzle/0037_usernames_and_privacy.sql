ALTER TABLE users ADD COLUMN username TEXT;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN searchable_by_username INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN searchable_by_email INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN searchable_by_name INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN allow_friend_requests INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
UPDATE users SET username = 'yunhe_' || lower(substr(replace(id, '-', ''), 1, 8)) || printf('%04d', rowid) WHERE username IS NULL OR trim(username) = '';
--> statement-breakpoint
DROP INDEX IF EXISTS users_email_lower_idx;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_email_lookup_idx ON users(lower(email));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users(lower(username));
