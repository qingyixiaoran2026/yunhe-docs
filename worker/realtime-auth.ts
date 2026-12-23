import { resolveFallbackHeaderIdentity } from "../app/server/auth-guard";

const SESSION_COOKIE = "yunhe_session";

function cookieValue(header: string | null, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return "";
}

export type RealtimeRole = "owner" | "editor" | "viewer";
export type RealtimePrincipal = { userId: string; role: RealtimeRole };

export async function resolveRealtimePrincipal(
  request: Request,
  env: Cloudflare.Env,
  fileId: string,
): Promise<RealtimePrincipal | null> {
  if (!env.DB) return null;
  let userId = "";
  const token = cookieValue(request.headers.get("cookie"), SESSION_COOKIE);
  if (token) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const sessionRow = await env.DB.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1")
      .bind(tokenHash, new Date().toISOString())
      .first<{ user_id: string }>();
    if (sessionRow) userId = sessionRow.user_id;
  }
  if (!userId) {
    const fallback = resolveFallbackHeaderIdentity(request.headers, {
      isDev: Boolean(import.meta.env.DEV),
      allowTestAuthHeaders: env.ALLOW_TEST_AUTH_HEADERS === "1",
    });
    if (fallback) userId = fallback.userId;
  }
  if (!userId) return null;

  const row = await env.DB.prepare(
    "SELECT CASE WHEN m.role = 'viewer' AND EXISTS (SELECT 1 FROM file_grants g WHERE g.file_id = f.id AND g.user_id = m.user_id) THEN 'editor' ELSE m.role END AS role FROM memberships m JOIN files f ON f.workspace_id = m.workspace_id WHERE m.user_id = ? AND f.id = ? AND f.trashed = 0 LIMIT 1",
  )
    .bind(userId, fileId)
    .first<{ role: RealtimeRole }>();
  if (row) return { userId, role: row.role };
  // 通过可编辑/指定人分享链接获得单文件访问权的站外用户
  const shared = await env.DB.prepare(
    "SELECT a.role AS role FROM shared_file_access a JOIN files f ON f.id = a.file_id WHERE a.file_id = ? AND a.user_id = ? AND f.trashed = 0 AND (a.expires_at IS NULL OR a.expires_at > ?) LIMIT 1",
  )
    .bind(fileId, userId, new Date().toISOString())
    .first<{ role: RealtimeRole }>();
  return shared ? { userId, role: shared.role } : null;
}

export async function resolveRealtimeRole(
  request: Request,
  env: Cloudflare.Env,
  fileId: string,
): Promise<RealtimeRole | null> {
  const principal = await resolveRealtimePrincipal(request, env, fileId);
  return principal?.role ?? null;
}

export async function hasRealtimeAccess(request: Request, env: Cloudflare.Env, fileId: string): Promise<boolean> {
  return Boolean(await resolveRealtimeRole(request, env, fileId));
}
