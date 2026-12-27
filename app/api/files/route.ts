import {
  activity,
  api,
  body,
  checkParent,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  parentValue,
  uniqueName,
  validName,
  writable,
} from "@/app/server/store";
import {
  extractAttachmentText,
  extractKindFor,
} from "@/app/server/attachment-text";
export const dynamic = "force-dynamic";
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_WORKSPACE_STORAGE_BYTES = 200 * 1024 * 1024;
const SAFE_MIME =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/i;

function sanitizeUploadMime(raw: string | null | undefined): string {
  const normalized = (raw || "")
    .split(";")[0]
    .trim()
    .toLowerCase()
    .slice(0, 127);
  if (
    !normalized ||
    normalized.startsWith("application/vnd.yunhe.") ||
    !SAFE_MIME.test(normalized)
  ) {
    return "application/octet-stream";
  }
  return normalized;
}

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    let requestedSpaceId: string | undefined;
    let name: string;
    let parentId: string | null;
    let file: File | null = null;
    const contentType = request.headers.get("content-type") || "";
    if (contentType.startsWith("multipart/form-data")) {
      if (
        Number(request.headers.get("content-length") || "0") >
        MAX_FILE_SIZE + 65_536
      )
        throw new HttpError(413, "单个文件不能超过 20 MB。");
      if (!request.body) throw new HttpError(400, "请选择一个文件。");
      let received = 0;
      const stream = request.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            received += chunk.byteLength;
            if (received > MAX_FILE_SIZE + 65_536)
              throw new HttpError(413, "单个文件不能超过 20 MB。");
            controller.enqueue(chunk);
          },
        })
      );
      let form: FormData;
      try {
        form = await new Response(stream, {
          headers: { "Content-Type": contentType },
        }).formData();
      } catch {
        throw new HttpError(
          received > MAX_FILE_SIZE + 65_536 ? 413 : 400,
          received > MAX_FILE_SIZE + 65_536
            ? "单个文件不能超过 20 MB。"
            : "上传格式无效，请重新选择文件。"
        );
      }
      const value = form.get("file");
      if (!value || typeof value === "string")
        throw new HttpError(400, "请选择一个文件。");
      file = value;
      if (file.size > MAX_FILE_SIZE)
        throw new HttpError(413, "单个文件不能超过 20 MB。");
      name = validName(file.name);
      parentId = parentValue(form.get("parentId"));
      requestedSpaceId = optionalSpaceId(form.get("spaceId"));
    } else {
      const input = await body(request);
      if (input.kind !== "folder")
        throw new HttpError(400, "新建操作只支持文件夹；文件请使用上传功能。");
      name = validName(input.name);
      parentId = parentValue(input.parentId);
      requestedSpaceId = optionalSpaceId(input.spaceId);
    }
    const ctx = await context(undefined, requestedSpaceId);
    writable(ctx);
    await checkParent(ctx, parentId);
    await uniqueName(ctx, name, parentId);
    if (file) {
      const usage = await ctx.db
        .prepare(
          "SELECT coalesce(sum(size), 0) AS total FROM files WHERE workspace_id = ?"
        )
        .bind(ctx.workspace.id)
        .first<{ total: number }>();
      if (Number(usage?.total || 0) + file.size > MAX_WORKSPACE_STORAGE_BYTES) {
        throw new HttpError(
          413,
          "当前协作空间存储容量已达上限（200 MB），请先清理回收站或旧文件。"
        );
      }
    }
    const id = crypto.randomUUID();
    const key = file ? `${ctx.workspace.id}/${id}` : null;
    const safeMime = file ? sanitizeUploadMime(file.type) : "";
    const now = new Date().toISOString();
    // 可提取文本的附件（文本/代码/HTML/DOCX/PDF）在上传时同步建立全文索引。
    let extractedText: string | null = null;
    let extractedAt: string | null = null;
    let fileBuffer: ArrayBuffer | null = null;
    if (file && extractKindFor(safeMime, name)) {
      try {
        fileBuffer = await file.arrayBuffer();
        const text = await extractAttachmentText(
          new Uint8Array(fileBuffer),
          safeMime,
          name
        );
        if (text) {
          extractedText = text;
          extractedAt = now;
        }
      } catch {
        extractedText = null;
        extractedAt = null;
      }
    }
    if (file && key) {
      if (fileBuffer)
        await ctx.bucket.put(key, fileBuffer, {
          httpMetadata: { contentType: safeMime },
        });
      else
        await ctx.bucket.put(key, file.stream(), {
          httpMetadata: { contentType: safeMime },
        });
    }
    try {
      await ctx.db.batch([
        ctx.db
          .prepare(
            "INSERT INTO files (id, workspace_id, parent_id, name, kind, mime, size, object_key, owner_id, trashed, version, created_at, updated_at, extracted_text, extracted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)"
          )
          .bind(
            id,
            ctx.workspace.id,
            parentId,
            name,
            file ? "file" : "folder",
            safeMime,
            file?.size || 0,
            key,
            ctx.user.id,
            now,
            now,
            extractedText,
            extractedAt
          ),
        activity(ctx, file ? "上传了文件" : "创建了文件夹", name),
      ]);
    } catch (error) {
      if (key) await ctx.bucket.delete(key).catch(() => undefined);
      throw error;
    }
    return json({ id, name }, 201);
  });
}
