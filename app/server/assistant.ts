export const ASSISTANT_USER_ID = "system_yunhe_assistant";
export const ASSISTANT_USERNAME = "yunhe_assistant";
export const ASSISTANT_NAME = "云合小助手";
export const NOTICE_USER_ID = "system_yunhe_notice";
export const NOTICE_USERNAME = "yunhe_notice";
export const NOTICE_NAME = "云合通知";

export async function ensureAssistantUser(db: D1Database): Promise<void> {
  await db
    .prepare(
      "INSERT OR IGNORE INTO users (id, name, email, username, email_verified_at, avatar_style, bio, created_at, searchable_by_username, searchable_by_email, searchable_by_name, allow_friend_requests) VALUES (?, ?, ?, ?, ?, 'blue', ?, ?, 0, 0, 0, 0)"
    )
    .bind(
      ASSISTANT_USER_ID,
      ASSISTANT_NAME,
      "assistant@yunhe.local",
      ASSISTANT_USERNAME,
      "2026-01-01T00:00:00.000Z",
      "云合文档内置 AI 小助手",
      "2026-01-01T00:00:00.000Z"
    )
    .run();
}

export function welcomeMessageBody(name: string): string {
  return (
    `欢迎来到云合文档，${name}！\n\n` +
    "这里是你的个人空间。你可以：\n" +
    "• 点击右上角「新建」，创建文档、表格、收集表、导图、流程图或白板\n" +
    "• 进入「团队空间」，创建或加入共享空间并邀请队友\n" +
    "• 在「联系人」中搜索 @账号 添加好友，也可以直接问 AI 小助手\n\n" +
    "更多图文说明和操作步骤，请点击下方按钮查看使用指南。"
  );
}

export async function sendWelcomeMessage(
  db: D1Database,
  userId: string,
  name: string
): Promise<void> {
  await ensureAssistantUser(db);
  await db
    .prepare(
      "INSERT OR IGNORE INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at, action_label, action_url) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)"
    )
    .bind(
      `welcome_${userId}`,
      ASSISTANT_USER_ID,
      userId,
      welcomeMessageBody(name),
      new Date().toISOString(),
      "打开使用指南",
      "/guide"
    )
    .run();
}

export async function ensureNoticeUser(db: D1Database): Promise<void> {
  await db
    .prepare(
      "INSERT OR IGNORE INTO users (id, name, email, username, email_verified_at, avatar_style, bio, created_at, searchable_by_username, searchable_by_email, searchable_by_name, allow_friend_requests) VALUES (?, ?, ?, ?, ?, 'orange', ?, ?, 0, 0, 0, 0)",
    )
    .bind(
      NOTICE_USER_ID,
      NOTICE_NAME,
      "notice@yunhe.local",
      NOTICE_USERNAME,
      "2026-01-01T00:00:00.000Z",
      "云合文档系统通知",
      "2026-01-01T00:00:00.000Z",
    )
    .run();
}

export async function sendSystemNotice(
  db: D1Database,
  userId: string,
  body: string,
  actionLabel: string | null = null,
  actionUrl: string | null = null,
): Promise<void> {
  await ensureNoticeUser(db);
  await db
    .prepare(
      "INSERT INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at, action_label, action_url) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)",
    )
    .bind(
      crypto.randomUUID(),
      NOTICE_USER_ID,
      userId,
      body.slice(0, 4000),
      new Date().toISOString(),
      actionLabel,
      actionUrl,
    )
    .run();
}
