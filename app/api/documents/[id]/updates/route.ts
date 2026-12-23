import { env } from "cloudflare:workers";
import { api, HttpError, json, mutation, writable, type RouteParams } from "@/app/server/store";
import { decodeUpdate, documentContext, updateBody } from "@/app/server/documents";
import { notifyRealtime } from "@/worker/realtime";
export const dynamic = "force-dynamic";
const MAX_DOC_UPDATES_BYTES = 20 * 1024 * 1024;
export async function POST(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request); const {id} = await route.params; const {ctx, file} = await documentContext(id); writable(ctx);
    const input = await updateBody(request);
    if (typeof input.updateId !== "string" || !/^[0-9a-f-]{36}$/i.test(input.updateId)) throw new HttpError(400, "更新标识无效。");
    const bytes = decodeUpdate(input.update), update = input.update as string, now = new Date().toISOString();
    if (file.size + bytes.byteLength > MAX_DOC_UPDATES_BYTES) throw new HttpError(413, "文档累计增量体积已达上限（20 MB），请导出后新建文档。");
    const result = await ctx.db.batch([
      ctx.db.prepare("INSERT OR IGNORE INTO document_updates (file_id,update_id,payload,author_id,created_at) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM files f WHERE f.id = ? AND f.trashed = 0 AND (EXISTS (SELECT 1 FROM memberships m LEFT JOIN file_grants g ON g.file_id = f.id AND g.user_id = m.user_id WHERE m.workspace_id = f.workspace_id AND m.user_id = ? AND (m.role != 'viewer' OR g.user_id IS NOT NULL)) OR EXISTS (SELECT 1 FROM shared_file_access a WHERE a.file_id = f.id AND a.user_id = ? AND a.role = 'editor' AND (a.expires_at IS NULL OR a.expires_at > ?))))").bind(id, input.updateId, update, ctx.user.id, now, id, ctx.user.id, ctx.user.id, now),
      ctx.db.prepare("UPDATE files SET updated_at = ?, size = size + ? WHERE id = ? AND changes() > 0").bind(now, bytes.byteLength, id),
    ]);
    const saved = await ctx.db.prepare("SELECT seq,payload FROM document_updates WHERE file_id = ? AND update_id = ?").bind(id,input.updateId).first<{seq:number;payload:string}>();
    if (!saved) throw new HttpError(403, "编辑权限已变化，请刷新后重试。");
    if (saved.payload !== update) throw new HttpError(409, "更新标识已被另一份内容使用。");
    const duplicate = !result[0].meta.changes;
    if (!duplicate) await notifyRealtime(env.REALTIME, id);
    return json({ok:true, seq:saved.seq, duplicate});
  });
}
