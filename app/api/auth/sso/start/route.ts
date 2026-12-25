import { requireDb } from "@/app/server/store";
import { randomToken } from "@/app/server/password";
import { isSecureRequest } from "@/app/server/auth-guard";
import { SSO_SELECT, resolveOidcEndpoints, sanitizeReturnTo, type SsoConfigRow } from "@/app/server/sso";

export const dynamic = "force-dynamic";

const SSO_STATE_COOKIE = "yunhe_sso_state";

function redirectTo(location: string, cookies: string[] = []): Response {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function loginError(message: string): Response {
  return redirectTo("/login?sso_error=" + encodeURIComponent(message));
}

export async function GET(request: Request) {
  try {
    const db = requireDb();
    const url = new URL(request.url);
    const email = (url.searchParams.get("email") || "").trim().toLowerCase();
    const workspaceId = (url.searchParams.get("workspace") || "").trim();
    const returnTo = sanitizeReturnTo(url.searchParams.get("return_to") || "/");
    let config: SsoConfigRow | null = null;
    if (workspaceId) {
      config = await db.prepare(SSO_SELECT + " WHERE workspace_id = ? AND enabled = 1").bind(workspaceId).first<SsoConfigRow>();
    } else if (email && email.includes("@")) {
      const domain = email.split("@").pop() || "";
      config = await db.prepare(SSO_SELECT + " WHERE enabled = 1 AND lower(email_domain) = ? ORDER BY updated_at DESC LIMIT 1").bind(domain).first<SsoConfigRow>();
    } else {
      return loginError("使用企业 SSO 登录时请先填写企业邮箱。");
    }
    if (!config) return loginError("未找到该邮箱域名或工作空间对应的 SSO 配置，请联系空间管理员。");
    const endpoints = await resolveOidcEndpoints(config);
    const now = Date.now();
    const state = randomToken(24);
    const nonce = randomToken(16);
    const expiresAt = new Date(now + 10 * 60 * 1000).toISOString();
    await db.batch([
      db.prepare("DELETE FROM sso_states WHERE expires_at < ?").bind(new Date(now).toISOString()),
      db.prepare("INSERT INTO sso_states (state, workspace_id, nonce, return_to, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(state, config.workspaceId, nonce, returnTo, expiresAt, new Date(now).toISOString()),
    ]);
    const redirectUri = new URL("/api/auth/sso/callback", url.origin).href;
    const authorize = new URL(endpoints.authorizationEndpoint);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("client_id", config.clientId);
    authorize.searchParams.set("redirect_uri", redirectUri);
    authorize.searchParams.set("scope", "openid email profile");
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("nonce", nonce);
    const cookie = SSO_STATE_COOKIE + "=" + encodeURIComponent(state) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=600" + (isSecureRequest(request) ? "; Secure" : "");
    return redirectTo(authorize.href, [cookie]);
  } catch (error) {
    return loginError(error instanceof Error ? error.message : "SSO 登录发起失败。");
  }
}
