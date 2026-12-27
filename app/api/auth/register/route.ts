import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { hashPassword, validatePassword } from "@/app/server/password";
import { createSession, pruneSessions } from "@/app/server/session";
import {
  clearMockAuthCookie,
  displayName,
  jsonWithCookies,
  normalizeEmail,
  normalizeUsername,
} from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import { clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import {
  emailVerificationRequired,
  issueEmailVerificationCode,
  verifyTurnstile,
} from "@/app/server/email-verification";
import { sendWelcomeMessage } from "@/app/server/assistant";

export const dynamic = "force-dynamic";

// 本地账号注册：邮箱 + 密码。禁止公开接口直接接管已有账号，并发冲突统一返回 409。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    await enforceRateLimit(db, "register:ip:" + clientIp(request), {
      limit: 25,
      windowMs: 15 * 60 * 1000,
      message: "注册请求过于频繁，请稍后再试。",
    });
    const input = await body(request);
    await verifyTurnstile(request, input.turnstileToken);
    const email = normalizeEmail(input.email);
    // 需要邮箱验证码时注册必须明确填写账号；验证码流程关闭时允许本地脚本省略账号名。
    const username =
      input.username === undefined && !emailVerificationRequired()
        ? "local_" + crypto.randomUUID().replaceAll("-", "").slice(0, 10)
        : normalizeUsername(input.username);
    let password: string;
    try {
      password = validatePassword(input.password);
    } catch (error) {
      throw new HttpError(
        400,
        error instanceof Error ? error.message : "密码无效。"
      );
    }
    const name = displayName(input.name, username + "@local");
    const now = new Date().toISOString();

    const existing = await db
      .prepare("SELECT id FROM users WHERE lower(username) = ? LIMIT 1")
      .bind(username)
      .first<{ id: string }>();
    if (existing)
      throw new HttpError(409, "这个账号名已经被使用了，请换一个账号。");

    const userId = crypto.randomUUID();
    const { salt, hash } = await hashPassword(password);
    let created = false;
    try {
      await db.batch([
        db
          .prepare(
            "INSERT INTO users (id, name, email, username, active_workspace_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)"
          )
          .bind(userId, name, email, username, now),
        db
          .prepare(
            "INSERT INTO user_credentials (user_id, password_hash, salt, created_at) VALUES (?, ?, ?, ?)"
          )
          .bind(userId, hash, salt, now),
      ]);
      created = true;
    } catch (error) {
      if (
        error instanceof Error &&
        /UNIQUE constraint failed.*users|users_username_lower_idx/i.test(
          error.message
        )
      ) {
        throw new HttpError(409, "这个账号名已经被使用了，请换一个账号。");
      }
      throw error;
    }

    if (emailVerificationRequired()) {
      try {
        await issueEmailVerificationCode(db, email, { force: true });
      } catch (error) {
        if (created) {
          await db
            .batch([
              db
                .prepare("DELETE FROM user_credentials WHERE user_id = ?")
                .bind(userId),
              db.prepare("DELETE FROM users WHERE id = ?").bind(userId),
            ])
            .catch(() => undefined);
        }
        throw error;
      }
      await sendWelcomeMessage(db, userId, name).catch((error) =>
        console.error(
          "welcome message failed",
          error instanceof Error ? error.message : "unknown"
        )
      );
      return jsonWithCookies(
        { verificationRequired: true, email, userId },
        201,
        [clearMockAuthCookie()]
      );
    }

    await pruneSessions(db);
    await sendWelcomeMessage(db, userId, name).catch((error) =>
      console.error(
        "welcome message failed",
        error instanceof Error ? error.message : "unknown"
      )
    );
    const session = await createSession(db, userId, isSecureRequest(request));
    return jsonWithCookies(
      { user: { id: userId, name, email, username } },
      201,
      [session.cookie, clearMockAuthCookie()]
    );
  });
}
