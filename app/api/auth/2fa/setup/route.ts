import { api, HttpError, json, mutation, requireDb } from "@/app/server/store";
import { parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { generateTotpSecret, otpauthUrl } from "@/app/server/totp";

export const dynamic = "force-dynamic";

// 生成待验证的 TOTP 密钥（尚未启用，需调用 /api/auth/2fa/enable 输入验证码后才生效）。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    const existing = await db.prepare("SELECT enabled FROM user_totp WHERE user_id = ? LIMIT 1").bind(user.id).first<{ enabled: number }>();
    if (existing?.enabled) throw new HttpError(409, "两步验证已开启，请先关闭后再重新设置。");
    const secret = generateTotpSecret();
    const now = new Date().toISOString();
    await db
      .prepare("INSERT INTO user_totp (user_id, secret, pending_secret, recovery_codes, enabled, created_at, updated_at) VALUES (?, '', ?, '[]', 0, ?, ?) ON CONFLICT(user_id) DO UPDATE SET pending_secret = excluded.pending_secret, updated_at = excluded.updated_at")
      .bind(user.id, secret, now, now)
      .run();
    return json({ secret, otpauthUrl: otpauthUrl(user.email, secret), account: user.email, issuer: "云合文档", digits: 6, period: 30 });
  });
}
