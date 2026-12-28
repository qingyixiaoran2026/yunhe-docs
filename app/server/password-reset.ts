import { env } from "cloudflare:workers";
import { HttpError } from "./store";
import { emailDeliveryConfigured, sendResendEmail } from "./email-verification";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

function randomResetCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0] % 1_000_000).padStart(6, "0");
}

async function resetCodeHash(userId: string, code: string): Promise<string> {
  const secret =
    env.EMAIL_CODE_SECRET?.trim() ||
    env.RESEND_API_KEY?.trim() ||
    "yunhe-local-email-code";
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      "yunhe-password-reset:" + userId + ":" + code + ":" + secret
    )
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

function resetEmailHtml(code: string): string {
  return (
    "<div style=\"font-family:Arial,'Microsoft YaHei',sans-serif;line-height:1.8;color:#1f2329\">" +
    '<h2 style="margin:0 0 12px">重置你的云合文档密码</h2>' +
    "<p>请在找回密码页面输入下面的 6 位验证码：</p>" +
    '<p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#3370ff;margin:18px 0">' +
    code +
    "</p>" +
    "<p>验证码 10 分钟内有效，只能使用一次。重置密码后，其他设备上的登录状态会自动失效。</p>" +
    "<p>如果不是你本人操作，请忽略这封邮件，你的密码不会被修改。</p>" +
    "</div>"
  );
}

export async function issuePasswordResetCode(
  db: D1Database,
  user: { id: string; email: string },
  options: { force?: boolean } = {}
): Promise<void> {
  if (!emailDeliveryConfigured())
    throw new HttpError(
      503,
      "当前服务尚未配置邮件发送，暂时无法自助找回密码。"
    );
  const now = Date.now();
  if (!options.force) {
    const existing = await db
      .prepare(
        "SELECT sent_at AS sentAt FROM password_reset_codes WHERE user_id = ?"
      )
      .bind(user.id)
      .first<{ sentAt: string }>();
    if (
      existing &&
      now - new Date(existing.sentAt).getTime() < RESEND_COOLDOWN_MS
    ) {
      throw new HttpError(429, "验证码发送过于频繁，请一分钟后再试。");
    }
  }
  const code = randomResetCode();
  const codeHash = await resetCodeHash(user.id, code);
  const sentAt = new Date(now).toISOString();
  const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
  await db
    .prepare(
      "INSERT INTO password_reset_codes (user_id, code_hash, attempts, sent_at, expires_at) VALUES (?, ?, 0, ?, ?) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, sent_at = excluded.sent_at, expires_at = excluded.expires_at"
    )
    .bind(user.id, codeHash, sentAt, expiresAt)
    .run();
  try {
    await sendResendEmail(user.email, {
      subject: "重置你的云合文档密码",
      html: resetEmailHtml(code),
    });
  } catch (error) {
    await db
      .prepare("DELETE FROM password_reset_codes WHERE user_id = ?")
      .bind(user.id)
      .run()
      .catch(() => undefined);
    throw error;
  }
}

export async function verifyPasswordResetCode(
  db: D1Database,
  userId: string,
  code: string
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT code_hash AS codeHash, attempts, expires_at AS expiresAt FROM password_reset_codes WHERE user_id = ? LIMIT 1"
    )
    .bind(userId)
    .first<{ codeHash: string; attempts: number; expiresAt: string }>();
  if (!row) return false;
  if (
    new Date(row.expiresAt).getTime() <= Date.now() ||
    row.attempts >= MAX_ATTEMPTS
  ) {
    await db
      .prepare("DELETE FROM password_reset_codes WHERE user_id = ?")
      .bind(userId)
      .run();
    return false;
  }
  const actual = await resetCodeHash(userId, code);
  if (!equalHex(actual, row.codeHash)) {
    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS)
      await db
        .prepare("DELETE FROM password_reset_codes WHERE user_id = ?")
        .bind(userId)
        .run();
    else
      await db
        .prepare(
          "UPDATE password_reset_codes SET attempts = ? WHERE user_id = ?"
        )
        .bind(attempts, userId)
        .run();
    return false;
  }
  await db
    .prepare("DELETE FROM password_reset_codes WHERE user_id = ?")
    .bind(userId)
    .run();
  return true;
}
