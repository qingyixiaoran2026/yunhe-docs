import * as Y from "yjs";
import { DOCUMENT_MIME } from "./documents";
import { SHEET_MIME } from "./sheets";
import { versionText } from "../docs/version-utils";

export type SearchHit = {
  id: string;
  name: string;
  mime: string;
  snippet: string;
  updatedAt: string;
  location?: string;
  href: string;
};

function makeSnippet(text: string, query: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  const index = normalized.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return normalized.slice(0, 100);
  const start = Math.max(0, index - 36);
  const end = Math.min(normalized.length, index + query.length + 64);
  return (start > 0 ? "…" : "") + normalized.slice(start, end) + (end < normalized.length ? "…" : "");
}

const MAX_YJS_REPLAY_PAGES = 30;
const MAX_YJS_REPLAY_DOCS_PER_SEARCH = 30;

async function readStoredYjsText(db: D1Database, fileId: string): Promise<string> {
  const doc = new Y.Doc();
  let cursor = 0;
  let pages = 0;
  try {
    while (pages < MAX_YJS_REPLAY_PAGES) {
      pages += 1;
      const rows = await db
        .prepare("SELECT seq, payload FROM document_updates WHERE file_id = ? AND seq > ? ORDER BY seq LIMIT 100")
        .bind(fileId, cursor)
        .all<{ seq: number; payload: string }>();
      for (const row of rows.results) {
        try {
          Y.applyUpdate(doc, Uint8Array.from(atob(row.payload), (c) => c.charCodeAt(0)));
        } catch {
          // ignore malformed incremental update
        }
        cursor = row.seq;
      }
      if (rows.results.length < 100) break;
    }
    const render = (node: Y.XmlElement | Y.XmlText | Y.XmlHook): string => {
      if (node instanceof Y.XmlText) {
        return node
          .toDelta()
          .map((d: { insert: unknown }) => (typeof d.insert === "string" ? d.insert : ""))
          .join("");
      }
      if (node instanceof Y.XmlElement) {
        return (
          node.toArray().map(render).join("") +
          (node.nodeName === "hardBreak"
            ? "\n"
            : ["paragraph", "heading", "listItem", "blockquote", "tableRow"].includes(node.nodeName)
              ? "\n"
              : " ")
        );
      }
      return "";
    };
    return doc.getXmlFragment("default").toArray().map(render).join("");
  } finally {
    doc.destroy();
  }
}

export async function searchWorkspaceContent(db: D1Database, workspaceId: string, rawQuery: string): Promise<SearchHit[]> {
  const query = rawQuery.trim().slice(0, 80);
  if (!query) return [];
  const lowerQuery = query.toLowerCase();
  const like = "%" + query.replace(/[%_]/g, " ") + "%";

  const [documents, sheets, attachments] = await Promise.all([
    db
      .prepare(
        "SELECT f.id, f.name, f.mime, f.updated_at AS updatedAt, v.content AS versionContent, v.created_at AS versionCreatedAt FROM files f LEFT JOIN document_versions v ON v.id = (SELECT v2.id FROM document_versions v2 WHERE v2.file_id = f.id ORDER BY v2.created_at DESC, v2.rowid DESC LIMIT 1) WHERE f.workspace_id = ? AND f.trashed = 0 AND f.kind = 'file' AND f.mime = ? ORDER BY f.updated_at DESC LIMIT 120",
      )
      .bind(workspaceId, DOCUMENT_MIME)
      .all<{
        id: string;
        name: string;
        mime: string;
        updatedAt: string;
        versionContent: string | null;
        versionCreatedAt: string | null;
      }>(),
    db
      .prepare(
        "SELECT f.id, f.name, f.mime, f.updated_at AS updatedAt, sc.cell, sc.value FROM sheet_cells sc JOIN files f ON f.id = sc.file_id WHERE f.workspace_id = ? AND f.trashed = 0 AND f.kind = 'file' AND f.mime = ? AND sc.value LIKE ? ORDER BY f.updated_at DESC LIMIT 40",
      )
      .bind(workspaceId, SHEET_MIME, like)
      .all<{ id: string; name: string; mime: string; updatedAt: string; cell: string; value: string }>(),
    db
      .prepare(
        "SELECT f.id, f.name, f.mime, f.updated_at AS updatedAt, f.extracted_text AS text FROM files f WHERE f.workspace_id = ? AND f.trashed = 0 AND f.kind = 'file' AND f.extracted_text IS NOT NULL AND f.extracted_text != '' AND (f.extracted_text LIKE ? OR f.name LIKE ?) ORDER BY f.updated_at DESC LIMIT 20",
      )
      .bind(workspaceId, like, like)
      .all<{ id: string; name: string; mime: string; updatedAt: string; text: string }>(),
  ]);

  const results: SearchHit[] = [];

  let yjsReplays = 0;
  for (const row of documents.results) {
    let text = "";
    const versionIsFresh = Boolean(row.versionContent && row.versionCreatedAt && row.versionCreatedAt >= row.updatedAt);
    if (versionIsFresh && row.versionContent) {
      try {
        text = versionText(JSON.parse(row.versionContent));
      } catch {
        text = "";
      }
    }
    // 仅在缺失快照或快照落后于文件更新时间时回放 Yjs 增量，避免未命中搜索词触发全量 N+1 回放。
    if (!versionIsFresh) {
      if (yjsReplays < MAX_YJS_REPLAY_DOCS_PER_SEARCH) {
        yjsReplays += 1;
        const liveText = await readStoredYjsText(db, row.id);
        if (liveText) text = liveText;
      }
      if (!text && row.versionContent) {
        try {
          text = versionText(JSON.parse(row.versionContent));
        } catch {
          text = "";
        }
      }
    }
    const nameMatch = row.name.toLowerCase().includes(lowerQuery);
    const bodyMatch = text.toLowerCase().includes(lowerQuery);
    if (!nameMatch && !bodyMatch) continue;
    results.push({
      id: row.id,
      name: row.name,
      mime: row.mime,
      snippet: bodyMatch ? makeSnippet(text, query) : makeSnippet(text || row.name, query),
      updatedAt: row.updatedAt,
      href: "/docs/" + row.id,
    });
    if (results.length >= 25) break;
  }

  if (sheets.results.length > 0) {
    const sheetIds = [...new Set(sheets.results.map((r) => r.id))];
    const placeholders = sheetIds.map(() => "?").join(",");
    const pageRows = await db
      .prepare(`SELECT id, file_id AS fileId, name FROM sheet_pages WHERE file_id IN (${placeholders})`)
      .bind(...sheetIds)
      .all<{ id: string; fileId: string; name: string }>();
    const pageNames = new Map<string, string>();
    for (const p of pageRows.results) pageNames.set(p.fileId + ":" + p.id, p.name);

    for (const row of sheets.results) {
      if (results.length >= 35) break;
      const bang = row.cell.indexOf("!");
      const pageId = bang >= 0 ? row.cell.slice(0, bang) : row.id;
      const cellRef = bang >= 0 ? row.cell.slice(bang + 1) : row.cell;
      const pageName = pageNames.get(row.id + ":" + pageId) || (bang >= 0 ? "工作表" : "Sheet1");
      const location = pageName + " · " + cellRef;
      const href =
        pageId === row.id
          ? "/sheets/" + row.id
          : "/sheets/" + row.id + "?page=" + encodeURIComponent(pageId);
      results.push({
        id: row.id,
        name: row.name,
        mime: row.mime,
        snippet: pageName + "!" + cellRef + "：" + row.value.slice(0, 140),
        updatedAt: row.updatedAt,
        location,
        href,
      });
    }
  }

  for (const row of attachments.results) {
    if (results.length >= 45) break;
    const textMatch = row.text.toLowerCase().includes(lowerQuery);
    results.push({
      id: row.id,
      name: row.name,
      mime: row.mime,
      snippet: textMatch ? makeSnippet(row.text, query) : makeSnippet(row.text, query) || row.name,
      updatedAt: row.updatedAt,
      location: "附件正文",
      href: "/?file=" + row.id,
    });
  }

  return results;
}
