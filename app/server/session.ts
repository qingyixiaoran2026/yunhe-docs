// 会话：随机 token 放在 HttpOnly cookie 里，数据库里只存 token 的 SHA-256。
import { randomToken } from "./password";

export const SESSION_COOKIE = "yunhe_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  username: string;
  emailVerifiedAt: string | null;
  avatarStyle: string;
  bio: string;
  avatarKey: string | null;
  avatarMime: string | null;
  searchableByUsername: number;
  searchableByEmail: number;
  searchableByName: number;
  allowFriendRequests: number;
};

export function avatarUrlFor(
  user: Pick<SessionUser, "id" | "avatarKey">
): string | null {
  if (!user.avatarKey) return null;
  const version = user.avatarKey.split("/").pop() || user.avatarKey;
  return "/api/avatars/" + user.id + "?v=" + encodeURIComponent(version);
}

export function workspaceIconUrlFor(
  workspaceId: string,
  iconKey: string | null | undefined
): string | null {
  if (!iconKey) return null;
  const version = iconKey.split("/").pop() || iconKey;
  return (
    "/api/workspaces/" +
    encodeURIComponent(workspaceId) +
    "/icon?v=" +
    encodeURIComponent(version)
  );
}

export function parseCookies(header?: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    const value = part.slice(index + 1).trim();
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export async function hashToken(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function sessionCookie(
  token: string,
  maxAge = SESSION_TTL_SECONDS,
  secure = false
): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(
    token
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${
    secure ? "; Secure" : ""
  }`;
}

export function clearSessionCookie(
  name = SESSION_COOKIE,
  secure = false
): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
    secure ? "; Secure" : ""
  }`;
}

export async function createSession(
  db: D1Database,
  userId: string,
  secure = false
): Promise<{ token: string; expiresAt: string; cookie: string }> {
  const token = randomToken(32);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + SESSION_TTL_SECONDS * 1000
  ).toISOString();
  await db
    .prepare(
      "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
    )
    .bind(await hashToken(token), userId, now.toISOString(), expiresAt)
    .run();
  return {
    token,
    expiresAt,
    cookie: sessionCookie(token, SESSION_TTL_SECONDS, secure),
  };
}

export async function resolveSessionUser(
  db: D1Database,
  token: string
): Promise<SessionUser | null> {
  if (!token) return null;
  const row = await db
    .prepare(
      "SELECT u.id, u.name, u.email, u.username, u.email_verified_at AS emailVerifiedAt, u.avatar_style AS avatarStyle, u.bio, u.avatar_key AS avatarKey, u.avatar_mime AS avatarMime, u.searchable_by_username AS searchableByUsername, u.searchable_by_email AS searchableByEmail, u.searchable_by_name AS searchableByName, u.allow_friend_requests AS allowFriendRequests FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?"
    )
    .bind(await hashToken(token), new Date().toISOString())
    .first<SessionUser>();
  return row ?? null;
}

export async function revokeSession(
  db: D1Database,
  token: string
): Promise<void> {
  if (!token) return;
  await db
    .prepare("DELETE FROM sessions WHERE token_hash = ?")
    .bind(await hashToken(token))
    .run();
}

export async function pruneSessions(db: D1Database): Promise<void> {
  await db
    .prepare("DELETE FROM sessions WHERE expires_at < ?")
    .bind(new Date().toISOString())
    .run();
}
