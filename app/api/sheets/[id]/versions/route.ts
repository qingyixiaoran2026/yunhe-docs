import { api, body, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { SHEET_MIME } from "@/app/server/sheets";
import {
  buildSheetSnapshot,
  SHEET_VERSION_KEEP,
  SHEET_VERSION_MAX_CHARS,
  sheetSnapshotSummary,
  validVersionLabel,
  type SheetSnapshot,
} from "@/app/server/sheet-versions";

type Params = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";

async function sheetFile(ctx: Awaited<ReturnType<typeof context>>, id: string) {
  const file = await getFile(ctx, id);
  if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
  return file;
}

export async function GET(request: Request, route: Params) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    await sheetFile(ctx, id);
    const requested = Number(new URL(request.url).searchParams.get("limit") || "30");
    const limit = Number.isFinite(requested) ? Math.min(Math.max(Math.trunc(requested), 1), 50) : 30;
    const rows = await ctx.db
      .prepare("SELECT v.id, v.title, v.summary, v.cells, v.kind, v.label, v.created_at AS createdAt, u.name AS authorName FROM sheet_versions v JOIN users u ON u.id = v.created_by WHERE v.file_id = ? ORDER BY v.created_at DESC, v.rowid DESC LIMIT ?")
      .bind(id, limit)
      .all();
    return json({ versions: rows.results, keep: SHEET_VERSION_KEEP });
  });
}

export async function POST(request: Request, route: Params) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await sheetFile(ctx, id);
    writable(ctx);
    const input = await body(request);
    const kind = input.kind === "auto" ? "auto" : "manual";
    const label = validVersionLabel(input.label);
    const snapshot = await buildSheetSnapshot(ctx.db, id);
    const content = JSON.stringify(snapshot);
    if (content.length > SHEET_VERSION_MAX_CHARS) throw new HttpError(413, "表格内容过大，暂不支持保存版本。");
    const latest = await ctx.db
      .prepare("SELECT v.id, v.title, v.summary, v.cells, v.kind, v.label, v.content, v.created_at AS createdAt, u.name AS authorName FROM sheet_versions v JOIN users u ON u.id = v.created_by WHERE v.file_id = ? ORDER BY v.created_at DESC, v.rowid DESC LIMIT 1")
      .bind(id)
      .first<{ id: string; title: string; summary: string; cells: number; kind: "manual" | "auto"; label: string | null; content: string; createdAt: string; authorName: string }>();
    if (latest && latest.content === content) {
      return json({
        version: { id: latest.id, title: latest.title, summary: latest.summary, cells: latest.cells, kind: latest.kind, label: latest.label, createdAt: latest.createdAt, authorName: latest.authorName },
        duplicate: true,
      });
    }
    const versionId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const summary = sheetSnapshotSummary(snapshot);
    await ctx.db.batch([
      ctx.db
        .prepare("INSERT INTO sheet_versions (id, file_id, title, summary, content, cells, kind, label, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(versionId, id, file.name, summary, content, snapshot.cells.length, kind, label, ctx.user.id, createdAt),
      ctx.db
        .prepare("DELETE FROM sheet_versions WHERE file_id = ? AND id NOT IN (SELECT id FROM sheet_versions WHERE file_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)")
        .bind(id, id, SHEET_VERSION_KEEP),
    ]);
    return json({ version: { id: versionId, title: file.name, summary, cells: snapshot.cells.length, kind, label, createdAt, authorName: ctx.user.name } }, 201);
  });
}

export type { SheetSnapshot };
