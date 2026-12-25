import { api, context, json } from "@/app/server/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return api(async () => {
    const ctx = await context();
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 20) || 20));
    const [list, unread] = await Promise.all([
      ctx.db
        .prepare(
          "SELECT n.id, n.kind, n.file_id AS fileId, f.name AS fileName, f.mime AS fileMime, n.comment_id AS commentId, u.name AS actorName, n.preview, n.link, n.read_at AS readAt, n.created_at AS createdAt FROM notifications n LEFT JOIN memberships m ON m.workspace_id = n.workspace_id AND m.user_id = n.user_id JOIN users u ON u.id = n.actor_id LEFT JOIN files f ON f.id = n.file_id AND f.trashed = 0 WHERE n.user_id = ? AND (m.user_id IS NOT NULL OR n.kind = 'share') ORDER BY n.created_at DESC LIMIT ?",
        )
        .bind(ctx.user.id, limit)
        .all(),
      ctx.db
        .prepare(
          "SELECT count(*) AS total FROM notifications n LEFT JOIN memberships m ON m.workspace_id = n.workspace_id AND m.user_id = n.user_id WHERE n.user_id = ? AND n.read_at IS NULL AND (m.user_id IS NOT NULL OR n.kind = 'share')",
        )
        .bind(ctx.user.id)
        .first<{ total: number }>(),
    ]);
    return json({ notifications: list.results, unreadCount: Number(unread?.total || 0) });
  });
}
