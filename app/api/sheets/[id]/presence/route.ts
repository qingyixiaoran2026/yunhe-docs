import { env } from "cloudflare:workers";
import { api, body, context, getFile, HttpError, json, mutation, type RouteParams } from "@/app/server/store";
import { assertCellInsideSheet, SHEET_MIME, validCell, validClientId, type SheetRow } from "@/app/server/sheets";
import { ensurePages, requirePage } from "@/app/server/sheet-pages";
import { presenceCutoff, sheetPresence } from "@/app/server/sheet-presence";
import { notifyRealtime } from "@/worker/realtime";

export const dynamic = "force-dynamic";

export async function POST(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    const input = await body(request);
    const clientId = validClientId(input.clientId);
    if (!clientId) throw new HttpError(400, "会话标识无效。");
    const sheet = await ctx.db.prepare("SELECT cols, rows, rev, updated_at FROM sheets WHERE file_id = ?").bind(id).first<SheetRow>();
    if (!sheet) throw new HttpError(404, "表格不存在或你没有访问权限。");
    const pages = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    const page = requirePage(pages, typeof input.pageId === "string" && input.pageId.length <= 80 ? input.pageId : null);
    const cell = validCell(input.cell);
    assertCellInsideSheet(cell, page.cols, page.rows);
    let endCell: string | null = null;
    if (typeof input.endCell === "string" && input.endCell.trim()) {
      endCell = validCell(input.endCell);
      assertCellInsideSheet(endCell, page.cols, page.rows);
    }
    const now = new Date().toISOString();
    const editing = input.editing === true ? 1 : 0;
    await ctx.db.batch([
      ctx.db.prepare("DELETE FROM sheet_presence WHERE file_id = ? AND last_seen < ?").bind(id, presenceCutoff()),
      ctx.db
        .prepare(
          "INSERT INTO sheet_presence (file_id, user_id, client_id, last_seen, page_id, cell, end_cell, editing) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(file_id, user_id, client_id) DO UPDATE SET last_seen = excluded.last_seen, page_id = excluded.page_id, cell = excluded.cell, end_cell = excluded.end_cell, editing = excluded.editing",
        )
        .bind(id, ctx.user.id, clientId, now, page.id, cell, endCell, editing),
    ]);
    const presence = await sheetPresence(ctx, id);
    await notifyRealtime(env.REALTIME, id, { type: "presence", pageId: page.id, presence });
    return json({ ok: true, presence, selfUserId: ctx.user.id });
  });
}
