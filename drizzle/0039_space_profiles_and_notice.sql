ALTER TABLE workspaces ADD COLUMN description TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE workspaces ADD COLUMN color_style TEXT NOT NULL DEFAULT 'blue';
--> statement-breakpoint
INSERT OR IGNORE INTO users (
  id, name, email, username, email_verified_at, avatar_style, bio, created_at,
  searchable_by_username, searchable_by_email, searchable_by_name, allow_friend_requests
) VALUES (
  'system_yunhe_notice', '云合通知', 'notice@yunhe.local', 'yunhe_notice',
  '2026-01-01T00:00:00.000Z', 'orange', '云合文档系统通知', '2026-01-01T00:00:00.000Z',
  0, 0, 0, 0
);
