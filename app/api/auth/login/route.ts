import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { dummyVerifyPassword, verifyPassword } from "@/app/server/password";
import { createSession, pruneSessions } from "@/app/server/session";
import { clearMockAuthCookie, jsonWithCookies, normalizeEmail } from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import { clearRateLimit, clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import { consumeRecoveryCode, verifyTotp } from "@/app/server/totp";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const input = await body(request);
    const email = normalizeEmail(input.email);
    const password = typeof input.password === "string" ? input.password : "";
    const ipKey = "login:ip:" + clientIp(request);
    const acctKey = "login:acct:" + email;
    await enforceRateLimit(db, ipKey, { limit: 60, windowMs: 15 * 60 * 1000, message: "登录尝试过于频繁，请 15 分钟后再试。" });
    await enforceRateLimit(db, acctKey, { limit: 10, windowMs: 15 * 60 * 1000, message: "该账号登录失败次数过多，请稍后再试。" });

    const row = await db.prepare("SELECT u.id, u.name, u.email, c.password_hash AS hash, c.salt AS salt FROM users u JOIN user_credentials c ON c.user_id = u.id WHERE lower(u.email) = ? LIMIT 1")
      .bind(email).first<{ id: string; name: string; email: string; hash: string; salt: string }>();
    let valid = false;
    if (row) {
      valid = await verifyPassword(password, row.salt, row.hash);
    } else {
      await dummyVerifyPassword(password);
    }
    if (!row || !valid) {
      await recordSecurityEvent(db, securityEventFromRequest(request, { userId: row?.id ?? null, email, action: "登录失败", detail: "邮箱或密码不正确" }));
      await new Promise((resolve) => setTimeout(resolve, 250));
      throw new HttpError(401, "邮箱或密码不正确。");
    }
    const totp = await db
      .prepare("SELECT secret, recovery_codes AS recoveryCodes, enabled FROM user_totp WHERE user_id = ? LIMIT 1")
      .bind(row.id)
      .first<{ secret: string; recoveryCodes: string; enabled: number }>();
    let twoFactorMethod = "";
    if (totp?.enabled) {
      const totpInput = typeof input.totpCode === "string" ? input.totpCode.trim() : "";
      const recoveryInput = typeof input.recoveryCode === "string" ? input.recoveryCode.trim() : "";
      if (!totpInput && !recoveryInput) {
        return jsonWithCookies({ twoFactorRequired: true }, 200, [clearMockAuthCookie()]);
      }
      let twoFactorOk = false;
      if (totpInput) {
        twoFactorOk = await verifyTotp(totp.secret, totpInput);
        if (twoFactorOk) twoFactorMethod = "两步验证";
      } else if (recoveryInput) {
        const consumed = await consumeRecoveryCode(totp.recoveryCodes, recoveryInput);
        if (consumed.ok) {
          twoFactorOk = true;
          twoFactorMethod = "两步验证 · 恢复码";
          await db.prepare("UPDATE user_totp SET recovery_codes = ?, updated_at = ? WHERE user_id = ?").bind(JSON.stringify(consumed.remaining), new Date().toISOString(), row.id).run();
        }
      }
      if (!twoFactorOk) {
        await recordSecurityEvent(db, securityEventFromRequest(request, { userId: row.id, email: row.email, action: "登录失败", detail: "两步验证码不正确" }));
        await new Promise((resolve) => setTimeout(resolve, 250));
        throw new HttpError(401, "两步验证码不正确或已使用。");
      }
    }
    await clearRateLimit(db, acctKey);
    await pruneSessions(db);
    const session = await createSession(db, row.id, isSecureRequest(request));
    await recordSecurityEvent(db, securityEventFromRequest(request, { userId: row.id, email: row.email, action: "密码登录", detail: twoFactorMethod || "密码" }));
    return jsonWithCookies({ user: { id: row.id, name: row.name, email: row.email } }, 200, [session.cookie, clearMockAuthCookie()]);
  });
}
