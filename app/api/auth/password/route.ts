import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { hashPassword, validatePassword, verifyPassword } from "@/app/server/password";
import { createSession, parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { jsonWithCookies } from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import { clearRateLimit, enforceRateLimit } from "@/app/server/rate-limit";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 修改当前账号的密码：校验当前密码，更新 PBKDF2 哈希，撤销旧会话并为当前设备轮换新会话。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");

    const limitKey = "password:user:" + user.id;
    await enforceRateLimit(db, limitKey, { limit: 10, windowMs: 15 * 60 * 1000, message: "密码修改尝试过于频繁，请稍后再试。" });

    const input = await body(request);
    const currentPassword = typeof input.currentPassword === "string" ? input.currentPassword : "";
    if (!currentPassword) throw new HttpError(400, "请输入当前密码。");

    const credentials = await db.prepare("SELECT password_hash AS hash, salt AS salt FROM user_credentials WHERE user_id = ? LIMIT 1")
      .bind(user.id).first<{ hash: string; salt: string }>();
    if (!credentials) throw new HttpError(400, "当前账号尚未设置密码。");

    const valid = await verifyPassword(currentPassword, credentials.salt, credentials.hash);
    if (!valid) throw new HttpError(400, "当前密码不正确。");

    let newPassword: string;
    try { newPassword = validatePassword(input.newPassword); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "密码无效。"); }

    const { salt, hash } = await hashPassword(newPassword);
    await db.batch([
      db.prepare("UPDATE user_credentials SET password_hash = ?, salt = ? WHERE user_id = ?").bind(hash, salt, user.id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    ]);
    await clearRateLimit(db, limitKey);
    const rotated = await createSession(db, user.id, isSecureRequest(request));
    await recordSecurityEvent(db, securityEventFromRequest(request, { userId: user.id, email: user.email, action: "修改密码", detail: "已退出其他设备会话" }));
    return jsonWithCookies({ ok: true }, 200, [rotated.cookie]);
  });
}
