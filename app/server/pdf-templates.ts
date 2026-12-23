import { DOCUMENT_MIME } from "./documents";
import { renderStoredDocumentHtmlAsyncImages } from "./document-html";
import { cellPosition, columnLabel, type SheetNumberFormat, type SheetRow } from "./sheets";
import { ensurePages, mergeFilter, pageCellKey, pageFilter, pickPage, stripPageCell } from "./sheet-pages";
import { displayValue, formatCellDisplay, type FormulaCache, type FormulaLookup } from "../sheets/formula";
import { chunkArray } from "./sql-chunks";

type Bucket = { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> };
export type PdfHtml = { html: string; title: string; landscape: boolean };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}

const BASE_CSS = "*{box-sizing:border-box}body{font-family:'Microsoft YaHei','Noto Sans SC','PingFang SC',sans-serif;margin:0;color:#26352d}";

export async function buildDocumentPdfHtml(db: D1Database, bucket: Bucket, fileId: string): Promise<PdfHtml> {
  const file = await db.prepare("SELECT name, mime FROM files WHERE id = ?").bind(fileId).first<{ name: string; mime: string }>();
  if (!file || file.mime !== DOCUMENT_MIME) throw new Error("文档不存在。");

  const rendered = await renderStoredDocumentHtmlAsyncImages(db, fileId, async (sources) => {
    const referencedIds = new Set<string>();
    for (const src of sources) {
      const match = /^\/api\/documents\/[^/]+\/images\/([0-9a-f-]{36})$/i.exec(src);
      if (match) referencedIds.add(match[1]);
    }
    const imageMap = new Map<string, string>();
    if (referencedIds.size > 0) {
      const ids = [...referencedIds];
      const allImages: { id: string; object_key: string; mime: string }[] = [];
      for (const batch of chunkArray(ids, 50)) {
        const placeholders = batch.map(() => "?").join(",");
        const images = await db
          .prepare(`SELECT id, object_key, mime FROM document_images WHERE file_id = ? AND id IN (${placeholders})`)
          .bind(fileId, ...batch)
          .all<{ id: string; object_key: string; mime: string }>();
        allImages.push(...images.results);
      }
      for (const image of allImages) {
        try {
          const object = await bucket.get(image.object_key);
          if (!object) continue;
          const bytes = new Uint8Array(await object.arrayBuffer());
          let binary = "";
          for (let index = 0; index < bytes.length; index += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
          }
          imageMap.set(image.id, "data:" + image.mime + ";base64," + btoa(binary));
        } catch {
          // 图片读取失败不影响文字导出
        }
      }
    }
    return (src: string) => {
      const match = /^\/api\/documents\/[^/]+\/images\/([0-9a-f-]{36})$/i.exec(src);
      return match ? imageMap.get(match[1]) || null : null;
    };
  });

  const body = rendered.html || "<p>（空白文档）</p>";
  return {
    title: rendered.title || file.name,
    landscape: false,
    html:
      "<!doctype html><html><head><meta charset=utf-8><style>" +
      BASE_CSS +
      ".paper{max-width:760px;margin:0 auto;padding:8mm 12mm}h1{font-size:22pt;line-height:1.35;margin:0 0 12pt;color:#1f3a2e}" +
      ".meta{font-size:8.5pt;color:#7e9185;border-bottom:1px solid #e3eee7;padding-bottom:8pt;margin-bottom:16pt}h2{font-size:15pt;margin:18pt 0 8pt}h3{font-size:12.5pt;margin:14pt 0 6pt}p{margin:0 0 8pt}blockquote{border-left:3px solid #b9d8c8;background:#f5f9f6;margin:10pt 0;padding:8pt 12pt;color:#54685c}ul,ol{padding-left:1.4em;margin:0 0 10pt}table{border-collapse:collapse;width:100%;margin:10pt 0}th,td{border:1px solid #d8e5dd;padding:5pt 6pt;vertical-align:top;font-size:9pt}th{background:#eff7f2}img{max-width:100%;height:auto;display:block;margin:8pt auto}@page{size:A4 portrait;margin:12mm}" +
      "</style></head><body><div class=paper><h1>" +
      escapeHtml(rendered.title || file.name) +
      "</h1><div class=meta>云合文档 · 导出时间 " +
      new Date().toLocaleString("zh-CN") +
      "</div>" +
      body +
      "</div></body></html>",
  };
}

export async function buildSheetPdfHtml(db: D1Database, fileId: string, pageId?: string | null): Promise<PdfHtml> {
  const sheet = await db.prepare("SELECT name, mime FROM files WHERE id = ?").bind(fileId).first<{ name: string; mime: string }>();
  if (!sheet) throw new Error("表格不存在。");
  const meta = await db.prepare("SELECT cols, rows FROM sheets WHERE file_id = ?").bind(fileId).first<SheetRow>();
  if (!meta) throw new Error("表格不存在。");
  const pages = await ensurePages(db, fileId, meta.cols, meta.rows);
  const page = pickPage(pages, pageId);
  const cellFilter = pageFilter(fileId, page.id);
  const mFilter = mergeFilter(fileId, page.id);

  const rows = await db
    .prepare(
      "SELECT cell, value, bold, italic, color, background, align, number_format, border FROM sheet_cells WHERE file_id = ? AND " +
        cellFilter.where +
        " ORDER BY cell",
    )
    .bind(fileId, ...cellFilter.args)
    .all<{
      cell: string;
      value: string;
      bold: number;
      italic: number;
      color: string | null;
      background: string | null;
      align: string;
      number_format: string;
      border: number;
    }>();

  const cells = new Map(rows.results.map((cell) => [stripPageCell(fileId, page.id, cell.cell) || cell.cell, cell]));
  // 跨工作表公式：一次性读取本表格全部工作表的单元格，按工作表名解析 "Sheet2!A1" 引用
  const allValues = new Map<string, string>();
  const everyCell = await db.prepare("SELECT cell, value FROM sheet_cells WHERE file_id = ?").bind(fileId).all<{ cell: string; value: string }>();
  for (const row of everyCell.results) allValues.set(row.cell, row.value);
  const pageByName = new Map(pages.map((item) => [item.name.trim().toLowerCase(), item]));
  const lookup: FormulaLookup = (ref: string) => {
    const bang = ref.lastIndexOf("!");
    if (bang < 0) return cells.get(ref)?.value;
    const sheetName = ref.slice(0, bang).trim().toLowerCase();
    const cellRef = ref.slice(bang + 1);
    const target = pageByName.get(sheetName);
    if (!target) return "#REF!";
    if (target.id === page.id) return cells.get(cellRef)?.value;
    return allValues.get(pageCellKey(fileId, target.id, cellRef));
  };
  const formulaCache: FormulaCache = new Map();

  const mergeRows = await db
    .prepare("SELECT start_cell, end_cell FROM sheet_merges WHERE file_id = ? AND " + mFilter.where)
    .bind(fileId, ...mFilter.args)
    .all<{ start_cell: string; end_cell: string }>();

  const mergeStarts = new Map<string, { colspan: number; rowspan: number }>();
  const covered = new Set<string>();
  for (const m of mergeRows.results) {
    const startRef = stripPageCell(fileId, page.id, m.start_cell);
    const endRef = stripPageCell(fileId, page.id, m.end_cell);
    if (!startRef || !endRef) continue;
    try {
      const a = cellPosition(startRef);
      const b = cellPosition(endRef);
      const sc = Math.min(a.col, b.col);
      const ec = Math.max(a.col, b.col);
      const sr = Math.min(a.row, b.row);
      const er = Math.max(a.row, b.row);
      if (ec > page.cols || er > page.rows) continue;
      const topLeft = columnLabel(sc) + sr;
      mergeStarts.set(topLeft, { colspan: ec - sc + 1, rowspan: er - sr + 1 });
      for (let r = sr; r <= er; r += 1) {
        for (let c = sc; c <= ec; c += 1) {
          const ref = columnLabel(c) + r;
          if (ref !== topLeft) covered.add(ref);
        }
      }
    } catch {
      // ignore invalid stored merge ranges
    }
  }

  const head =
    "<tr><th class=corner></th>" +
    Array.from({ length: page.cols }, (_, col) => "<th>" + columnLabel(col + 1) + "</th>").join("") +
    "</tr>";
  const body = Array.from({ length: page.rows }, (_, row) => {
    const tds: string[] = [];
    for (let col = 0; col < page.cols; col += 1) {
      const ref = columnLabel(col + 1) + (row + 1);
      if (covered.has(ref)) continue;
      const cell = cells.get(ref);
      const raw = cell?.value ?? "";
      const evaluated = displayValue(ref, raw, lookup, formulaCache, page.name);
      const numFmt = (["general", "number", "percent", "currency"].includes(cell?.number_format || "")
        ? cell?.number_format
        : "general") as SheetNumberFormat;
      const shown = formatCellDisplay(evaluated, numFmt);
      const span = mergeStarts.get(ref);
      const spanAttrs =
        (span && span.colspan > 1 ? ' colspan="' + span.colspan + '"' : "") +
        (span && span.rowspan > 1 ? ' rowspan="' + span.rowspan + '"' : "");
      const style = [
        cell?.bold ? "font-weight:700" : "",
        cell?.italic ? "font-style:italic" : "",
        cell?.color ? "color:" + cell.color : "",
        cell?.background ? "background:" + cell.background : "",
        cell?.align ? "text-align:" + cell.align : "",
        cell?.border ? "border:1px solid #7a9a88" : "",
      ]
        .filter(Boolean)
        .join(";");
      tds.push("<td" + spanAttrs + (style ? ' style="' + style + '"' : "") + ">" + escapeHtml(shown) + "</td>");
    }
    return "<tr><th>" + (row + 1) + "</th>" + tds.join("") + "</tr>";
  });

  return {
    title: sheet.name + " · " + page.name,
    landscape: true,
    html:
      "<!doctype html><html><head><meta charset=utf-8><style>" +
      BASE_CSS +
      "h1{font-size:18px;margin:0 0 10px;color:#1f3a2e}.meta{font-size:9px;color:#718276;margin-bottom:12px}table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:8px}th,td{border:1px solid #d7e3dc;height:22px;padding:2px 4px;overflow:hidden;vertical-align:middle;word-break:break-all}th{background:#eef6f1;color:#386b53;font-weight:600;text-align:center}.corner{width:28px}@page{size:A4 landscape;margin:10mm}" +
      "</style></head><body><h1>" +
      escapeHtml(sheet.name) +
      " · " +
      escapeHtml(page.name) +
      "</h1><div class=meta>云合文档 · " +
      page.cols +
      " 列 × " +
      page.rows +
      " 行 · 导出时间 " +
      new Date().toLocaleString("zh-CN") +
      "</div><table><thead>" +
      head +
      "</thead><tbody>" +
      body.join("") +
      "</tbody></table></body></html>",
  };
}
