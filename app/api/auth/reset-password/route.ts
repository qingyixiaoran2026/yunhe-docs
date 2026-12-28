import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { hashPassword, validatePassword } from "@/app/server/password";
import {
  clearMockAuthCookie,
  jsonWithCookies,
  normalizeEmail,
  normalizeUsername,
} from "@/app/server/auth";
import { clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import { verifyPasswordResetCode } from "@/app/server/password-reset";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const input = await body(request);
    await enforceRateLimit(db, "reset-password:ip:" + clientIp(request), {
      limit: 30,
      windowMs: 15 * 60 * 1000,
      message: "重置密码尝试过于频繁，请稍后再试。",
    });
    const raw =
      typeof input.identifier === "string" ? input.identifier.trim() : "";
    const code =
      typeof input.code === "string"
        ? input.code.replace(/\D/g, "").slice(0, 6)
        : "";
    if (!raw) throw new HttpError(400, "请输入账号名或邮箱。");
    if (!/^\d{6}$/.test(code))
      throw new HttpError(400, "请输入邮件中的 6 位数字验证码。");
    let newPassword: string;
    try {
      newPassword = validatePassword(input.newPassword);
    } catch (error) {
      throw new HttpError(
        400,
        error instanceof Error ? error.message : "密码无效。"
      );
    }
    const byEmail = raw.replace(/^@+/, "").includes("@");
    const identifier = byEmail
      ? normalizeEmail(raw)
      : normalizeUsername(raw.replace(/^@+/, ""));
    const candidates = byEmail
      ? await db
          .prepare(
            "SELECT id, email FROM users WHERE lower(email) = ? ORDER BY created_at DESC LIMIT 2"
          )
          .bind(identifier)
          .all<{ id: string; email: string }>()
      : await db
          .prepare(
            "SELECT id, email FROM users WHERE lower(username) = ? LIMIT 1"
          )
          .bind(identifier)
          .all<{ id: string; email: string }>();
    if (byEmail && candidates.results.length > 1)
      throw new HttpError(
        409,
        "这个邮箱下有多个账号，请填写唯一账号名后再重置密码。"
      );
    const user = candidates.results[0];
    if (!user || !(await verifyPasswordResetCode(db, user.id, code)))
      throw new HttpError(
        401,
        "验证码不正确、已过期或尝试次数过多，请重新发送。"
      );
    const { salt, hash } = await hashPassword(newPassword);
    await db.batch([
      db
        .prepare(
          "UPDATE user_credentials SET password_hash = ?, salt = ? WHERE user_id = ?"
        )
        .bind(hash, salt, user.id),
      db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      db
        .prepare("DELETE FROM password_reset_codes WHERE user_id = ?")
        .bind(user.id),
    ]);
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: user.id,
        email: user.email,
        action: "重置密码",
        detail: "通过邮箱验证码重置，已吊销全部旧会话",
      })
    );
    return jsonWithCookies({ ok: true }, 200, [clearMockAuthCookie()]);
  });
}
