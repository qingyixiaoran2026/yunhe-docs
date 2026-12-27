import { env } from "cloudflare:workers";
import { api, context, HttpError } from "@/app/server/store";
import { resolveObjectStore } from "@/app/server/storage";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, route: { params: Promise<{ userId: string }> }) {
  return api(async () => {
    const { userId } = await route.params;
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new HttpError(400, "头像标识无效。");
    await context();
    const db = env.DB;
    const bucket = resolveObjectStore(env);
    if (!db || !bucket) throw new HttpError(503, "头像服务暂时不可用。");
    const row = await db.prepare("SELECT avatar_key AS avatarKey, avatar_mime AS avatarMime FROM users WHERE id = ? LIMIT 1").bind(userId).first<{ avatarKey: string | null; avatarMime: string | null }>();
    if (!row?.avatarKey || !row.avatarMime) throw new HttpError(404, "该用户没有自定义头像。");
    const object = await bucket.get(row.avatarKey);
    if (!object) throw new HttpError(404, "头像内容不存在。");
    return new Response(object.body, {
      headers: {
        "Content-Type": row.avatarMime,
        "Content-Length": String(object.size),
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  });
}
