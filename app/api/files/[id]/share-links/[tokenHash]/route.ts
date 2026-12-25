import { env } from "cloudflare:workers";
import { activity, api, context, getFile, HttpError, json, mutation, RouteParams, writable } from "@/app/server/store";
import { SHARE_TOKEN_PATTERN } from "@/app/server/share";
import { kickRealtimeUser } from "@/worker/realtime";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, route: RouteParams & { params: Promise<{ id: string; tokenHash: string }> }) {
  return api(async () => {
    mutation(_request);
    const { id, tokenHash } = await route.params;
    if (!SHARE_TOKEN_PATTERN.test(tokenHash) && !/^[0-9a-f-]{36}$/i.test(tokenHash)) throw new HttpError(400, "分享链接标识无效。");
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    writable(ctx);
    const link = await ctx.db.prepare("SELECT token_hash FROM share_links WHERE file_id = ? AND token_hash = ?").bind(id, tokenHash).first<{ token_hash: string }>();
    if (!link) throw new HttpError(404, "分享链接不存在或已被撤销。");
    // 撤销链接时同时回收所有通过该链接兑换的站外访问权，并立即断开在线连接
    const affected = await ctx.db
      .prepare("SELECT user_id AS userId FROM shared_file_access WHERE file_id = ? AND link_token_hash = ?")
      .bind(id, tokenHash)
      .all<{ userId: string }>();
    const statements: D1PreparedStatement[] = [
      ctx.db.prepare("DELETE FROM share_links WHERE file_id = ? AND token_hash = ?").bind(id, tokenHash),
      ctx.db.prepare("DELETE FROM shared_file_access WHERE file_id = ? AND link_token_hash = ?").bind(id, tokenHash),
    ];
    if (affected.results.length) statements.push(activity(ctx, "撤销了分享链接并回收外部访问", file.name + " · " + affected.results.length + " 人"));
    await ctx.db.batch(statements);
    for (const row of affected.results) await kickRealtimeUser(env.REALTIME, id, row.userId);
    return json({ ok: true, revoked: affected.results.length });
  });
}
