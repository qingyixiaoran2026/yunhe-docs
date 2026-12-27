import {
  activity,
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
} from "@/app/server/store";
import {
  SSO_SELECT,
  normalizeSsoUrl,
  optionalSsoUrl,
  ssoEncryptSecret,
  validEmailDomain,
  validSsoClientId,
  validSsoClientSecret,
  type SsoConfigRow,
} from "@/app/server/sso";
import { isEncryptedAiKey } from "@/app/server/ai";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return api(async () => {
    const ctx = await context(
      undefined,
      optionalSpaceId(new URL(request.url).searchParams.get("spaceId"))
    );
    const row = await ctx.db
      .prepare(SSO_SELECT + " WHERE workspace_id = ?")
      .bind(ctx.workspace.id)
      .first<SsoConfigRow>();
    return json({
      configured: Boolean(row),
      enabled: Boolean(row?.enabled),
      issuer: row?.issuer ?? "",
      clientId: row?.clientId ?? "",
      emailDomain: row?.emailDomain ?? "",
      defaultRole: row?.defaultRole ?? "editor",
      authorizationEndpoint: row?.authorizationEndpoint ?? "",
      tokenEndpoint: row?.tokenEndpoint ?? "",
      userinfoEndpoint: row?.userinfoEndpoint ?? "",
      hasClientSecret: Boolean(row),
      role: ctx.workspace.role,
      canManage: ctx.workspace.role === "owner",
    });
  });
}

export async function PUT(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    const issuer = normalizeSsoUrl(input.issuer, "SSO Issuer 地址");
    const clientId = validSsoClientId(input.clientId);
    const emailDomain = validEmailDomain(input.emailDomain);
    const defaultRole = input.defaultRole === "viewer" ? "viewer" : "editor";
    const authorizationEndpoint = optionalSsoUrl(
      input.authorizationEndpoint,
      "授权端点"
    );
    const tokenEndpoint = optionalSsoUrl(input.tokenEndpoint, "令牌端点");
    const userinfoEndpoint = optionalSsoUrl(
      input.userinfoEndpoint,
      "用户信息端点"
    );
    const enabled = input.enabled === false ? 0 : 1;
    const existing = await ctx.db
      .prepare(SSO_SELECT + " WHERE workspace_id = ?")
      .bind(ctx.workspace.id)
      .first<SsoConfigRow>();
    let storedSecret: string;
    if (
      input.clientSecret === undefined ||
      input.clientSecret === null ||
      input.clientSecret === ""
    ) {
      if (!existing)
        throw new HttpError(400, "首次配置 SSO 需要填写 Client Secret。");
      storedSecret = isEncryptedAiKey(existing.clientSecret)
        ? existing.clientSecret
        : await ssoEncryptSecret(ctx.db, existing.clientSecret);
    } else {
      storedSecret = await ssoEncryptSecret(
        ctx.db,
        validSsoClientSecret(input.clientSecret)
      );
    }
    const now = new Date().toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO sso_config (workspace_id, issuer, client_id, client_secret, email_domain, default_role, authorization_endpoint, token_endpoint, userinfo_endpoint, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET issuer = excluded.issuer, client_id = excluded.client_id, client_secret = excluded.client_secret, email_domain = excluded.email_domain, default_role = excluded.default_role, authorization_endpoint = excluded.authorization_endpoint, token_endpoint = excluded.token_endpoint, userinfo_endpoint = excluded.userinfo_endpoint, enabled = excluded.enabled, updated_at = excluded.updated_at"
        )
        .bind(
          ctx.workspace.id,
          issuer,
          clientId,
          storedSecret,
          emailDomain,
          defaultRole,
          authorizationEndpoint,
          tokenEndpoint,
          userinfoEndpoint,
          enabled,
          now,
          now
        ),
      activity(
        ctx,
        "更新了 SSO 配置",
        issuer + " · " + emailDomain + (enabled ? "" : " · 已停用")
      ),
    ]);
    await recordSecurityEvent(
      ctx.db,
      securityEventFromRequest(request, {
        userId: ctx.user.id,
        email: ctx.user.email,
        action: "更新 SSO 配置",
        detail: ctx.workspace.name + " · " + issuer + " · " + emailDomain,
      })
    );
    return json({
      configured: true,
      enabled: Boolean(enabled),
      issuer,
      clientId,
      emailDomain,
      defaultRole,
      authorizationEndpoint,
      tokenEndpoint,
      userinfoEndpoint,
      hasClientSecret: true,
    });
  });
}

export async function DELETE(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context(
      undefined,
      optionalSpaceId(new URL(request.url).searchParams.get("spaceId"))
    );
    owner(ctx);
    const existing = await ctx.db
      .prepare(SSO_SELECT + " WHERE workspace_id = ?")
      .bind(ctx.workspace.id)
      .first<SsoConfigRow>();
    if (existing) {
      await ctx.db.batch([
        ctx.db
          .prepare("DELETE FROM sso_config WHERE workspace_id = ?")
          .bind(ctx.workspace.id),
        activity(ctx, "清除了 SSO 配置", existing.issuer),
      ]);
      await recordSecurityEvent(
        ctx.db,
        securityEventFromRequest(request, {
          userId: ctx.user.id,
          email: ctx.user.email,
          action: "清除 SSO 配置",
          detail: ctx.workspace.name + " · " + existing.issuer,
        })
      );
    }
    return json({ ok: true });
  });
}
