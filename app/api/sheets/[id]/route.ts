import { env } from "cloudflare:workers";
import {
  activity,
  api,
  body,
  context,
  getFile,
  HttpError,
  json,
  mutation,
  RouteParams,
  uniqueName,
  validName,
  writable,
} from "@/app/server/store";
import {
  SHEET_MIME,
  validCols,
  validRows,
  type SheetRow,
} from "@/app/server/sheets";
import {
  ensurePages,
  legacyPage,
  mergeFilter,
  pageFilter,
  pageFromQuery,
  pickPage,
  pruneOutOfBoundsMergesStatements,
  requirePage,
  stripPageCell,
  validPageDims,
  type SheetPage,
} from "@/app/server/sheet-pages";
import { notifyRealtime } from "@/worker/realtime";
import {
  parseConditionalRules,
  parseValidationRules,
} from "@/app/sheets/sheet-rules";
import { parseCharts } from "@/app/sheets/sheet-charts";
import { parsePivot } from "@/app/sheets/sheet-pivot";
import { sheetPresence } from "@/app/server/sheet-presence";
export const dynamic = "force-dynamic";

async function sheetMeta(ctx: Awaited<ReturnType<typeof context>>, id: string) {
  const sheet = await ctx.db
    .prepare("SELECT cols, rows, rev, updated_at FROM sheets WHERE file_id = ?")
    .bind(id)
    .first<SheetRow>();
  if (!sheet) throw new HttpError(404, "表格不存在或你没有访问权限。");
  return sheet;
}

function pageView(pages: SheetPage[]) {
  return pages.map((page) => ({
    id: page.id,
    name: page.name,
    cols: page.cols,
    rows: page.rows,
  }));
}

export async function GET(request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME)
      throw new HttpError(404, "表格不存在或你没有访问权限。");
    const sheet = await sheetMeta(ctx, id);
    const pages = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    const page = pickPage(pages, pageFromQuery(request));
    const ruleRow = await ctx.db
      .prepare(
        "SELECT conditional, validations, charts, pivot FROM sheet_pages WHERE id = ? AND file_id = ?"
      )
      .bind(page.id, id)
      .first<{
        conditional: string;
        validations: string;
        charts: string;
        pivot: string;
      }>();
    const filter = pageFilter(id, page.id);
    const mergeWhere = mergeFilter(id, page.id);
    const [cells, merges, presence] = await Promise.all([
      ctx.db
        .prepare(
          "SELECT cell, value, bold, italic, color, background, align, number_format AS numberFormat, border, rev, updated_at AS updatedAt FROM sheet_cells WHERE file_id = ? AND " +
            filter.where +
            " ORDER BY cell"
        )
        .bind(id, ...filter.args)
        .all<{
          cell: string;
          value: string;
          bold: number;
          italic: number;
          color: string | null;
          background: string | null;
          align: string;
          numberFormat: string;
          border: number;
          rev: number;
          updatedAt: string;
        }>(),
      ctx.db
        .prepare(
          "SELECT start_cell AS start, end_cell AS end FROM sheet_merges WHERE file_id = ? AND " +
            mergeWhere.where +
            " ORDER BY start_cell"
        )
        .bind(id, ...mergeWhere.args)
        .all<{ start: string; end: string }>(),
      sheetPresence(ctx, id),
    ]);
    const clean = (key: string) => stripPageCell(id, page.id, key) || key;
    return json({
      sheet: {
        id: file.id,
        name: file.name,
        spaceId: ctx.workspace.id,
        cols: page.cols,
        rows: page.rows,
        rev: Number(sheet.rev ?? 0),
        updatedAt: sheet.updated_at,
        role: ctx.workspace.role,
        pageId: page.id,
        pageName: page.name,
        pages: pageView(pages),
      },
      cells: cells.results.map((cell) => ({
        ...cell,
        cell: clean(cell.cell),
        rev: Number(cell.rev ?? 0),
        bold: Boolean(cell.bold),
        italic: Boolean(cell.italic),
        border: Boolean(cell.border),
        numberFormat: cell.numberFormat || "general",
      })),
      merges: merges.results.map((merge) => ({
        start: clean(merge.start),
        end: clean(merge.end),
      })),
      conditional: parseConditionalRules(ruleRow?.conditional),
      validations: parseValidationRules(ruleRow?.validations),
      charts: parseCharts(ruleRow?.charts),
      pivot: parsePivot(ruleRow?.pivot),
      presence,
      selfUserId: ctx.user.id,
    });
  });
}

export async function PATCH(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME)
      throw new HttpError(404, "表格不存在或你没有访问权限。");
    writable(ctx);
    const input = await body(request);
    const keys = Object.keys(input);
    if (
      !keys.length ||
      keys.some((key) => !["name", "cols", "rows"].includes(key))
    )
      throw new HttpError(400, "未提供有效的表格操作。");
    const sheet = await sheetMeta(ctx, id);
    const pages = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    const page = requirePage(pages, pageFromQuery(request));
    const now = new Date().toISOString();
    const name = "name" in input ? validName(input.name) : file.name;
    const cols = "cols" in input ? validCols(input.cols) : page.cols;
    const rows = "rows" in input ? validRows(input.rows) : page.rows;
    const dims = validPageDims(cols, rows);
    if (name !== file.name) await uniqueName(ctx, name, file.parent_id, id);
    const staleMerges = await pruneOutOfBoundsMergesStatements(
      ctx.db,
      id,
      page.id,
      dims.cols,
      dims.rows
    );
    const changes: D1PreparedStatement[] = [
      ctx.db
        .prepare(
          "UPDATE files SET name = ?, updated_at = ?, version = version + 1 WHERE id = ? AND workspace_id = ?"
        )
        .bind(name, now, id, ctx.workspace.id),
      ctx.db
        .prepare(
          "UPDATE sheet_pages SET cols = ?, rows = ?, updated_at = ? WHERE id = ? AND file_id = ?"
        )
        .bind(dims.cols, dims.rows, now, page.id, id),
      ctx.db
        .prepare("UPDATE sheets SET updated_at = ? WHERE file_id = ?")
        .bind(now, id),
      ...staleMerges,
    ];
    if (legacyPage(id, page.id))
      changes.push(
        ctx.db
          .prepare("UPDATE sheets SET cols = ?, rows = ? WHERE file_id = ?")
          .bind(dims.cols, dims.rows, id)
      );
    if (name !== file.name)
      changes.push(activity(ctx, "重命名了表格", file.name + " → " + name));
    await ctx.db.batch(changes);
    await notifyRealtime(env.REALTIME, id);
    const next = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    return json({
      sheet: {
        id,
        name,
        cols: dims.cols,
        rows: dims.rows,
        updatedAt: now,
        role: ctx.workspace.role,
        pageId: page.id,
        pageName: page.name,
        pages: pageView(next),
      },
    });
  });
}
