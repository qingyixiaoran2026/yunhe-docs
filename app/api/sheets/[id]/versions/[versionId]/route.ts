import { api, body, context, getFile, HttpError, json, mutation, owner, writable } from "@/app/server/store";
import { SHEET_MIME } from "@/app/server/sheets";
import { validVersionLabel } from "@/app/server/sheet-versions";

type VersionRoute = { params: Promise<{ id: string; versionId: string }> };
export const dynamic = "force-dynamic";
const VERSION_ID = /^[0-9a-f-]{36}$/i;

export async function GET(_request: Request, route: VersionRoute) {
  return api(async () => {
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    const row = await ctx.db
      .prepare("SELECT v.id, v.title, v.summary, v.content, v.cells, v.kind, v.label, v.created_at AS createdAt, u.name AS authorName FROM sheet_versions v JOIN users u ON u.id = v.created_by WHERE v.file_id = ? AND v.id = ?")
      .bind(id, versionId)
      .first();
    if (!row) throw new HttpError(404, "这个历史版本不存在或已被清理。");
    return json({ version: row });
  });
}

export async function PATCH(request: Request, route: VersionRoute) {
  return api(async () => {
    mutation(request);
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const input = await body(request);
    if (!("label" in input)) throw new HttpError(400, "请提交版本名称。");
    const label = validVersionLabel(input.label);
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    writable(ctx);
    const result = await ctx.db.prepare("UPDATE sheet_versions SET label = ? WHERE id = ? AND file_id = ?").bind(label, versionId, id).run();
    if (!result.meta.changes) throw new HttpError(404, "这个历史版本不存在或已被清理。");
    return json({ version: { id: versionId, label } });
  });
}

export async function DELETE(request: Request, route: VersionRoute) {
  return api(async () => {
    mutation(request);
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    owner(ctx);
    const result = await ctx.db.prepare("DELETE FROM sheet_versions WHERE id = ? AND file_id = ?").bind(versionId, id).run();
    if (!result.meta.changes) throw new HttpError(404, "这个历史版本不存在或已被删除。");
    return json({ ok: true });
  });
}
