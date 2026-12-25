import { decryptAiKey, encryptAiKey, isEncryptedAiKey } from "./ai";
import { HttpError } from "./store";

export type SsoConfigRow = {
  workspaceId: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  emailDomain: string;
  defaultRole: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  enabled: number;
};

export const SSO_SELECT = "SELECT workspace_id AS workspaceId, issuer, client_id AS clientId, client_secret AS clientSecret, email_domain AS emailDomain, default_role AS defaultRole, authorization_endpoint AS authorizationEndpoint, token_endpoint AS tokenEndpoint, userinfo_endpoint AS userinfoEndpoint, enabled FROM sso_config";

export function normalizeSsoUrl(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 400) throw new HttpError(400, label + "无效。");
  const raw = value.trim().replace(/\/+$/, "");
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new HttpError(400, label + "无效。"); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new HttpError(400, label + "仅支持 http/https。");
  if (parsed.username || parsed.password) throw new HttpError(400, label + "不能包含账号密码。");
  return raw;
}

export function optionalSsoUrl(value: unknown, label: string): string {
  if (value === undefined || value === null || value === "") return "";
  return normalizeSsoUrl(value, label);
}

export function validEmailDomain(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请填写企业邮箱域名。");
  const domain = value.trim().toLowerCase().replace(/^@/, "");
  if (!domain || domain.length > 180 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    throw new HttpError(400, "企业邮箱域名格式不正确（例如 corp.example.com）。");
  }
  return domain;
}

export function validSsoClientId(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请填写 SSO Client ID。");
  const id = value.trim();
  if (!id || id.length > 200 || /[\s\u0000-\u001f\u007f]/.test(id)) throw new HttpError(400, "SSO Client ID 无效（1–200 个字符，不能包含空白）。");
  return id;
}

export function validSsoClientSecret(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请填写 SSO Client Secret。");
  const secret = value.trim();
  if (secret.length < 4 || secret.length > 500 || /[\s\u0000-\u001f\u007f]/.test(secret)) throw new HttpError(400, "SSO Client Secret 无效（4–500 个字符，不能包含空白）。");
  return secret;
}

export function sanitizeReturnTo(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\") || raw.length > 500) return "/";
  if (raw.startsWith("/login") || raw.startsWith("/api/")) return "/";
  return raw;
}

export async function ssoDecryptedSecret(db: D1Database, stored: string): Promise<string> {
  return isEncryptedAiKey(stored) ? decryptAiKey(db, stored) : stored;
}

export async function ssoEncryptSecret(db: D1Database, plain: string): Promise<string> {
  return encryptAiKey(db, plain);
}

export async function resolveOidcEndpoints(config: Pick<SsoConfigRow, "issuer" | "authorizationEndpoint" | "tokenEndpoint" | "userinfoEndpoint">): Promise<{ authorizationEndpoint: string; tokenEndpoint: string; userinfoEndpoint: string }> {
  if (config.authorizationEndpoint && config.tokenEndpoint) {
    return { authorizationEndpoint: config.authorizationEndpoint, tokenEndpoint: config.tokenEndpoint, userinfoEndpoint: config.userinfoEndpoint || "" };
  }
  const discoveryUrl = config.issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(discoveryUrl, { headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) throw new HttpError(502, "无法读取 SSO 服务发现文档（HTTP " + response.status + "）。");
    const doc = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!doc) throw new HttpError(502, "SSO 服务发现文档格式无效。");
    const authorizationEndpoint = config.authorizationEndpoint || normalizeSsoUrl(doc.authorization_endpoint, "授权端点");
    const tokenEndpoint = config.tokenEndpoint || normalizeSsoUrl(doc.token_endpoint, "令牌端点");
    const userinfoEndpoint = config.userinfoEndpoint || optionalSsoUrl(doc.userinfo_endpoint, "用户信息端点");
    return { authorizationEndpoint, tokenEndpoint, userinfoEndpoint };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && error.name === "AbortError") throw new HttpError(504, "读取 SSO 服务发现文档超时。");
    throw new HttpError(502, "无法连接 SSO 服务，请检查 Issuer 地址或网络。");
  } finally {
    clearTimeout(timer);
  }
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}
