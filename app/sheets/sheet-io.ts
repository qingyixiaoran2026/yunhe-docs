import { readSheet } from "read-excel-file/browser";
import writeXlsxFile, { type Row } from "write-excel-file/browser";
import { cellName, displayValue, type FormulaCache, type FormulaLookup } from "./formula";

type CellLike = { value: string } | undefined;
type CellMap = Record<string, CellLike>;

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFilename(name: string) {
  return (name || "表格").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 80) || "表格";
}

function sheetMatrix(cols: number, rows: number, cells: CellMap, lookupOverride?: FormulaLookup): string[][] {
  const lookup: FormulaLookup = lookupOverride ?? ((cell: string) => cells[cell]?.value);
  const cache: FormulaCache = new Map();
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: cols }, (_, col) => {
      const cell = cellName(col, row);
      const raw = cells[cell]?.value ?? "";
      return raw.startsWith("=") ? displayValue(cell, raw, lookup, cache) : raw;
    }),
  );
}

function escapeCsvCell(value: string) {
  return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
}

export function parseCsvMatrix(rawText: string, maxRows = 1000, maxCols = 52): string[][] {
  const text = rawText.replace(/^\ufeff/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const pushCell = () => {
    if (row.length < maxCols) row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushCell();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      pushCell();
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      pushRow();
      if (rows.length >= maxRows) return rows;
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    pushRow();
  }
  return rows;
}

export async function downloadSheetExcel(name: string, cols: number, rows: number, cells: CellMap, lookup?: FormulaLookup) {
  const matrix: Row[] = sheetMatrix(cols, rows, cells, lookup).map((line) =>
    line.map((text) => (text ? text : null)),
  );
  const blob = await writeXlsxFile(matrix, { sheet: "Sheet1" }).toBlob();
  download(blob, safeFilename(name) + ".xlsx");
}

export function downloadSheetCsv(name: string, cols: number, rows: number, cells: CellMap, lookup?: FormulaLookup) {
  const csv = sheetMatrix(cols, rows, cells, lookup)
    .map((line) => line.map(escapeCsvCell).join(","))
    .join("\n");
  download(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), safeFilename(name) + ".csv");
}

export type ParsedSheet = { rows: number; cols: number; cells: { cell: string; value: string }[] };

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value);
}

export async function parseSheetFile(file: File): Promise<ParsedSheet> {
  const lowerName = (file.name || "").toLowerCase();
  if (lowerName.endsWith(".xls")) {
    throw new Error("暂不支持旧版 .xls 格式，请先在 Excel 或 WPS 中另存为 .xlsx 或 .csv 后导入。");
  }
  const isCsv = lowerName.endsWith(".csv") || (file.type || "").toLowerCase().includes("csv");
  const aoa: unknown[][] = isCsv
    ? parseCsvMatrix(await file.text(), 1000, 52)
    : await readSheet(file);
  if (!aoa.length) throw new Error("文件里没有可读取的表格数据。");

  const cells: { cell: string; value: string }[] = [];
  let maxCol = 0;
  aoa.forEach((row, rowIndex) => {
    if (rowIndex >= 1000 || !Array.isArray(row)) return;
    row.forEach((value, colIndex) => {
      if (colIndex >= 52) return;
      const text = formatCellValue(value);
      if (!text) return;
      cells.push({ cell: cellName(colIndex, rowIndex), value: text.slice(0, 4000) });
      maxCol = Math.max(maxCol, colIndex + 1);
    });
  });
  const rows = Math.min(1000, Math.max(5, aoa.length));
  const cols = Math.min(52, Math.max(4, maxCol));
  if (!cells.length) throw new Error("这张表里没有可导入的内容。");
  return { rows, cols, cells };
}
