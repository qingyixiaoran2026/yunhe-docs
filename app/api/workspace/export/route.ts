import { api, context, optionalSpaceId, owner } from "@/app/server/store";
import { DOCUMENT_MIME } from "@/app/server/documents";
import { renderStoredDocumentHtml } from "@/app/server/document-html";
import { cellPosition, SHEET_MIME, validCell } from "@/app/server/sheets";
import { createStoredZip } from "@/app/server/zip";

export const dynamic = "force-dynamic";

const MAX_ATTACHMENT_TOTAL = 32 * 1024 * 1024;
const MAX_SINGLE_ATTACHMENT = 12 * 1024 * 1024;
const encoder = new TextEncoder();

type ExportFile = {
  id: string;
  parentId: string | null;
  name: string;
  kind: string;
  mime: string;
  size: number;
  objectKey: string | null;
  updatedAt: string;
};

function safeName(value: string) {
  const cleaned = value
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\.+$/g, "")
    .trim();
  return (cleaned || "未命名").slice(0, 120);
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
}

function htmlDocument(title: string, body: string) {
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>" +
    title.replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        }[char]!)
    ) +
    "</title><style>body{max-width:880px;margin:40px auto;padding:0 24px;font:16px/1.8 system-ui,'Microsoft YaHei',sans-serif;color:#1f2329}img{max-width:100%}table{border-collapse:collapse;width:100%}td,th{border:1px solid #dfe3e8;padding:6px 8px}</style></head><body>" +
    body +
    "</body></html>"
  );
}

export async function GET(request: Request) {
  return api(async () => {
    const url = new URL(request.url);
    const ctx = await context(
      undefined,
      optionalSpaceId(url.searchParams.get("spaceId"))
    );
    owner(ctx);
    const rows = await ctx.db
      .prepare(
        "SELECT id, parent_id AS parentId, name, kind, mime, size, object_key AS objectKey, updated_at AS updatedAt FROM files WHERE workspace_id = ? AND trashed = 0 ORDER BY kind DESC, parent_id, name COLLATE NOCASE LIMIT 2000"
      )
      .bind(ctx.workspace.id)
      .all<ExportFile>();
    const all = rows.results;
    const byId = new Map(all.map((file) => [file.id, file]));
    const pathFor = (file: ExportFile) => {
      const parts = [safeName(file.name)];
      const seen = new Set<string>([file.id]);
      let parent = file.parentId;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        const folder = byId.get(parent);
        if (!folder) break;
        parts.unshift(safeName(folder.name));
        parent = folder.parentId;
      }
      return parts.join("/");
    };
    const usedNames = new Set<string>();
    const uniqueName = (raw: string) => {
      if (!usedNames.has(raw)) {
        usedNames.add(raw);
        return raw;
      }
      const slash = raw.lastIndexOf("/");
      const dot = raw.lastIndexOf(".");
      const base = dot > slash ? raw.slice(0, dot) : raw;
      const ext = dot > slash ? raw.slice(dot) : "";
      let index = 2;
      while (usedNames.has(base + " (" + index + ")" + ext)) index += 1;
      const next = base + " (" + index + ")" + ext;
      usedNames.add(next);
      return next;
    };
    const files: Array<{ name: string; data: Uint8Array }> = [];
    const manifest: Array<Record<string, unknown>> = [];
    let attachmentBytes = 0;
    for (const file of all) {
      if (file.kind === "folder") {
        manifest.push({
          path: pathFor(file),
          type: "folder",
          status: "recorded",
        });
        continue;
      }
      if (file.mime === DOCUMENT_MIME) {
        try {
          const rendered = await renderStoredDocumentHtml(ctx.db, file.id);
          const path = uniqueName(pathFor(file) + ".html");
          files.push({
            name: path,
            data: encoder.encode(htmlDocument(file.name, rendered.html)),
          });
          manifest.push({ path, type: "document", status: "exported" });
        } catch {
          manifest.push({
            path: pathFor(file),
            type: "document",
            status: "failed",
            reason: "文档内容读取失败",
          });
        }
        continue;
      }
      if (file.mime === SHEET_MIME) {
        try {
          const cells = await ctx.db
            .prepare(
              "SELECT cell, value FROM sheet_cells WHERE file_id = ? ORDER BY rowid"
            )
            .bind(file.id)
            .all<{ cell: string; value: string }>();
          let maxCol = 1;
          let maxRow = 1;
          const positioned = cells.results.map((row) => {
            const cell = validCell(row.cell);
            const position = cellPosition(cell);
            maxCol = Math.max(maxCol, position.col);
            maxRow = Math.max(maxRow, position.row);
            return { ...position, value: row.value || "" };
          });
          const grid = Array.from({ length: maxRow }, () =>
            Array.from({ length: maxCol }, () => "")
          );
          for (const item of positioned)
            grid[item.row - 1][item.col - 1] = item.value;
          const csv = grid
            .map((row) => row.map(csvCell).join(","))
            .join("\r\n");
          const path = uniqueName(pathFor(file) + ".csv");
          files.push({
            name: path,
            data: encoder.encode("\uFEFF" + csv + "\r\n"),
          });
          manifest.push({ path, type: "sheet", status: "exported" });
        } catch {
          manifest.push({
            path: pathFor(file),
            type: "sheet",
            status: "failed",
            reason: "表格内容读取失败",
          });
        }
        continue;
      }
      if (file.objectKey) {
        if (file.size > MAX_SINGLE_ATTACHMENT) {
          manifest.push({
            path: pathFor(file),
            type: "attachment",
            status: "skipped",
            reason: "单个文件超过 12 MB，请在文件列表中单独下载",
          });
          continue;
        }
        if (attachmentBytes + file.size > MAX_ATTACHMENT_TOTAL) {
          manifest.push({
            path: pathFor(file),
            type: "attachment",
            status: "skipped",
            reason: "本次压缩包附件总量超过 32 MB，请在文件列表中单独下载",
          });
          continue;
        }
        const object = await ctx.bucket.get(file.objectKey);
        if (!object) {
          manifest.push({
            path: pathFor(file),
            type: "attachment",
            status: "failed",
            reason: "附件内容暂时不可用",
          });
          continue;
        }
        const bytes = new Uint8Array(await object.arrayBuffer());
        attachmentBytes += bytes.byteLength;
        const path = uniqueName(pathFor(file));
        files.push({ name: path, data: bytes });
        manifest.push({
          path,
          type: "attachment",
          status: "exported",
          size: bytes.byteLength,
        });
      } else {
        manifest.push({
          path: pathFor(file),
          type: "file",
          status: "skipped",
          reason: "这类内容请从页面单独导出",
        });
      }
    }
    const exportedAt = new Date().toISOString();
    const manifestBytes = encoder.encode(
      JSON.stringify(
        {
          app: "云合文档",
          workspace: {
            id: ctx.workspace.id,
            name: ctx.workspace.name,
          },
          exportedBy: {
            name: ctx.user.name,
            username: ctx.user.username,
          },
          exportedAt,
          note: "文档导出为 HTML，在线表格导出为 CSV，上传的图片和附件保留原文件。",
          items: manifest,
        },
        null,
        2
      )
    );
    const zip = createStoredZip([
      { name: "导出清单.json", data: manifestBytes },
      ...files,
    ]);
    const stamp = exportedAt.slice(0, 10).replace(/-/g, "");
    const body = Uint8Array.from(zip).buffer;
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="yunhe-workspace-${stamp}.zip"`,
        "Content-Length": String(zip.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
