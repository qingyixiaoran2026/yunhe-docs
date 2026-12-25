import { HttpError, type Context } from "./store";

export const SHARE_TOKEN_PATTERN = /^[0-9a-f]{64}$/i;

export function randomShareToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashShareToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const PASSWORD_ITERATIONS = 100_000;

export async function hashSharePassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256);
  const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return "pbkdf2$" + PASSWORD_ITERATIONS + "$" + hex(salt) + "$" + hex(new Uint8Array(bits));
}

export async function verifySharePassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000) return false;
  const salt = Uint8Array.from(parts[2].match(/.{2}/g) ?? [], (value) => parseInt(value, 16));
  const expected = parts[3];
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  const actual = [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < actual.length; index += 1) diff |= actual.charCodeAt(index) ^ expected.charCodeAt(index);
  return diff === 0;
}

export async function shareAccessCookie(tokenHash: string, passwordHash: string): Promise<{ name: string; value: string }> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(passwordHash + ":" + tokenHash));
  const value = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return { name: "yunhe_share_" + tokenHash.slice(0, 16), value };
}

export function isShareLinkExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() <= Date.now();
}

export async function requireShareManager(ctx: Context) {
  const membership = await ctx.db
    .prepare("SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ? LIMIT 1")
    .bind(ctx.workspace.id, ctx.user.id)
    .first<{ role: string }>();
  if (!membership || membership.role === "viewer") {
    throw new HttpError(403, "只有空间管理员或空间编辑者可以管理外部成员的分享访问。");
  }
}
