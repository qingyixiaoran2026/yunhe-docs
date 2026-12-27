import {
  activity,
  api,
  context,
  HttpError,
  json,
  mutation,
} from "@/app/server/store";
import { avatarUrlFor } from "@/app/server/session";

export const dynamic = "force-dynamic";

const MAX_AVATAR_SIZE = 2 * 1024 * 1024;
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
  if (mime === "image/webp") {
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
  }
  if (mime === "image/avif")
    return (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  return false;
}

function publicUser(user: {
  id: string;
  name: string;
  email: string;
  username: string;
  avatarStyle: string;
  bio: string;
  avatarKey: string | null;
  searchableByUsername: boolean;
  searchableByEmail: boolean;
  searchableByName: boolean;
  allowFriendRequests: boolean;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    username: user.username,
    avatarStyle: user.avatarStyle,
    bio: user.bio,
    avatarUrl: avatarUrlFor(user),
    searchableByUsername: user.searchableByUsername,
    searchableByEmail: user.searchableByEmail,
    searchableByName: user.searchableByName,
    allowFriendRequests: user.allowFriendRequests,
  };
}

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.startsWith("multipart/form-data") || !request.body)
      throw new HttpError(415, "请选择头像图片。");
    if (
      Number(request.headers.get("content-length") || "0") >
      MAX_AVATAR_SIZE + 65_536
    )
      throw new HttpError(413, "头像图片不能超过 2 MB。");
    let received = 0;
    const stream = request.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > MAX_AVATAR_SIZE + 65_536)
            throw new HttpError(413, "头像图片不能超过 2 MB。");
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
      throw new HttpError(400, "头像上传格式无效。");
    }
    const value = form.get("file");
    if (!value || typeof value === "string")
      throw new HttpError(400, "请选择头像图片。");
    const file = value as File;
    if (file.size <= 0 || file.size > MAX_AVATAR_SIZE)
      throw new HttpError(413, "头像图片不能超过 2 MB。");
    const mime = (file.type || "").toLowerCase();
    if (!ALLOWED_TYPES.has(mime))
      throw new HttpError(400, "头像支持 PNG、JPEG、WebP、GIF 或 AVIF。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!validMagic(bytes, mime))
      throw new HttpError(400, "头像文件内容与格式不匹配。");
    const existing = await ctx.db
      .prepare("SELECT avatar_key AS avatarKey FROM users WHERE id = ? LIMIT 1")
      .bind(ctx.user.id)
      .first<{ avatarKey: string | null }>();
    const token = crypto.randomUUID();
    const key = "avatars/" + ctx.user.id + "/" + token;
    await ctx.bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
    try {
      await ctx.db.batch([
        ctx.db
          .prepare(
            "UPDATE users SET avatar_key = ?, avatar_mime = ? WHERE id = ?"
          )
          .bind(key, mime, ctx.user.id),
        activity(ctx, "更换了个人头像", ctx.user.name),
      ]);
    } catch (error) {
      await ctx.bucket.delete(key).catch(() => undefined);
      throw error;
    }
    if (existing?.avatarKey)
      await ctx.bucket.delete(existing.avatarKey).catch(() => undefined);
    return json({ user: publicUser({ ...ctx.user, avatarKey: key }) });
  });
}

export async function DELETE(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const existing = await ctx.db
      .prepare("SELECT avatar_key AS avatarKey FROM users WHERE id = ? LIMIT 1")
      .bind(ctx.user.id)
      .first<{ avatarKey: string | null }>();
    await ctx.db
      .prepare(
        "UPDATE users SET avatar_key = NULL, avatar_mime = NULL WHERE id = ?"
      )
      .bind(ctx.user.id)
      .run();
    if (existing?.avatarKey)
      await ctx.bucket.delete(existing.avatarKey).catch(() => undefined);
    return json({ user: publicUser({ ...ctx.user, avatarKey: null }) });
  });
}
