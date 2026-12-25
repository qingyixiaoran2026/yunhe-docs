import { HttpError } from "./store";

// 在线表格：文件行使用独立 MIME，表格数据存放在 sheets / sheet_cells。
export const SHEET_MIME = "application/vnd.yunhe.sheet";
export const SHEET_DEFAULT_COLS = 12;
export const SHEET_DEFAULT_ROWS = 30;
export const SHEET_MIN_COLS = 4;
export const SHEET_MAX_COLS = 52;
export const SHEET_MIN_ROWS = 5;
export const SHEET_MAX_ROWS = 1000;
export const SHEET_VALUE_LIMIT = 4000;

// 单元格编号：A1–AZ1000（列 A–AZ，行 1–1000）。
const CELL_PATTERN = /^([A-Z]{1,2})([1-9]|[1-9][0-9]|[1-9][0-9]{2}|1000)$/;

export function columnIndex(label: string): number {
  let index = 0;
  for (const char of label) index = index * 26 + char.charCodeAt(0) - 64;
  return index;
}

export function validCell(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "单元格编号无效。");
  const cell = value.trim().toUpperCase();
  if (!CELL_PATTERN.test(cell)) throw new HttpError(400, "单元格编号无效，应为 A1–AZ1000。");
  return cell;
}

export function cellPosition(cell: string): { col: number; row: number } {
  const match = CELL_PATTERN.exec(cell);
  if (!match) throw new HttpError(400, "单元格编号无效，应为 A1–AZ1000。");
  return { col: columnIndex(match[1]), row: Number(match[2]) };
}

export function assertCellInsideSheet(cell: string, cols: number, rows: number): void {
  const { col, row } = cellPosition(cell);
  if (col > cols || row > rows) throw new HttpError(400, `单元格 ${cell} 超出当前表格范围（${cols} 列 × ${rows} 行）。`);
}

export function validSheetValue(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "单元格内容必须是文本。");
  if (value.length > SHEET_VALUE_LIMIT) throw new HttpError(400, `单元格内容不能超过 ${SHEET_VALUE_LIMIT} 个字符。`);
  return value;
}

function dimension(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${label}须为 ${min}–${max} 之间的整数。`);
  }
  return value;
}

export function validCols(value: unknown): number {
  return dimension(value, SHEET_MIN_COLS, SHEET_MAX_COLS, "列数");
}

export function validRows(value: unknown): number {
  return dimension(value, SHEET_MIN_ROWS, SHEET_MAX_ROWS, "行数");
}

export type SheetRow = { cols: number; rows: number; updated_at: string; rev?: number };

// 浏览器标签页级别的协作标识（与文档 presence 使用相同的 UUID 形式）。
export function validClientId(value: unknown): string | null {
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) return null;
  return value;
}

// 可选乐观并发令牌：客户端提交写入时带上它所看到的单元格版本号。
export function optionalBaseRev(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000_000) {
    throw new HttpError(400, "baseRev 无效。");
  }
  return value;
}

export type SheetNumberFormat = "general" | "number" | "percent" | "currency";
export type SheetStyle = { bold?: boolean; italic?: boolean; color?: string | null; background?: string | null; align?: "left" | "center" | "right"; numberFormat?: SheetNumberFormat; border?: boolean };
export type SheetRange = { start: string; end: string; startCol: number; startRow: number; endCol: number; endRow: number; cells: string[] };

export function columnLabel(index: number): string {
  let label = "";
  let value = index;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export function validStyleColor(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !COLOR_PATTERN.test(value.trim())) throw new HttpError(400, label + "须为 #RRGGBB 颜色，或留空清除。");
  return value.trim().toLowerCase();
}

export function validStyle(input: Record<string, unknown>): SheetStyle {
  const style: SheetStyle = {};
  if ("bold" in input) {
    if (typeof input.bold !== "boolean") throw new HttpError(400, "加粗值无效。");
    style.bold = input.bold;
  }
  if ("italic" in input) {
    if (typeof input.italic !== "boolean") throw new HttpError(400, "斜体值无效。");
    style.italic = input.italic;
  }
  if ("color" in input) style.color = validStyleColor(input.color, "文字颜色");
  if ("background" in input) style.background = validStyleColor(input.background, "填充颜色");
  if ("align" in input) {
    if (input.align !== "left" && input.align !== "center" && input.align !== "right") throw new HttpError(400, "对齐方式无效。");
    style.align = input.align;
  }
  if ("numberFormat" in input) {
    if (!["general", "number", "percent", "currency"].includes(String(input.numberFormat))) throw new HttpError(400, "数字格式无效。");
    style.numberFormat = input.numberFormat as SheetNumberFormat;
  }
  if ("border" in input) {
    if (typeof input.border !== "boolean") throw new HttpError(400, "边框值无效。");
    style.border = input.border;
  }
  if (!Object.keys(style).length) throw new HttpError(400, "没有需要更新的格式。");
  return style;
}

// 把 A1 / B3 这类两个角转换成规范化矩形区域；列/行顺序可颠倒。
export function validRange(startRaw: unknown, endRaw: unknown, cols: number, rows: number, maxCells = 500): SheetRange {
  const start = validCell(startRaw);
  const end = validCell(endRaw);
  const a = cellPosition(start), b = cellPosition(end);
  const startCol = Math.min(a.col, b.col), endCol = Math.max(a.col, b.col);
  const startRow = Math.min(a.row, b.row), endRow = Math.max(a.row, b.row);
  if (endCol > cols || endRow > rows) throw new HttpError(400, "合并/格式区域超出当前表格范围。");
  const total = (endCol - startCol + 1) * (endRow - startRow + 1);
  if (total > maxCells) throw new HttpError(400, "一次最多处理 " + maxCells + " 个单元格。");
  const cells: string[] = [];
  for (let row = startRow; row <= endRow; row += 1) {
    for (let col = startCol; col <= endCol; col += 1) cells.push(columnLabel(col) + row);
  }
  return { start: columnLabel(startCol) + startRow, end: columnLabel(endCol) + endRow, startCol, startRow, endCol, endRow, cells };
}
