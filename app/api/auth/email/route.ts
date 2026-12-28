import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { normalizeEmail } from "@/app/server/auth";
import { verifyPassword } from "@/app/server/password";
import {
  parseCookies,
  resolveSessionUser,
  SESSION_COOKIE,
} from "@/app/server/session";
import { enforceRateLimit } from "@/app/server/rate-limit";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token =
      parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    await enforceRateLimit(db, "email-change:user:" + user.id, {
      limit: 8,
      windowMs: 15 * 60 * 1000,
      message: "邮箱修改尝试过于频繁，请稍后再试。",
    });
    const input = await body(request);
    const currentPassword =
      typeof input.currentPassword === "string" ? input.currentPassword : "";
    if (!currentPassword) throw new HttpError(400, "请输入当前密码。");
    let email: string;
    try {
      email = normalizeEmail(input.email);
    } catch (error) {
      throw new HttpError(
        400,
        error instanceof Error ? error.message : "邮箱格式不正确。"
      );
    }
    if (email === user.email.toLowerCase())
      throw new HttpError(400, "新邮箱与当前邮箱相同。");
    const credentials = await db
      .prepare(
        "SELECT password_hash AS hash, salt AS salt FROM user_credentials WHERE user_id = ? LIMIT 1"
      )
      .bind(user.id)
      .first<{ hash: string; salt: string }>();
    if (
      !credentials ||
      !(await verifyPassword(
        currentPassword,
        credentials.salt,
        credentials.hash
      ))
    )
      throw new HttpError(400, "当前密码不正确。");
    await db.batch([
      db
        .prepare(
          "UPDATE users SET email = ?, email_verified_at = NULL WHERE id = ?"
        )
        .bind(email, user.id),
      db
        .prepare(
          "DELETE FROM email_verification_codes WHERE email = ? OR email = ?"
        )
        .bind(user.email.toLowerCase(), email),
    ]);
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: user.id,
        email,
        action: "修改邮箱",
        detail: "登录邮箱已更新为 " + email,
      })
    );
    return Response.json({
      user: { ...user, email, emailVerifiedAt: null },
      verificationRequired: false,
      message: "登录邮箱已更新。如需恢复邮箱验证，请先验证新邮箱。",
    });
  });
}
