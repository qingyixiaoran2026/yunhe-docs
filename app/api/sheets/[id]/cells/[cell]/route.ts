import { env } from "cloudflare:workers";
import { api, body, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { assertCellInsideSheet, assertCellsUnlocked, optionalBaseRev, SHEET_MIME, validCell, validClientId, validSheetValue, type SheetRow } from "@/app/server/sheets";
import { ensurePages, pageCellKey, pageFromQuery, requirePage } from "@/app/server/sheet-pages";
import { parseValidationRules, validationErrorForCell } from "@/app/sheets/sheet-rules";
import { notifyRealtime } from "@/worker/realtime";

type CellParams = { params: Promise<{ id: string; cell: string }> };
export const dynamic = "force-dynamic";

export async function PUT(request: Request, route: CellParams) {
  return api(async () => {
    mutation(request);
    const { id, cell: rawCell } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    writable(ctx);
    const sheet = await ctx.db.prepare("SELECT cols, rows, rev, updated_at FROM sheets WHERE file_id = ?").bind(id).first<SheetRow>();
    if (!sheet) throw new HttpError(404, "表格不存在或你没有访问权限。");
    const pages = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    const page = requirePage(pages, pageFromQuery(request));
    const ruleRow = await ctx.db.prepare("SELECT validations FROM sheet_pages WHERE id = ? AND file_id = ?").bind(page.id, id).first<{ validations: string }>();
    const validations = parseValidationRules(ruleRow?.validations);
    const cell = validCell(rawCell);
    assertCellInsideSheet(cell, page.cols, page.rows);
    const input = await body(request);
    if (!("value" in input)) throw new HttpError(400, "请提供单元格内容。");
    const value = validSheetValue(input.value);
    const validation = validationErrorForCell(cell, value, validations);
    if (validation) throw new HttpError(400, validation);
    const clientId = validClientId(input.clientId);
    const baseRev = optionalBaseRev(input.baseRev);
    const key = pageCellKey(id, page.id, cell);
    await assertCellsUnlocked(ctx.db, id, page.id, [cell], ctx.user.id);
    const existing = await ctx.db
      .prepare("SELECT value, updated_at AS updatedAt, rev FROM sheet_cells WHERE file_id = ? AND cell = ?")
      .bind(id, key)
      .first<{ value: string; updatedAt: string; rev: number }>();
    // 乐观并发：仅当该单元格在客户端编辑期间已被更高版本写入时标记冲突；
    // 并发写同一单元格按“后写入者生效”（last-writer-wins），并在响应里回传被覆盖的原值。
    const conflict = baseRev !== null && Boolean(existing) && Number(existing?.rev ?? 0) > baseRev;
    const now = new Date().toISOString();
    const results = await ctx.db.batch([
      ctx.db.prepare("UPDATE sheets SET rev = rev + 1, updated_at = ? WHERE file_id = ? RETURNING rev").bind(now, id),
      ctx.db
        .prepare(
          "INSERT INTO sheet_cells (file_id, cell, value, updated_at, rev) VALUES (?, ?, ?, ?, (SELECT rev FROM sheets WHERE file_id = ?)) ON CONFLICT(file_id, cell) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, rev = excluded.rev",
        )
        .bind(id, key, value, now, id),
      ctx.db.prepare("UPDATE files SET updated_at = ?, version = version + 1 WHERE id = ? AND workspace_id = ?").bind(now, id, ctx.workspace.id),
    ]);
    const rev = Number(((results[0]?.results ?? [])[0] as { rev?: number } | undefined)?.rev ?? 0);
    const entry = { cell, value, updatedAt: now, rev };
    await notifyRealtime(env.REALTIME, id, {
      type: "cells",
      pageId: page.id,
      rev,
      cells: [entry],
      by: { userId: ctx.user.id, name: ctx.user.name },
      clientId,
    });
    return json({
      ...entry,
      pageId: page.id,
      conflict,
      previous: conflict && existing ? { value: existing.value, updatedAt: existing.updatedAt, rev: existing.rev } : null,
    });
  });
}
