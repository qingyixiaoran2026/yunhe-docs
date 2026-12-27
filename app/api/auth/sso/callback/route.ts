import { requireDb } from "@/app/server/store";
import {
  clearMockAuthCookie,
  displayName,
  normalizeEmail,
} from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import {
  createSession,
  pruneSessions,
  parseCookies,
} from "@/app/server/session";
import {
  SSO_SELECT,
  decodeJwtPayload,
  resolveOidcEndpoints,
  ssoDecryptedSecret,
  type SsoConfigRow,
} from "@/app/server/sso";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";

export const dynamic = "force-dynamic";

const SSO_STATE_COOKIE = "yunhe_sso_state";

function redirectTo(location: string, cookies: string[] = []): Response {
  const headers = new Headers();
  headers.set("Location", location);
  headers.set("Cache-Control", "no-store");
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function clearStateCookie(): string {
  return SSO_STATE_COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
}

function loginError(message: string): Response {
  return redirectTo("/login?sso_error=" + encodeURIComponent(message), [
    clearStateCookie(),
  ]);
}

function sameIssuer(left: string, right: string): boolean {
  return left.replace(/\/+$/, "") === right.replace(/\/+$/, "");
}

export async function GET(request: Request) {
  try {
    const db = requireDb();
    const url = new URL(request.url);
    const providerError = url.searchParams.get("error");
    if (providerError)
      return loginError(
        "SSO 服务返回错误：" +
          (url.searchParams.get("error_description") || providerError).slice(
            0,
            160
          )
      );
    const code = url.searchParams.get("code") || "";
    const state = url.searchParams.get("state") || "";
    if (!code || !state) return loginError("SSO 回调缺少必要参数。");
    const cookieState =
      parseCookies(request.headers.get("cookie"))[SSO_STATE_COOKIE] || "";
    if (!cookieState || cookieState !== state)
      return loginError("SSO 登录会话已失效，请重新发起登录。");
    const stateRow = await db
      .prepare(
        "SELECT state, workspace_id AS workspaceId, nonce, return_to AS returnTo, expires_at AS expiresAt FROM sso_states WHERE state = ? LIMIT 1"
      )
      .bind(state)
      .first<{
        state: string;
        workspaceId: string;
        nonce: string;
        returnTo: string;
        expiresAt: string;
      }>();
    if (!stateRow)
      return loginError("SSO 登录请求不存在或已使用，请重新发起登录。");
    await db
      .prepare("DELETE FROM sso_states WHERE state = ?")
      .bind(state)
      .run();
    if (stateRow.expiresAt < new Date().toISOString())
      return loginError("SSO 登录请求已过期，请重新发起登录。");
    const config = await db
      .prepare(SSO_SELECT + " WHERE workspace_id = ? AND enabled = 1")
      .bind(stateRow.workspaceId)
      .first<SsoConfigRow>();
    if (!config) return loginError("该工作空间的 SSO 配置已停用。");
    const endpoints = await resolveOidcEndpoints(config);
    const clientSecret = await ssoDecryptedSecret(db, config.clientSecret);
    const redirectUri = new URL("/api/auth/sso/callback", url.origin).href;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let tokenData: Record<string, unknown>;
    try {
      const tokenResponse = await fetch(endpoints.tokenEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: config.clientId,
          client_secret: clientSecret,
        }).toString(),
        signal: controller.signal,
      });
      if (!tokenResponse.ok) {
        const detail = await tokenResponse.text().catch(() => "");
        console.error(
          "SSO token error",
          tokenResponse.status,
          detail.slice(0, 200)
        );
        throw new Error(
          "SSO 令牌交换失败（HTTP " + tokenResponse.status + "）。"
        );
      }
      const parsed = (await tokenResponse.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!parsed) throw new Error("SSO 令牌响应格式无效。");
      tokenData = parsed;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError")
        return loginError("连接 SSO 令牌端点超时，请重试。");
      return loginError(
        error instanceof Error ? error.message : "SSO 令牌交换失败。"
      );
    } finally {
      clearTimeout(timer);
    }
    let email = "";
    let name = "";
    const idToken =
      typeof tokenData.id_token === "string" ? tokenData.id_token : "";
    let idClaims: Record<string, unknown> | null = null;
    if (idToken) {
      idClaims = decodeJwtPayload(idToken);
      if (!idClaims) return loginError("SSO 身份令牌格式无效。");
      const issuer = typeof idClaims.iss === "string" ? idClaims.iss : "";
      if (issuer && !sameIssuer(issuer, config.issuer))
        return loginError("SSO 身份令牌签发方不匹配。");
      const audience = Array.isArray(idClaims.aud)
        ? idClaims.aud.map(String)
        : [String(idClaims.aud ?? "")];
      if (!audience.includes(config.clientId))
        return loginError("SSO 身份令牌受众不匹配。");
      if (typeof idClaims.exp === "number" && idClaims.exp * 1000 < Date.now())
        return loginError("SSO 身份令牌已过期。");
      if (idClaims.nonce !== stateRow.nonce)
        return loginError("SSO 身份令牌 nonce 校验失败。");
      if (typeof idClaims.email === "string") email = idClaims.email;
      if (typeof idClaims.name === "string") name = idClaims.name;
      else if (typeof idClaims.preferred_username === "string")
        name = idClaims.preferred_username;
    }
    const accessToken =
      typeof tokenData.access_token === "string" ? tokenData.access_token : "";
    if (endpoints.userinfoEndpoint && accessToken) {
      try {
        const userinfoResponse = await fetch(endpoints.userinfoEndpoint, {
          headers: {
            Authorization: "Bearer " + accessToken,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(8000),
        });
        if (userinfoResponse.ok) {
          const info = (await userinfoResponse
            .json()
            .catch(() => null)) as Record<string, unknown> | null;
          if (info) {
            if (typeof info.email === "string" && info.email)
              email = info.email;
            if (typeof info.name === "string" && info.name) name = info.name;
            else if (
              typeof info.preferred_username === "string" &&
              info.preferred_username
            )
              name = info.preferred_username;
          }
        }
      } catch {
        // userinfo 获取失败时回退到 id_token 声明
      }
    }
    if (!email) return loginError("SSO 未返回邮箱地址，无法创建或匹配账号。");
    let normalized: string;
    try {
      normalized = normalizeEmail(email);
    } catch {
      return loginError("SSO 返回的邮箱格式无效。");
    }
    const now = new Date().toISOString();
    const existing = await db
      .prepare(
        "SELECT id, name, email FROM users WHERE lower(email) = ? LIMIT 1"
      )
      .bind(normalized)
      .first<{ id: string; name: string; email: string }>();
    let user = existing;
    if (!user) {
      const userId = crypto.randomUUID();
      const display = displayName(name, normalized);
      const username = "sso_" + userId.replaceAll("-", "").slice(0, 12);
      await db.batch([
        db
          .prepare(
            "INSERT INTO users (id, name, email, username, active_workspace_id, created_at) VALUES (?, ?, ?, ?, ?, ?)"
          )
          .bind(userId, display, normalized, username, config.workspaceId, now),
        db
          .prepare(
            "INSERT INTO memberships (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, user_id) DO NOTHING"
          )
          .bind(config.workspaceId, userId, config.defaultRole, now),
      ]);
      user = { id: userId, name: display, email: normalized };
      await recordSecurityEvent(
        db,
        securityEventFromRequest(request, {
          userId,
          email: normalized,
          action: "注册账号",
          detail: "通过 SSO 自动创建",
        })
      );
    } else {
      await db.batch([
        db
          .prepare(
            "INSERT INTO memberships (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, user_id) DO NOTHING"
          )
          .bind(config.workspaceId, user.id, config.defaultRole, now),
        db
          .prepare("UPDATE users SET active_workspace_id = ? WHERE id = ?")
          .bind(config.workspaceId, user.id),
      ]);
    }
    await pruneSessions(db);
    const session = await createSession(db, user.id, isSecureRequest(request));
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: user.id,
        email: normalized,
        action: "SSO 登录",
        detail: "工作空间 " + config.workspaceId + " · " + config.issuer,
      })
    );
    const location =
      stateRow.returnTo && stateRow.returnTo !== "/"
        ? stateRow.returnTo
        : "/spaces/" + encodeURIComponent(config.workspaceId);
    const secure = isSecureRequest(request) ? "; Secure" : "";
    const stateCookie =
      SSO_STATE_COOKIE +
      "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" +
      secure;
    const headers = new Headers();
    headers.set("Location", location);
    headers.set("Cache-Control", "no-store");
    for (const cookie of [session.cookie, stateCookie, clearMockAuthCookie()])
      headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 302, headers });
  } catch (error) {
    console.error(
      "SSO callback failed",
      error instanceof Error ? error.message : "unknown"
    );
    return loginError("SSO 登录失败，请稍后重试或联系空间管理员。");
  }
}
