import {
  activity,
  api,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
} from "@/app/server/store";
import { workspaceIconUrlFor } from "@/app/server/session";

export const dynamic = "force-dynamic";

const MAX_ICON_SIZE = 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function validMagic(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 12) return false;
  if (mime === "image/png")
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  if (mime === "image/jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/gif")
    return (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    );
  if (mime === "image/webp")
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  if (mime === "image/avif")
    return (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  return false;
}

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.startsWith("multipart/form-data"))
      throw new HttpError(415, "请选择空间图标图片。");
    if (
      Number(request.headers.get("content-length") || "0") >
      MAX_ICON_SIZE + 65_536
    )
      throw new HttpError(413, "空间图标不能超过 1 MB。");
    const form = await request.formData().catch(() => null);
    if (!form) throw new HttpError(400, "空间图标上传格式无效。");
    const ctx = await context(undefined, optionalSpaceId(form.get("spaceId")));
    owner(ctx);
    const value = form.get("file");
    if (!value || typeof value === "string")
      throw new HttpError(400, "请选择空间图标图片。");
    const file = value as File;
    if (file.size <= 0 || file.size > MAX_ICON_SIZE)
      throw new HttpError(413, "空间图标不能超过 1 MB。");
    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_TYPES.has(mime))
      throw new HttpError(400, "空间图标支持 PNG、JPEG、WebP、GIF 或 AVIF。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!validMagic(bytes, mime))
      throw new HttpError(400, "空间图标文件内容与格式不匹配。");
    const existing = await ctx.db
      .prepare("SELECT icon_key AS iconKey FROM workspaces WHERE id = ?")
      .bind(ctx.workspace.id)
      .first<{ iconKey: string | null }>();
    const key =
      "workspace-icons/" + ctx.workspace.id + "/" + crypto.randomUUID();
    await ctx.bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
    try {
      await ctx.db.batch([
        ctx.db
          .prepare(
            "UPDATE workspaces SET icon_key = ?, icon_mime = ? WHERE id = ?"
          )
          .bind(key, mime, ctx.workspace.id),
        activity(ctx, "更换了空间图标", ctx.workspace.name),
      ]);
    } catch (error) {
      await ctx.bucket.delete(key).catch(() => undefined);
      throw error;
    }
    if (existing?.iconKey)
      await ctx.bucket.delete(existing.iconKey).catch(() => undefined);
    return json({
      workspace: {
        id: ctx.workspace.id,
        iconUrl: workspaceIconUrlFor(ctx.workspace.id, key),
      },
    });
  });
}

export async function DELETE(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context(
      undefined,
      optionalSpaceId(new URL(request.url).searchParams.get("spaceId"))
    );
    owner(ctx);
    const existing = await ctx.db
      .prepare("SELECT icon_key AS iconKey FROM workspaces WHERE id = ?")
      .bind(ctx.workspace.id)
      .first<{ iconKey: string | null }>();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "UPDATE workspaces SET icon_key = NULL, icon_mime = NULL WHERE id = ?"
        )
        .bind(ctx.workspace.id),
      activity(ctx, "移除了空间图标", ctx.workspace.name),
    ]);
    if (existing?.iconKey)
      await ctx.bucket.delete(existing.iconKey).catch(() => undefined);
    return json({ workspace: { id: ctx.workspace.id, iconUrl: null } });
  });
}
