import { activity, api, body, checkParent, context, getFile, HttpError, json, mutation, owner, parentValue, RouteParams, treeSql, uniqueName, validName, writable } from "@/app/server/store";
import { DOCUMENT_MIME, documentText } from "@/app/server/documents";
import { FILE_DELETE_CHILD_TABLES } from "@/app/server/file-cleanup";
export const dynamic = "force-dynamic";
const INLINE_MEDIA = new Set([
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "video/mp4", "video/webm", "video/ogg", "video/quicktime",
  "audio/mpeg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/ogg",
  "audio/webm", "audio/aac", "audio/flac", "audio/opus",
]);
const SAFE_MEDIA_EXT_MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
  weba: "audio/webm",
};

function resolveInlineMediaMime(file: { name: string; mime: string }): string | null {
  const mime = (file.mime || "").toLowerCase();
  if (INLINE_MEDIA.has(mime)) return mime;
  const dot = file.name.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = file.name.slice(dot + 1).toLowerCase();
  return SAFE_MEDIA_EXT_MIME[ext] || null;
}

function parseByteRange(header: string, totalSize: number): { start: number; end: number } | "invalid" {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || totalSize <= 0) return "invalid";
  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) return "invalid";
  let start: number;
  let end: number;
  if (!startRaw) {
    const suffix = Number.parseInt(endRaw, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startRaw, 10);
    end = endRaw ? Math.min(totalSize - 1, Number.parseInt(endRaw, 10)) : totalSize - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return "invalid";
  }
  return { start, end };
}

export async function GET(request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    if (file.mime === DOCUMENT_MIME) {
      const text = await documentText(ctx, id);
      await ctx.db.batch([activity(ctx, "导出了文档文本", file.name)]);
      return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": "attachment; filename=document.txt; filename*=UTF-8''" + encodeURIComponent(file.name + ".txt").replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16)), "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" } });
    }
    if (file.kind !== "file" || !file.object_key) throw new HttpError(400, "请选择文件进行下载。");
    const searchParams = new URL(request.url).searchParams;
    const inlineMime = searchParams.get("inline") === "1" ? resolveInlineMediaMime(file) : null;
    const previewOnly = searchParams.get("preview") === "1";

    if (inlineMime) {
      const rangeHeader = request.headers.get("range");
      if (rangeHeader && file.size > 0) {
        const parsed = parseByteRange(rangeHeader, file.size);
        if (parsed === "invalid") {
          return new Response(null, {
            status: 416,
            headers: {
              "Content-Range": `bytes */${file.size}`,
              "Accept-Ranges": "bytes",
            },
          });
        }
        const length = parsed.end - parsed.start + 1;
        const ranged = await ctx.bucket.get(file.object_key, { range: { offset: parsed.start, length } });
        if (!ranged) throw new HttpError(404, "文件内容暂时不可用。");
        return new Response(ranged.body, {
          status: 206,
          headers: {
            "Content-Type": inlineMime,
            "Content-Length": String(length),
            "Content-Range": `bytes ${parsed.start}-${parsed.end}/${ranged.size || file.size}`,
            "Accept-Ranges": "bytes",
            "Content-Disposition": "inline",
            "Cache-Control": "private, max-age=300",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
          },
        });
      }
      const object = await ctx.bucket.get(file.object_key);
      if (!object) throw new HttpError(404, "文件内容暂时不可用。");
      return new Response(object.body, {
        headers: {
          "Content-Type": inlineMime,
          "Content-Length": String(object.size),
          "Accept-Ranges": "bytes",
          "Content-Disposition": "inline",
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox",
        },
      });
    }

    const object = await ctx.bucket.get(file.object_key);
    if (!object) throw new HttpError(404, "文件内容暂时不可用。");
    if (!previewOnly) {
      await ctx.db.batch([activity(ctx, "下载了文件", file.name)]);
    }
    const asciiName = file.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    const unicodeName = encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(object.body, { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(object.size), "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${unicodeName}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox" } });
  });
}
export async function PATCH(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id, true);
    const input = await body(request);
    if (Object.keys(input).some((key) => !["name", "starred", "trashed", "parentId"].includes(key)) || !Object.keys(input).length) throw new HttpError(400, "未提供有效的文件操作。");
    const changes: D1PreparedStatement[] = [];
    const now = new Date().toISOString();
    if ("starred" in input) {
      if (typeof input.starred !== "boolean") throw new HttpError(400, "收藏状态无效。");
      changes.push(input.starred ? ctx.db.prepare("INSERT OR IGNORE INTO stars (file_id, user_id) VALUES (?, ?)").bind(id, ctx.user.id) : ctx.db.prepare("DELETE FROM stars WHERE file_id = ? AND user_id = ?").bind(id, ctx.user.id));
    }
    if ("name" in input || "parentId" in input) {
      writable(ctx);
      if (file.trashed) throw new HttpError(409, "请先恢复文件，再进行编辑。");
      const name = "name" in input ? validName(input.name) : file.name;
      const parentId = "parentId" in input ? parentValue(input.parentId) : file.parent_id;
      await checkParent(ctx, parentId);
      if (file.kind === "folder" && parentId) {
        const cycle = await ctx.db.prepare(`${treeSql} SELECT id FROM tree WHERE id = ?`).bind(id, ctx.workspace.id, ctx.workspace.id, parentId).first();
        if (cycle) throw new HttpError(400, "不能把文件夹移入自身或其子文件夹。");
      }
      await uniqueName(ctx, name, parentId, id);
      changes.push(ctx.db.prepare("UPDATE files SET name = ?, parent_id = ?, updated_at = ?, version = version + 1 WHERE id = ? AND workspace_id = ?").bind(name, parentId, now, id, ctx.workspace.id));
      changes.push(activity(ctx, name !== file.name ? "重命名了文件" : "移动了文件", name !== file.name ? `${file.name} → ${name}` : name));
    }
    if ("trashed" in input) {
      writable(ctx);
      if (typeof input.trashed !== "boolean") throw new HttpError(400, "回收站状态无效。");
      if (input.trashed && !file.trashed) {
        changes.push(ctx.db.prepare(`${treeSql} UPDATE files SET trashed = 1, trash_group = ?, updated_at = ? WHERE workspace_id = ? AND id IN (SELECT id FROM tree) AND trashed = 0`).bind(id, ctx.workspace.id, ctx.workspace.id, id, now, ctx.workspace.id));
        changes.push(activity(ctx, "移到了回收站", file.name));
      } else if (!input.trashed && file.trashed) {
        let parentId = file.parent_id;
        if (parentId) { const parent = await ctx.db.prepare("SELECT id FROM files WHERE id = ? AND workspace_id = ? AND trashed = 0 AND kind = 'folder'").bind(parentId, ctx.workspace.id).first(); if (!parent) parentId = null; }
        await uniqueName(ctx, file.name, parentId, id);
        changes.push(ctx.db.prepare("UPDATE files SET parent_id = ? WHERE id = ? AND workspace_id = ?").bind(parentId, id, ctx.workspace.id));
        changes.push(ctx.db.prepare(`${treeSql} UPDATE files SET trashed = 0, trash_group = NULL, updated_at = ? WHERE workspace_id = ? AND id IN (SELECT id FROM tree) AND (trash_group = ? OR id = ?)`).bind(id, ctx.workspace.id, ctx.workspace.id, now, ctx.workspace.id, file.trash_group || id, id));
        changes.push(activity(ctx, "恢复了文件", file.name));
      }
    }
    if (changes.length) await ctx.db.batch(changes);
    return json({ ok: true });
  });
}
export async function DELETE(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    owner(ctx);
    const file = await getFile(ctx, id, true);
    if (!file.trashed) throw new HttpError(409, "文件必须先移入回收站，才能永久删除。");
    const descendants = await ctx.db.prepare(`${treeSql} SELECT f.id, f.object_key, f.trashed FROM files f JOIN tree t ON f.id = t.id`).bind(id, ctx.workspace.id, ctx.workspace.id).all<{id: string; object_key: string | null; trashed: number}>();
    if (descendants.results.some((f) => !f.trashed)) throw new HttpError(409, "文件夹中存在未删除的文件，请先将其移入回收站。");
    // 附属记录先在单独的批次里清空，再删除文件本身。
    // 这样文件删除时不会再触发外键级联；本地 D1 在同一个事务里做级联会报 SQLITE_CANTOPEN。
    const ids = descendants.results.map((row) => row.id);
    const imageRows = await ctx.db.prepare(`${treeSql} SELECT d.object_key FROM document_images d JOIN tree t ON d.file_id = t.id`)
      .bind(id, ctx.workspace.id, ctx.workspace.id).all<{ object_key: string }>();
    const pdfRows = await ctx.db.prepare(`${treeSql} SELECT p.r2_key FROM pdf_jobs p JOIN tree t ON p.file_id = t.id WHERE p.r2_key IS NOT NULL`)
      .bind(id, ctx.workspace.id, ctx.workspace.id).all<{ r2_key: string }>();
    const children: D1PreparedStatement[] = [];
    for (const table of FILE_DELETE_CHILD_TABLES) {
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        children.push(ctx.db.prepare(`DELETE FROM ${table} WHERE file_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk));
      }
    }
    if (children.length) await ctx.db.batch(children);
    const removals: D1PreparedStatement[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      removals.push(ctx.db.prepare(`DELETE FROM files WHERE workspace_id = ? AND id IN (${chunk.map(() => "?").join(",")})`).bind(ctx.workspace.id, ...chunk));
    }
    removals.push(activity(ctx, "永久删除了文件", file.name));
    await ctx.db.batch(removals);
    const keys = [
      ...descendants.results.flatMap((f) => f.object_key ? [f.object_key] : []),
      ...imageRows.results.map((row) => row.object_key),
      ...pdfRows.results.map((row) => row.r2_key),
    ];
    for (let i = 0; i < keys.length; i += 100) { try { await ctx.bucket.delete(keys.slice(i, i + 100)); } catch { console.error("Could not remove archived file objects"); } }
    return json({ ok: true });
  });
}
