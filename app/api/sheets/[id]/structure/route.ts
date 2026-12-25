import { env } from "cloudflare:workers";
import { activity, api, body, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { cellPosition, columnLabel, SHEET_MAX_COLS, SHEET_MAX_ROWS, SHEET_MIME, SHEET_MIN_COLS, SHEET_MIN_ROWS, type SheetRow } from "@/app/server/sheets";
import { ensurePages, legacyPage, mergeFilter, pageCellKey, pageFilter, requirePage, stripPageCell } from "@/app/server/sheet-pages";
import { mapFormulaRefs } from "@/app/sheets/formula";
import { notifyRealtime } from "@/worker/realtime";

type Params = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";

type CellRow = {
  cell: string;
  value: string;
  bold: number;
  italic: number;
  color: string | null;
  background: string | null;
  align: string;
  number_format: string;
  border: number;
  rev: number;
  updated_at: string;
};

const ACTIONS = ["insertRow", "deleteRow", "insertCol", "deleteCol"] as const;
type StructureAction = (typeof ACTIONS)[number];
const ACTION_LABEL: Record<StructureAction, string> = {
  insertRow: "在表格中插入了行",
  deleteRow: "删除了表格行",
  insertCol: "在表格中插入了列",
  deleteCol: "删除了表格列",
};
const CELLS_PER_INSERT = 7; // 7 * 12 = 84 个绑定参数，低于 D1 单条 SQL 100 参数上限

export async function POST(request: Request, route: Params) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime !== SHEET_MIME) throw new HttpError(404, "表格不存在或你没有访问权限。");
    writable(ctx);
    const sheet = await ctx.db.prepare("SELECT cols, rows, rev, updated_at FROM sheets WHERE file_id = ?").bind(id).first<SheetRow>();
    if (!sheet) throw new HttpError(404, "表格不存在或你没有访问权限。");
    const input = await body(request);
    const action = input.action as StructureAction;
    if (!ACTIONS.includes(action)) throw new HttpError(400, "不支持的表格结构操作。");
    const pages = await ensurePages(ctx.db, id, sheet.cols, sheet.rows);
    const page = requirePage(pages, typeof input.pageId === "string" ? input.pageId : null);
    const rawIndex = Number(input.index);
    if (!Number.isInteger(rawIndex)) throw new HttpError(400, "请指定要插入或删除的行/列位置。");

    const isRow = action === "insertRow" || action === "deleteRow";
    const isInsert = action === "insertRow" || action === "insertCol";
    const dimension = isRow ? page.rows : page.cols;
    if ((isInsert && rawIndex < 1) || rawIndex > (isInsert ? dimension + 1 : dimension)) {
      throw new HttpError(400, "位置超出当前表格范围。");
    }
    if (action === "insertRow" && page.rows >= SHEET_MAX_ROWS) throw new HttpError(400, "最多支持 " + SHEET_MAX_ROWS + " 行。");
    if (action === "insertCol" && page.cols >= SHEET_MAX_COLS) throw new HttpError(400, "最多支持 " + SHEET_MAX_COLS + " 列。");
    if (action === "deleteRow" && page.rows <= SHEET_MIN_ROWS) throw new HttpError(400, "至少保留 " + SHEET_MIN_ROWS + " 行。");
    if (action === "deleteCol" && page.cols <= SHEET_MIN_COLS) throw new HttpError(400, "至少保留 " + SHEET_MIN_COLS + " 列。");

    const newCols = action === "insertCol" ? page.cols + 1 : action === "deleteCol" ? page.cols - 1 : page.cols;
    const newRows = action === "insertRow" ? page.rows + 1 : action === "deleteRow" ? page.rows - 1 : page.rows;
    const mapCol = (col: number): number | null => {
      if (action === "insertCol") return col >= rawIndex ? col + 1 : col;
      if (action === "deleteCol") return col === rawIndex ? null : col > rawIndex ? col - 1 : col;
      return col;
    };
    const mapRow = (row: number): number | null => {
      if (action === "insertRow") return row >= rawIndex ? row + 1 : row;
      if (action === "deleteRow") return row === rawIndex ? null : row > rawIndex ? row - 1 : row;
      return row;
    };

    const filter = pageFilter(id, page.id);
    const rows = await ctx.db
      .prepare(
        "SELECT cell, value, bold, italic, color, background, align, number_format, border, rev, updated_at FROM sheet_cells WHERE file_id = ? AND " +
          filter.where +
          " ORDER BY cell",
      )
      .bind(id, ...filter.args)
      .all<CellRow>();

    const nextCells: Array<{ key: string; value: string; row: CellRow }> = [];
    for (const row of rows.results) {
      const ref = stripPageCell(id, page.id, row.cell);
      if (!ref) continue;
      let position: { col: number; row: number };
      try {
        position = cellPosition(ref);
      } catch {
        continue;
      }
      const col = mapCol(position.col);
      const rowNumber = mapRow(position.row);
      if (col === null || rowNumber === null || col < 1 || col > newCols || rowNumber < 1 || rowNumber > newRows) continue;
      const value = row.value.startsWith("=")
        ? mapFormulaRefs(row.value, (refToken) => {
            const c = mapCol(refToken.col);
            const r = mapRow(refToken.row);
            return c === null || r === null ? null : { col: c, row: r };
          })
        : row.value;
      nextCells.push({ key: pageCellKey(id, page.id, columnLabel(col) + rowNumber), value, row });
    }

    const mFilter = mergeFilter(id, page.id);
    const mergeRows = await ctx.db
      .prepare("SELECT start_cell, end_cell FROM sheet_merges WHERE file_id = ? AND " + mFilter.where)
      .bind(id, ...mFilter.args)
      .all<{ start_cell: string; end_cell: string }>();
    const nextMerges: Array<{ start: string; end: string }> = [];
    for (const merge of mergeRows.results) {
      const startRef = stripPageCell(id, page.id, merge.start_cell);
      const endRef = stripPageCell(id, page.id, merge.end_cell);
      if (!startRef || !endRef) continue;
      let a: { col: number; row: number };
      let b: { col: number; row: number };
      try {
        a = cellPosition(startRef);
        b = cellPosition(endRef);
      } catch {
        continue;
      }
      const mapped = [
        { col: mapCol(Math.min(a.col, b.col)), row: mapRow(Math.min(a.row, b.row)) },
        { col: mapCol(Math.max(a.col, b.col)), row: mapRow(Math.max(a.row, b.row)) },
      ];
      if (mapped.some((item) => item.col === null || item.row === null)) continue;
      const corners = mapped as Array<{ col: number; row: number }>;
      const minCol = Math.min(...corners.map((item) => item.col));
      const maxCol = Math.max(...corners.map((item) => item.col));
      const minRow = Math.min(...corners.map((item) => item.row));
      const maxRow = Math.max(...corners.map((item) => item.row));
      if (minCol < 1 || minRow < 1 || maxCol > newCols || maxRow > newRows) continue;
      if (minCol === maxCol && minRow === maxRow) continue;
      nextMerges.push({
        start: pageCellKey(id, page.id, columnLabel(minCol) + minRow),
        end: pageCellKey(id, page.id, columnLabel(maxCol) + maxRow),
      });
    }

    const now = new Date().toISOString();
    const legacy = legacyPage(id, page.id);
    const statements: D1PreparedStatement[] = [
      ctx.db.prepare("DELETE FROM sheet_cells WHERE file_id = ? AND " + filter.where).bind(id, ...filter.args),
      ctx.db.prepare("DELETE FROM sheet_merges WHERE file_id = ? AND " + mFilter.where).bind(id, ...mFilter.args),
    ];
    for (let offset = 0; offset < nextMerges.length; offset += 20) {
      const chunk = nextMerges.slice(offset, offset + 20);
      statements.push(
        ctx.db
          .prepare("INSERT INTO sheet_merges (file_id, start_cell, end_cell, created_at) VALUES " + chunk.map(() => "(?, ?, ?, ?)").join(","))
          .bind(...chunk.flatMap((item) => [id, item.start, item.end, now])),
      );
    }
    for (let offset = 0; offset < nextCells.length; offset += CELLS_PER_INSERT) {
      const chunk = nextCells.slice(offset, offset + CELLS_PER_INSERT);
      statements.push(
        ctx.db
          .prepare(
            "INSERT INTO sheet_cells (file_id, cell, value, bold, italic, color, background, align, number_format, border, rev, updated_at) VALUES " +
              chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(","),
          )
          .bind(
            ...chunk.flatMap((item) => [
              id,
              item.key,
              item.value,
              item.row.bold,
              item.row.italic,
              item.row.color,
              item.row.background,
              item.row.align,
              item.row.number_format,
              item.row.border,
              item.row.rev,
              item.row.updated_at,
            ]),
          ),
      );
    }
    statements.push(
      ctx.db.prepare("UPDATE sheet_pages SET cols = ?, rows = ?, updated_at = ? WHERE id = ? AND file_id = ?").bind(newCols, newRows, now, page.id, id),
      ctx.db
        .prepare(
          "UPDATE sheets SET rev = rev + 1, updated_at = ?, cols = CASE WHEN ? THEN ? ELSE cols END, rows = CASE WHEN ? THEN ? ELSE rows END WHERE file_id = ? RETURNING rev",
        )
        .bind(now, legacy ? 1 : 0, newCols, legacy ? 1 : 0, newRows, id),
      ctx.db.prepare("UPDATE files SET updated_at = ?, version = version + 1 WHERE id = ? AND workspace_id = ?").bind(now, id, ctx.workspace.id),
      activity(ctx, ACTION_LABEL[action], file.name + " · " + page.name),
    );
    const results = await ctx.db.batch(statements);
    let rev = Number(sheet.rev ?? 0) + 1;
    for (const result of results) {
      const first = (result.results ?? [])[0] as { rev?: number } | undefined;
      if (first && typeof first.rev === "number") rev = first.rev;
    }
    await notifyRealtime(env.REALTIME, id, { type: "changed", at: Date.now() });
    return json({ pageId: page.id, cols: newCols, rows: newRows, rev, updatedAt: now });
  });
}
