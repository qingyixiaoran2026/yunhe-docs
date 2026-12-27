ALTER TABLE users ADD COLUMN avatar_style TEXT NOT NULL DEFAULT 'blue';
--> statement-breakpoint
ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
