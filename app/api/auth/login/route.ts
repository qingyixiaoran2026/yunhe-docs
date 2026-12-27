import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { dummyVerifyPassword, verifyPassword } from "@/app/server/password";
import { createSession, pruneSessions } from "@/app/server/session";
import {
  clearMockAuthCookie,
  jsonWithCookies,
  normalizeEmail,
  normalizeUsername,
} from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import {
  clearRateLimit,
  clientIp,
  enforceRateLimit,
} from "@/app/server/rate-limit";
import { consumeRecoveryCode, verifyTotp } from "@/app/server/totp";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";
import {
  emailVerificationRequired,
  issueEmailVerificationCode,
  verifyTurnstile,
} from "@/app/server/email-verification";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const input = await body(request);
    if (!input.totpCode && !input.recoveryCode)
      await verifyTurnstile(request, input.turnstileToken);
    const rawIdentifier =
      typeof input.identifier === "string" ? input.identifier : input.email;
    const identifier =
      typeof rawIdentifier === "string"
        ? rawIdentifier.trim().replace(/^@+/, "").toLowerCase()
        : "";
    if (!identifier) throw new HttpError(400, "请输入账号或邮箱。");
    const byEmail = identifier.includes("@");
    let canonical = identifier;
    try {
      canonical = byEmail
        ? normalizeEmail(identifier)
        : normalizeUsername(identifier);
    } catch {
      throw new HttpError(
        400,
        byEmail ? "邮箱格式不正确。" : "账号格式不正确。"
      );
    }
    const password = typeof input.password === "string" ? input.password : "";
    const ipKey = "login:ip:" + clientIp(request);
    const acctKey = "login:acct:" + canonical;
    await enforceRateLimit(db, ipKey, {
      limit: 60,
      windowMs: 15 * 60 * 1000,
      message: "登录尝试过于频繁，请 15 分钟后再试。",
    });
    await enforceRateLimit(db, acctKey, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
      message: "该账号登录失败次数过多，请稍后再试。",
    });

    const candidates = await db
      .prepare(
        "SELECT u.id, u.name, u.email, u.username, u.email_verified_at AS emailVerifiedAt, c.password_hash AS hash, c.salt AS salt FROM users u JOIN user_credentials c ON c.user_id = u.id WHERE " +
          (byEmail ? "lower(u.email) = ?" : "lower(u.username) = ?") +
          " ORDER BY CASE WHEN u.email_verified_at IS NULL THEN 1 ELSE 0 END, u.created_at DESC LIMIT 30"
      )
      .bind(canonical)
      .all<{
        id: string;
        name: string;
        email: string;
        username: string;
        emailVerifiedAt: string | null;
        hash: string;
        salt: string;
      }>();
    const matched: typeof candidates.results = [];
    for (const candidate of candidates.results) {
      if (await verifyPassword(password, candidate.salt, candidate.hash))
        matched.push(candidate);
    }
    if (!candidates.results.length) await dummyVerifyPassword(password);
    if (!matched.length) {
      await recordSecurityEvent(
        db,
        securityEventFromRequest(request, {
          userId: null,
          email: byEmail ? canonical : "",
          action: "登录失败",
          detail: "账号、邮箱或密码不正确",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 250));
      throw new HttpError(401, "账号、邮箱或密码不正确。");
    }
    if (matched.length > 1) {
      throw new HttpError(
        409,
        "这个邮箱下有多个账号使用了相同密码，请改用唯一的账号名登录。"
      );
    }
    const row = matched[0];
    if (emailVerificationRequired() && !row.emailVerifiedAt) {
      await issueEmailVerificationCode(db, row.email, { force: true });
      return jsonWithCookies(
        {
          error: "邮箱尚未验证，请填写发送到邮箱的 6 位验证码。",
          emailNotVerified: true,
          email: row.email,
          userId: row.id,
        },
        403,
        [clearMockAuthCookie()]
      );
    }
    const totp = await db
      .prepare(
        "SELECT secret, recovery_codes AS recoveryCodes, enabled FROM user_totp WHERE user_id = ? LIMIT 1"
      )
      .bind(row.id)
      .first<{ secret: string; recoveryCodes: string; enabled: number }>();
    let twoFactorMethod = "";
    if (totp?.enabled) {
      const totpInput =
        typeof input.totpCode === "string" ? input.totpCode.trim() : "";
      const recoveryInput =
        typeof input.recoveryCode === "string" ? input.recoveryCode.trim() : "";
      if (!totpInput && !recoveryInput) {
        return jsonWithCookies({ twoFactorRequired: true }, 200, [
          clearMockAuthCookie(),
        ]);
      }
      let twoFactorOk = false;
      if (totpInput) {
        twoFactorOk = await verifyTotp(totp.secret, totpInput);
        if (twoFactorOk) twoFactorMethod = "两步验证";
      } else if (recoveryInput) {
        const consumed = await consumeRecoveryCode(
          totp.recoveryCodes,
          recoveryInput
        );
        if (consumed.ok) {
          twoFactorOk = true;
          twoFactorMethod = "两步验证 · 恢复码";
          await db
            .prepare(
              "UPDATE user_totp SET recovery_codes = ?, updated_at = ? WHERE user_id = ?"
            )
            .bind(
              JSON.stringify(consumed.remaining),
              new Date().toISOString(),
              row.id
            )
            .run();
        }
      }
      if (!twoFactorOk) {
        await recordSecurityEvent(
          db,
          securityEventFromRequest(request, {
            userId: row.id,
            email: row.email,
            action: "登录失败",
            detail: "两步验证码不正确",
          })
        );
        await new Promise((resolve) => setTimeout(resolve, 250));
        throw new HttpError(401, "两步验证码不正确或已使用。");
      }
    }
    await clearRateLimit(db, acctKey);
    await pruneSessions(db);
    const session = await createSession(db, row.id, isSecureRequest(request));
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: row.id,
        email: row.email,
        action: "密码登录",
        detail: twoFactorMethod || "密码",
      })
    );
    return jsonWithCookies(
      {
        user: {
          id: row.id,
          name: row.name,
          email: row.email,
          username: row.username,
        },
      },
      200,
      [session.cookie, clearMockAuthCookie()]
    );
  });
}
