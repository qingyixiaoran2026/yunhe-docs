import { api, body, context, HttpError, json, mutation } from "@/app/server/store";
import { chunkArray } from "@/app/server/sql-chunks";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const now = new Date().toISOString();
    if (input.all === true) {
      await ctx.db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").bind(now, ctx.user.id).run();
    } else {
      const ids = Array.isArray(input.ids) ? input.ids.filter((value): value is string => typeof value === "string" && value.length > 0).slice(0, 100) : [];
      if (!ids.length) throw new HttpError(400, "请选择要标记的通知。");
      const statements = chunkArray(ids, 50).map((batch) => {
        const placeholders = batch.map(() => "?").join(",");
        return ctx.db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (" + placeholders + ")").bind(now, ctx.user.id, ...batch);
      });
      await ctx.db.batch(statements);
    }
    const unread = await ctx.db
      .prepare("SELECT count(*) AS total FROM notifications n LEFT JOIN memberships m ON m.workspace_id = n.workspace_id AND m.user_id = n.user_id WHERE n.user_id = ? AND n.read_at IS NULL AND (m.user_id IS NOT NULL OR n.kind = 'share')")
      .bind(ctx.user.id)
      .first<{ total: number }>();
    return json({ ok: true, unreadCount: Number(unread?.total || 0) });
  });
}
