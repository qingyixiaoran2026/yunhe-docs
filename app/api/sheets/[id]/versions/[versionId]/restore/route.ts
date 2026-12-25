import { env } from "cloudflare:workers";
import { api, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { SHEET_MIME } from "@/app/server/sheets";
import {
  buildSheetSnapshot,
  parseSheetSnapshot,
  restoreSnapshotStatements,
  SHEET_VERSION_KEEP,
  sheetSnapshotSummary,
} from "@/app/server/sheet-versions";
import { notifyRealtime } from "@/worker/realtime";

type RestoreRoute = { params: Promise<{ id: string; versionId: string }> };
export const dynamic = "force-dynamic";
const VERSION_ID = /^[0-9a-f-]{36}$/i;

export async function POST(request: Request, route: RestoreRoute) {
  return api(async () => {
    mutation(request);
    const { id, versionId } = await route.params;
    if (!VERSION_ID.test(versionId)) throw new HttpError(400, "版本标识无效。");
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    writable(ctx);
    const target = await ctx.db
      .prepare("SELECT id, content, created_at AS createdAt FROM sheet_versions WHERE file_id = ? AND id = ?")
      .bind(id, versionId)
      .first<{ id: string; content: string; createdAt: string }>();
    if (!target) throw new HttpError(404, "这个历史版本不存在或已被清理。");
    const snapshot = parseSheetSnapshot(target.content);
    const current = await buildSheetSnapshot(ctx.db, id);
    const currentContent = JSON.stringify(current);
    const now = new Date().toISOString();
    const firstPage = snapshot.pages[0];
    const backupId = crypto.randomUUID();
    const statements: D1PreparedStatement[] = [
      // 恢复前先把当前状态留一份自动备份，误操作时可以再恢复回来
      ctx.db
        .prepare("INSERT INTO sheet_versions (id, file_id, title, summary, content, cells, kind, label, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'auto', NULL, ?, ?)")
        .bind(backupId, id, file.name, sheetSnapshotSummary(current), currentContent, current.cells.length, ctx.user.id, now),
      ...restoreSnapshotStatements(ctx.db, id, snapshot),
      ctx.db
        .prepare("UPDATE sheets SET cols = ?, rows = ?, rev = rev + 1, updated_at = ? WHERE file_id = ?")
        .bind(firstPage.cols, firstPage.rows, now, id),
      ctx.db.prepare("UPDATE files SET updated_at = ?, version = version + 1 WHERE id = ? AND workspace_id = ?").bind(now, id, ctx.workspace.id),
      ctx.db
        .prepare("DELETE FROM sheet_versions WHERE file_id = ? AND id NOT IN (SELECT id FROM sheet_versions WHERE file_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)")
        .bind(id, id, SHEET_VERSION_KEEP),
    ];
    await ctx.db.batch(statements);
    await notifyRealtime(env.REALTIME, id, { type: "changed", at: Date.now() });
    return json({ ok: true, restored: target.id, backupId, cells: snapshot.cells.length, pages: snapshot.pages.length, updatedAt: now });
  });
}
