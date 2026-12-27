import { api, body, HttpError, json, mutation, owner, writable } from "@/app/server/store";
import { documentContext } from "@/app/server/documents";

export const dynamic = "force-dynamic";

type VersionRoute = { params: Promise<{ id: string; versionId: string }> };
const VERSION_ID = /^[0-9a-f-]{36}$/i;

// 版本名称：最多 80 个字符，首尾空白忽略；null / 空字符串表示清除名称。
function readLabel(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, "版本名称无效。");
  const label = value.trim();
  if (label.length > 80) throw new HttpError(400, "版本名称最多 80 个字符。");
  if (/[\u0000-\u001f\u007f]/.test(label)) throw new HttpError(400, "版本名称包含不支持的字符。");
  return label || null;
}

export async function GET(_request: Request, route: VersionRoute) {
  return api(async () => {
    const { id, versionId } = await route.params;
    const { ctx } = await documentContext(id);
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const row = await ctx.db.prepare("SELECT v.id, v.title, v.chars, v.kind, v.label, v.content, v.created_at AS createdAt, u.name AS authorName FROM document_versions v JOIN users u ON u.id = v.created_by WHERE v.file_id = ? AND v.id = ?").bind(id, versionId).first<{ id: string; title: string; chars: number; kind: "manual" | "auto"; label: string | null; content: string; createdAt: string; authorName: string }>();
    if (!row) throw new HttpError(404, "这个历史版本不存在或已被清理。");
    return json({ version: row });
  });
}

export async function PATCH(request: Request, route: VersionRoute) {
  return api(async () => {
    mutation(request);
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    // 先读完请求体再鉴权：只读成员被拒绝时，连接里残留的正文会让本地 Worker 的下一次请求长时间停顿。
    const input = await body(request);
    if (!("label" in input)) throw new HttpError(400, "请提交版本名称。");
    const label = readLabel(input.label);
    const { ctx } = await documentContext(id);
    writable(ctx);
    const result = await ctx.db.prepare("UPDATE document_versions SET label = ? WHERE id = ? AND file_id = ?").bind(label, versionId, id).run();
    if (!result.meta.changes) throw new HttpError(404, "这个历史版本不存在或已被清理。");
    return json({ version: { id: versionId, label } });
  });
}

export async function DELETE(request: Request, route: VersionRoute) {
  return api(async () => {
    mutation(request);
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const { ctx } = await documentContext(id);
    owner(ctx);
    const result = await ctx.db.prepare("DELETE FROM document_versions WHERE id = ? AND file_id = ?").bind(versionId, id).run();
    if (!result.meta.changes) throw new HttpError(404, "这个历史版本不存在或已被删除。");
    return json({ ok: true });
  });
}
