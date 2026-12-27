import { HttpError } from "./store";
import { clearSessionCookie } from "./session";

// 本地开发模拟登录留下的 cookie，登录本地账号时需要一并清掉，避免身份混用。
export const MOCK_AUTH_COOKIE = "__sites_local_auth";

export function clearMockAuthCookie(): string {
  return `${MOCK_AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function cookiesFor(value: string | null): string[] {
  const list = [clearSessionCookie()];
  return value ? [...list, value] : [...list, clearMockAuthCookie()];
}

export function jsonWithCookies(
  data: unknown,
  status: number,
  cookies: string[]
): Response {
  const headers = new Headers();
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(data), { status, headers });
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请输入邮箱地址。");
  const email = value.trim().toLowerCase();
  if (
    email.length < 5 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)
  )
    throw new HttpError(400, "邮箱格式不正确。");
  return email;
}

// 账号是面向他人展示和搜索的唯一标识；统一转小写，允许用户输入开头的 @。
export function normalizeUsername(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请输入账号。");
  const username = value.trim().replace(/^@+/, "").toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,19}$/.test(username)) {
    throw new HttpError(
      400,
      "账号须为 3–20 位，以字母开头，只能包含小写字母、数字和下划线。"
    );
  }
  return username;
}

export function displayName(value: unknown, email: string): string {
  const raw = typeof value === "string" ? value.trim() : "";
  const fallback = email.split("@")[0].slice(0, 40) || "云合用户";
  const name = (raw || fallback)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 40);
  return name || "云合用户";
}

export function readSessionToken(
  cookieHeader: string | null | undefined,
  parse: (header?: string | null) => Record<string, string>,
  name: string
): string {
  return parse(cookieHeader)[name] ?? "";
}
