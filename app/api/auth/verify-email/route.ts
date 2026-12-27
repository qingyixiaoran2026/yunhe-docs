import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import {
  normalizeEmail,
  jsonWithCookies,
  clearMockAuthCookie,
} from "@/app/server/auth";
import { createSession, pruneSessions } from "@/app/server/session";
import { isSecureRequest } from "@/app/server/auth-guard";
import { clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import { verifyEmailCode } from "@/app/server/email-verification";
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
    const email = normalizeEmail(input.email);
    const code =
      typeof input.code === "string"
        ? input.code.replace(/\D/g, "").slice(0, 6)
        : "";
    if (!/^\d{6}$/.test(code))
      throw new HttpError(400, "请输入 6 位邮箱验证码。");
    await enforceRateLimit(db, "verify-email:ip:" + clientIp(request), {
      limit: 30,
      windowMs: 15 * 60 * 1000,
      message: "验证尝试过于频繁，请稍后再试。",
    });
    if (!(await verifyEmailCode(db, email, code)))
      throw new HttpError(
        401,
        "验证码不正确、已过期或尝试次数过多，请重新发送。"
      );
    const requestedUserId =
      typeof input.userId === "string" ? input.userId.trim() : "";
    const user = requestedUserId
      ? await db
          .prepare(
            "SELECT id, name, email, username FROM users WHERE id = ? AND lower(email) = ? LIMIT 1"
          )
          .bind(requestedUserId, email)
          .first<{
            id: string;
            name: string;
            email: string;
            username: string;
          }>()
      : await db
          .prepare(
            "SELECT id, name, email, username FROM users WHERE lower(email) = ? AND email_verified_at IS NULL ORDER BY created_at DESC LIMIT 1"
          )
          .bind(email)
          .first<{
            id: string;
            name: string;
            email: string;
            username: string;
          }>();
    if (!user) throw new HttpError(404, "账号不存在，请重新注册。");
    await db
      .prepare("UPDATE users SET email_verified_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), user.id)
      .run();
    await pruneSessions(db);
    const session = await createSession(db, user.id, isSecureRequest(request));
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: user.id,
        email: user.email,
        action: "验证邮箱",
        detail: "邮箱验证码验证成功",
      })
    );
    return jsonWithCookies({ user, verified: true }, 200, [
      session.cookie,
      clearMockAuthCookie(),
    ]);
  });
}
