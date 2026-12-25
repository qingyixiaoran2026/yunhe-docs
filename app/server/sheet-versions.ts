import { HttpError } from "./store";

// 表格版本快照：整张表（所有工作表、单元格、合并区域与规则配置）的完整 JSON。
export type SheetSnapshotPage = {
  id: string;
  name: string;
  position: number;
  cols: number;
  rows: number;
  conditional: string;
  validations: string;
  charts: string;
  pivot: string;
};

export type SheetSnapshotCell = {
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

export type SheetSnapshotMerge = { start_cell: string; end_cell: string; created_at: string };

export type SheetSnapshot = {
  version: 1;
  pages: SheetSnapshotPage[];
  cells: SheetSnapshotCell[];
  merges: SheetSnapshotMerge[];
};

export const SHEET_VERSION_KEEP = 40;
export const SHEET_VERSION_MAX_CHARS = 900_000;

export async function buildSheetSnapshot(db: D1Database, fileId: string): Promise<SheetSnapshot> {
  const [pages, cells, merges] = await Promise.all([
    db
      .prepare("SELECT id, name, position, cols, rows, conditional, validations, charts, pivot FROM sheet_pages WHERE file_id = ? ORDER BY position, rowid")
      .bind(fileId)
      .all<SheetSnapshotPage>(),
    db
      .prepare("SELECT cell, value, bold, italic, color, background, align, number_format, border, rev, updated_at FROM sheet_cells WHERE file_id = ? ORDER BY cell")
      .bind(fileId)
      .all<SheetSnapshotCell>(),
    db.prepare("SELECT start_cell, end_cell, created_at FROM sheet_merges WHERE file_id = ? ORDER BY start_cell").bind(fileId).all<SheetSnapshotMerge>(),
  ]);
  return { version: 1, pages: pages.results, cells: cells.results, merges: merges.results };
}

export function sheetSnapshotSummary(snapshot: SheetSnapshot): string {
  const parts: string[] = [];
  for (const cell of snapshot.cells) {
    const value = String(cell.value ?? "").trim();
    if (!value) continue;
    parts.push(value.slice(0, 24));
    if (parts.length >= 6) break;
  }
  const text = parts.join(" | ");
  return text ? text.slice(0, 110) : "（空白表格）";
}

export function parseSheetSnapshot(raw: string): SheetSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "版本内容已损坏，无法恢复。");
  }
  const snapshot = parsed as Partial<SheetSnapshot> | null;
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.pages) || !Array.isArray(snapshot.cells) || !Array.isArray(snapshot.merges)) {
    throw new HttpError(400, "版本内容已损坏，无法恢复。");
  }
  if (!snapshot.pages.length || !snapshot.pages.every((page) => page && typeof page.id === "string" && typeof page.name === "string")) {
    throw new HttpError(400, "版本内容已损坏，无法恢复。");
  }
  return snapshot as SheetSnapshot;
}

const CELLS_PER_INSERT = 7;
const PAGES_PER_INSERT = 8;
const MERGES_PER_INSERT = 20;

// 恢复快照：删除当前工作簿内容后按快照重建（放在同一 batch 中保证原子性）。
export function restoreSnapshotStatements(db: D1Database, fileId: string, snapshot: SheetSnapshot): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [
    db.prepare("DELETE FROM sheet_cells WHERE file_id = ?").bind(fileId),
    db.prepare("DELETE FROM sheet_merges WHERE file_id = ?").bind(fileId),
    db.prepare("DELETE FROM sheet_pages WHERE file_id = ?").bind(fileId),
  ];
  for (let offset = 0; offset < snapshot.pages.length; offset += PAGES_PER_INSERT) {
    const chunk = snapshot.pages.slice(offset, offset + PAGES_PER_INSERT);
    statements.push(
      db
        .prepare(
          "INSERT INTO sheet_pages (id, file_id, name, position, cols, rows, conditional, validations, charts, pivot, updated_at) VALUES " +
            chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(","),
        )
        .bind(
          ...chunk.flatMap((page) => [
            page.id,
            fileId,
            page.name,
            page.position,
            page.cols,
            page.rows,
            page.conditional ?? "[]",
            page.validations ?? "[]",
            page.charts ?? "[]",
            page.pivot ?? "",
            new Date().toISOString(),
          ]),
        ),
    );
  }
  for (let offset = 0; offset < snapshot.merges.length; offset += MERGES_PER_INSERT) {
    const chunk = snapshot.merges.slice(offset, offset + MERGES_PER_INSERT);
    statements.push(
      db
        .prepare("INSERT INTO sheet_merges (file_id, start_cell, end_cell, created_at) VALUES " + chunk.map(() => "(?, ?, ?, ?)").join(","))
        .bind(...chunk.flatMap((merge) => [fileId, merge.start_cell, merge.end_cell, merge.created_at || new Date().toISOString()])),
    );
  }
  for (let offset = 0; offset < snapshot.cells.length; offset += CELLS_PER_INSERT) {
    const chunk = snapshot.cells.slice(offset, offset + CELLS_PER_INSERT);
    statements.push(
      db
        .prepare(
          "INSERT INTO sheet_cells (file_id, cell, value, bold, italic, color, background, align, number_format, border, rev, updated_at) VALUES " +
            chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(","),
        )
        .bind(
          ...chunk.flatMap((cell) => [
            fileId,
            cell.cell,
            cell.value,
            cell.bold,
            cell.italic,
            cell.color,
            cell.background,
            cell.align,
            cell.number_format,
            cell.border,
            cell.rev,
            cell.updated_at,
          ]),
        ),
    );
  }
  return statements;
}

export function validVersionLabel(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new HttpError(400, "版本名称无效。");
  const label = value.trim();
  if (label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) throw new HttpError(400, "版本名称最多 80 个字符。");
  return label || null;
}
