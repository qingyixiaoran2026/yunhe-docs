import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import {
  clearMockAuthCookie,
  jsonWithCookies,
  normalizeEmail,
  normalizeUsername,
} from "@/app/server/auth";
import { clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import {
  emailDeliveryConfigured,
  verifyTurnstile,
} from "@/app/server/email-verification";
import { issuePasswordResetCode } from "@/app/server/password-reset";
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
    await verifyTurnstile(request, input.turnstileToken);
    await enforceRateLimit(db, "forgot:ip:" + clientIp(request), {
      limit: 20,
      windowMs: 15 * 60 * 1000,
      message: "找回密码请求过于频繁，请稍后再试。",
    });
    const raw =
      typeof input.identifier === "string" ? input.identifier.trim() : "";
    if (!raw) throw new HttpError(400, "请输入账号名或邮箱。");
    const byEmail = raw.replace(/^@+/, "").includes("@");
    const identifier = byEmail
      ? normalizeEmail(raw)
      : normalizeUsername(raw.replace(/^@+/, ""));
    await enforceRateLimit(db, "forgot:acct:" + identifier, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
      message: "该账号找回密码请求过于频繁，请稍后再试。",
    });
    if (!emailDeliveryConfigured())
      throw new HttpError(
        503,
        "当前服务尚未配置邮件发送，暂时无法自助找回密码，请联系空间管理员。"
      );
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
        "这个邮箱下有多个账号，请改填唯一的账号名来找回对应账号的密码。"
      );
    const user = candidates.results[0];
    if (user) {
      await issuePasswordResetCode(db, user);
      await recordSecurityEvent(
        db,
        securityEventFromRequest(request, {
          userId: user.id,
          email: user.email,
          action: "申请重置密码",
          detail: "已发送邮箱验证码",
        })
      );
    }
    return jsonWithCookies(
      {
        ok: true,
        message:
          "如果该账号存在并且绑定了可收信邮箱，验证码已发送，10 分钟内有效。",
      },
      200,
      [clearMockAuthCookie()]
    );
  });
}
