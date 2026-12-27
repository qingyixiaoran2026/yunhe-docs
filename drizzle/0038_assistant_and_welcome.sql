ALTER TABLE direct_messages ADD COLUMN action_label TEXT;
--> statement-breakpoint
ALTER TABLE direct_messages ADD COLUMN action_url TEXT;
--> statement-breakpoint
INSERT OR IGNORE INTO users (
  id, name, email, username, email_verified_at, avatar_style, bio, created_at,
  searchable_by_username, searchable_by_email, searchable_by_name, allow_friend_requests
) VALUES (
  'system_yunhe_assistant', '云合小助手', 'assistant@yunhe.local', 'yunhe_assistant',
  '2026-01-01T00:00:00.000Z', 'blue', '云合文档内置 AI 小助手', '2026-01-01T00:00:00.000Z',
  0, 0, 0, 0
);
--> statement-breakpoint
INSERT OR IGNORE INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at, action_label, action_url)
SELECT
  'welcome_' || u.id,
  'system_yunhe_assistant',
  u.id,
  '欢迎来到云合文档，' || u.name || '！' || char(10) || char(10) ||
  '这里是你的个人空间。你可以：' || char(10) ||
  '• 点击右上角「新建」，创建文档、表格、收集表、导图、流程图或白板' || char(10) ||
  '• 进入「团队空间」，创建或加入共享空间并邀请队友' || char(10) ||
  '• 在「联系人」中搜索 @账号 添加好友，也可以直接问 AI 小助手' || char(10) || char(10) ||
  '更多图文说明和操作步骤，请点击下方按钮查看使用指南。',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  NULL,
  '打开使用指南',
  '/guide'
FROM users u
WHERE u.id != 'system_yunhe_assistant';
