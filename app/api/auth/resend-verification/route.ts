import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import { normalizeEmail } from "@/app/server/auth";
import { clientIp, enforceRateLimit } from "@/app/server/rate-limit";
import {
  emailDeliveryConfigured,
  issueEmailVerificationCode,
  verifyTurnstile,
} from "@/app/server/email-verification";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const input = await body(request);
    await verifyTurnstile(request, input.turnstileToken);
    const email = normalizeEmail(input.email);
    await enforceRateLimit(db, "resend-email:ip:" + clientIp(request), {
      limit: 20,
      windowMs: 15 * 60 * 1000,
      message: "发送次数过于频繁，请稍后再试。",
    });
    if (!emailDeliveryConfigured())
      throw new HttpError(503, "当前部署尚未配置邮件发送服务。");
    const requestedUserId =
      typeof input.userId === "string" ? input.userId.trim() : "";
    const user = requestedUserId
      ? await db
          .prepare(
            "SELECT id, email_verified_at AS emailVerifiedAt FROM users WHERE id = ? AND lower(email) = ? LIMIT 1"
          )
          .bind(requestedUserId, email)
          .first<{ id: string; emailVerifiedAt: string | null }>()
      : await db
          .prepare(
            "SELECT id, email_verified_at AS emailVerifiedAt FROM users WHERE lower(email) = ? AND email_verified_at IS NULL ORDER BY created_at DESC LIMIT 1"
          )
          .bind(email)
          .first<{ id: string; emailVerifiedAt: string | null }>();
    if (!user) throw new HttpError(404, "该邮箱尚未注册。");
    if (user.emailVerifiedAt)
      return Response.json({ ok: true, alreadyVerified: true });
    await issueEmailVerificationCode(db, email);
    return Response.json({ ok: true });
  });
}
