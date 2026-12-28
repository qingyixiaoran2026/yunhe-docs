import { env } from "cloudflare:workers";
import { HttpError } from "./store";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

export function emailDeliveryConfigured(): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim());
}

// 邮箱验证码需要同时满足：开关显式开启且已配置发信服务。默认关闭，便于本地与测试环境直接注册登录。
export function emailVerificationRequired(): boolean {
  const flag = (env.EMAIL_VERIFICATION_REQUIRED || "").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(flag) && emailDeliveryConfigured();
}

export function turnstileConfig(): { siteKey: string; enabled: boolean } {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() || "";
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim() || "";
  return { siteKey, enabled: Boolean(siteKey && secretKey) };
}

function randomVerificationCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const value =
    ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  return String(value % 1_000_000).padStart(6, "0");
}

async function hashCode(email: string, code: string): Promise<string> {
  const secret =
    env.EMAIL_CODE_SECRET?.trim() ||
    env.RESEND_API_KEY?.trim() ||
    "yunhe-local-email-code";
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("yunhe-email:" + email + ":" + code + ":" + secret)
  );
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function equalHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1)
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export async function sendResendEmail(
  email: string,
  message: { subject: string; html: string }
): Promise<void> {
  const apiKey = env.RESEND_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) throw new HttpError(503, "邮件服务尚未配置。");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: message.subject,
      html: message.html,
    }),
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!response?.ok) {
    console.error("Resend email failed", response?.status ?? "network");
    throw new HttpError(502, "邮件发送失败，请稍后重试。");
  }
}

function sendWithResend(email: string, code: string): Promise<void> {
  return sendResendEmail(email, {
    subject: "云合文档邮箱验证码",
    html:
      "<div style=\"font-family:Arial,'Microsoft YaHei',sans-serif;line-height:1.8;color:#1f2329\">" +
      '<h2 style="margin:0 0 12px">验证你的云合文档邮箱</h2>' +
      "<p>请在注册页面输入下面的 6 位验证码：</p>" +
      '<p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#3370ff;margin:18px 0">' +
      code +
      "</p>" +
      "<p>验证码 10 分钟内有效，只能使用一次。如果不是你本人操作，请忽略这封邮件。</p>" +
      "</div>",
  });
}

export async function issueEmailVerificationCode(
  db: D1Database,
  email: string,
  options: { force?: boolean } = {}
): Promise<void> {
  if (!emailDeliveryConfigured())
    throw new HttpError(503, "请先配置 RESEND_API_KEY 和 EMAIL_FROM。");
  const now = Date.now();
  if (!options.force) {
    const existing = await db
      .prepare(
        "SELECT sent_at AS sentAt FROM email_verification_codes WHERE email = ?"
      )
      .bind(email)
      .first<{ sentAt: string }>();
    if (
      existing &&
      now - new Date(existing.sentAt).getTime() < RESEND_COOLDOWN_MS
    ) {
      throw new HttpError(429, "验证码发送过于频繁，请一分钟后再试。");
    }
  }
  const code = randomVerificationCode();
  const codeHash = await hashCode(email, code);
  const sentAt = new Date(now).toISOString();
  const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
  await db
    .prepare(
      "INSERT INTO email_verification_codes (email, code_hash, attempts, sent_at, expires_at) VALUES (?, ?, 0, ?, ?) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, sent_at = excluded.sent_at, expires_at = excluded.expires_at"
    )
    .bind(email, codeHash, sentAt, expiresAt)
    .run();
  try {
    await sendWithResend(email, code);
  } catch (error) {
    await db
      .prepare("DELETE FROM email_verification_codes WHERE email = ?")
      .bind(email)
      .run()
      .catch(() => undefined);
    throw error;
  }
}

export async function verifyEmailCode(
  db: D1Database,
  email: string,
  code: string
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT code_hash AS codeHash, attempts, expires_at AS expiresAt FROM email_verification_codes WHERE email = ? LIMIT 1"
    )
    .bind(email)
    .first<{ codeHash: string; attempts: number; expiresAt: string }>();
  if (!row) return false;
  if (
    new Date(row.expiresAt).getTime() <= Date.now() ||
    row.attempts >= MAX_ATTEMPTS
  ) {
    await db
      .prepare("DELETE FROM email_verification_codes WHERE email = ?")
      .bind(email)
      .run();
    return false;
  }
  const actual = await hashCode(email, code);
  if (!equalHex(actual, row.codeHash)) {
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS)
      await db
        .prepare("DELETE FROM email_verification_codes WHERE email = ?")
        .bind(email)
        .run();
    else
      await db
        .prepare(
          "UPDATE email_verification_codes SET attempts = ? WHERE email = ?"
        )
        .bind(attempts, email)
        .run();
    return false;
  }
  await db
    .prepare("DELETE FROM email_verification_codes WHERE email = ?")
    .bind(email)
    .run();
  return true;
}

export async function verifyTurnstile(
  request: Request,
  tokenValue: unknown
): Promise<void> {
  const config = turnstileConfig();
  if (!config.enabled) return;
  const token = typeof tokenValue === "string" ? tokenValue.trim() : "";
  if (!token) throw new HttpError(400, "请先完成人机验证。");
  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY!.trim(),
    response: token,
    remoteip: request.headers.get("cf-connecting-ip")?.trim() || "",
  });
  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(8_000),
    }
  ).catch(() => null);
  const result = (await response?.json().catch(() => null)) as {
    success?: boolean;
  } | null;
  if (!response?.ok || !result?.success)
    throw new HttpError(400, "人机验证失败，请刷新后重试。");
}
