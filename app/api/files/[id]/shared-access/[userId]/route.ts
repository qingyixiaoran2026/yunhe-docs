import { env } from "cloudflare:workers";
import { activity, api, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { kickRealtimeUser } from "@/worker/realtime";
import { requireShareManager } from "@/app/server/share";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string; userId: string }> };

export async function DELETE(_request: Request, route: Params) {
  return api(async () => {
    mutation(_request);
    const { id, userId } = await route.params;
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new HttpError(400, "成员标识无效。");
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    writable(ctx);
    await requireShareManager(ctx);
    const target = await ctx.db
      .prepare("SELECT u.name, u.email FROM shared_file_access a JOIN users u ON u.id = a.user_id WHERE a.file_id = ? AND a.user_id = ? LIMIT 1")
      .bind(id, userId)
      .first<{ name: string; email: string }>();
    if (!target) throw new HttpError(404, "该成员没有通过分享链接获得此文档的访问权。");
    await ctx.db.batch([
      ctx.db.prepare("DELETE FROM shared_file_access WHERE file_id = ? AND user_id = ?").bind(id, userId),
      activity(ctx, "撤销了外部成员的文档访问", target.name + " · " + target.email + " · " + file.name),
    ]);
    await kickRealtimeUser(env.REALTIME, id, userId);
    return json({ ok: true });
  });
}
