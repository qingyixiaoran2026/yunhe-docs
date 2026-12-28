export type FallbackIdentity = {
  userId: string;
  displayName: string;
  email: string;
  fullName: string | null;
};

const USER_ID_HEADER = "oai-authenticated-user-id";
const USER_EMAIL_HEADER = "oai-authenticated-user-email";
const USER_FULL_NAME_HEADER = "oai-authenticated-user-full-name";
const USER_FULL_NAME_ENCODING_HEADER = "oai-authenticated-user-full-name-encoding";
const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const PROXY_HEADERS = [
  "cf-connecting-ip",
  "x-forwarded-for",
  "x-forwarded-host",
  "true-client-ip",
  "forwarded",
] as const;

export function isLoopbackHost(hostHeader: string | null | undefined): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL("http://" + trimmed);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return LOOPBACK_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

export function hasProxyHeaders(headers: Headers): boolean {
  return PROXY_HEADERS.some((name) => Boolean(headers.get(name)?.trim()));
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export function resolveFallbackHeaderIdentity(
  headers: Headers,
  options: { isDev: boolean; allowTestAuthHeaders?: boolean },
): FallbackIdentity | null {
  if (!options.isDev && !options.allowTestAuthHeaders) return null;
  if (hasProxyHeaders(headers)) return null;
  if (!isLoopbackHost(headers.get("host"))) return null;

  const userId = headers.get(USER_ID_HEADER)?.trim() || "";
  const email = headers.get(USER_EMAIL_HEADER)?.trim() || "";
  if (!userId || !email) return null;

  const encodedFullName = headers.get(USER_FULL_NAME_HEADER);
  const fullName =
    encodedFullName && headers.get(USER_FULL_NAME_ENCODING_HEADER) === PERCENT_ENCODED_UTF8
      ? safeDecodeURIComponent(encodedFullName)
      : null;

  return {
    userId,
    displayName: fullName ?? email,
    email,
    fullName,
  };
}

export function isTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(request.url);
  } catch {
    return false;
  }
  const allowed = new Set<string>([parsedUrl.origin]);
  const isLoopbackUrl = isLoopbackHost(parsedUrl.host);
  const forwardedProtoRaw = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const forwardedProto = forwardedProtoRaw === "https" || forwardedProtoRaw === "http" ? forwardedProtoRaw : null;
  const effectiveProto =
    parsedUrl.protocol === "https:"
      ? "https"
      : isLoopbackUrl && forwardedProto
        ? forwardedProto
        : parsedUrl.protocol.replace(/:$/, "");

  if (isLoopbackUrl) {
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    if (forwardedHost) allowed.add(effectiveProto + "://" + forwardedHost);
  }
  const host = request.headers.get("host")?.trim();
  if (host) {
    allowed.add(effectiveProto + "://" + host);
  }
  return allowed.has(origin);
}

export function isSecureRequest(request: Request): boolean {
  try {
    const parsed = new URL(request.url);
    if (parsed.protocol === "https:") return true;
    if (isLoopbackHost(parsed.host)) {
      const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
      return proto === "https";
    }
    return false;
  } catch {
    return false;
  }
}

export function applySecurityHeaders(response: Response, request: Request): Response {
  if (response.status === 101) return response;
  const headers = new Headers(response.headers);
  if (!headers.has("X-Content-Type-Options")) headers.set("X-Content-Type-Options", "nosniff");
  if (!headers.has("X-Frame-Options")) headers.set("X-Frame-Options", "DENY");
  if (!headers.has("Permissions-Policy")) headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");

  let pathname = "/";
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    // ignore malformed URL
  }
  const isShareRoute = pathname.startsWith("/share/");
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", isShareRoute ? "no-referrer" : "strict-origin-when-cross-origin");
  }
  if (isSecureRequest(request) && !headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  const contentType = (headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("text/html") && !headers.has("Content-Security-Policy")) {
    const csp = isShareRoute
      ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
      : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss: https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
    headers.set("Content-Security-Policy", csp);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function formatShareAccessCookie(
  cookie: { name: string; value: string },
  token: string,
  secure: boolean,
): string {
  return (
    cookie.name +
    "=" +
    cookie.value +
    "; Path=/share/" +
    token +
    "; HttpOnly; SameSite=Lax; Max-Age=604800" +
    (secure ? "; Secure" : "")
  );
}
