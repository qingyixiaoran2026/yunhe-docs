import assert from "node:assert/strict";
import {
  isLoopbackHost,
  hasProxyHeaders,
  resolveFallbackHeaderIdentity,
  isTrustedOrigin,
  isSecureRequest,
  formatShareAccessCookie,
  applySecurityHeaders,
} from "../app/server/auth-guard.ts";

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

await check("生产与未显式开启测试开关时一律拒绝 oai-authenticated-user-* 伪造头", () => {
  const headers = new Headers({
    host: "127.0.0.1:8787",
    "oai-authenticated-user-id": "local_seedy",
    "oai-authenticated-user-email": "attacker@evil.example",
  });
  assert.equal(resolveFallbackHeaderIdentity(headers, { isDev: false, allowTestAuthHeaders: false }), null);
  assert.equal(resolveFallbackHeaderIdentity(headers, { isDev: false }), null);
});

await check("公网域名、局域网地址或带反向代理转发头时一律拒绝身份头回退", () => {
  const baseHeaders = {
    "oai-authenticated-user-id": "user_1",
    "oai-authenticated-user-email": "u1@example.com",
  };
  assert.equal(
    resolveFallbackHeaderIdentity(new Headers({ ...baseHeaders, host: "docs.yunhe.workers.dev" }), { isDev: true, allowTestAuthHeaders: true }),
    null,
  );
  assert.equal(
    resolveFallbackHeaderIdentity(new Headers({ ...baseHeaders, host: "192.168.1.20:5173" }), { isDev: true, allowTestAuthHeaders: true }),
    null,
  );
  for (const proxyHeader of ["cf-connecting-ip", "x-forwarded-for", "x-forwarded-host", "true-client-ip", "forwarded"]) {
    const proxied = new Headers({ ...baseHeaders, host: "127.0.0.1:8787", [proxyHeader]: "203.0.113.9" });
    assert.equal(hasProxyHeaders(proxied), true);
    assert.equal(resolveFallbackHeaderIdentity(proxied, { isDev: true, allowTestAuthHeaders: true }), null);
  }
});

await check("仅本机回环且显式处于 DEV 或 ALLOW_TEST_AUTH_HEADERS 时允许本地模拟身份头", () => {
  assert.equal(isLoopbackHost("127.0.0.1:5173"), true);
  assert.equal(isLoopbackHost("localhost:8787"), true);
  assert.equal(isLoopbackHost("[::1]:5173"), true);
  assert.equal(isLoopbackHost("0.0.0.0:5173"), false);
  assert.equal(isLoopbackHost("demo.trycloudflare.com"), false);

  const headers = new Headers({
    host: "127.0.0.1:5173",
    "oai-authenticated-user-id": "local_seedy",
    "oai-authenticated-user-email": "seedy@sites.test",
    "oai-authenticated-user-full-name": encodeURIComponent("云合演示"),
    "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
  });
  const identity = resolveFallbackHeaderIdentity(headers, { isDev: true });
  assert.deepEqual(identity, {
    userId: "local_seedy",
    displayName: "云合演示",
    email: "seedy@sites.test",
    fullName: "云合演示",
  });
});

await check("Origin 同源校验严格匹配协议并防止公网伪造 x-forwarded-host", () => {
  const missingOrigin = new Request("https://docs.yunhe.workers.dev/api/realtime/11111111-1111-1111-1111-111111111111");
  assert.equal(isTrustedOrigin(missingOrigin), false);

  const evilOrigin = new Request("https://docs.yunhe.workers.dev/api/realtime/11111111-1111-1111-1111-111111111111", {
    headers: { origin: "https://evil.example" },
  });
  assert.equal(isTrustedOrigin(evilOrigin), false);

  // HTTPS 站点不得接受 http:// 降级 Origin
  const downgradeOrigin = new Request("https://docs.yunhe.workers.dev/api/files", {
    method: "POST",
    headers: { origin: "http://docs.yunhe.workers.dev" },
  });
  assert.equal(isTrustedOrigin(downgradeOrigin), false);

  // 公网请求伪造 x-forwarded-host 不应被信任
  const spoofedForwarded = new Request("https://docs.yunhe.workers.dev/api/files", {
    method: "POST",
    headers: {
      "x-forwarded-host": "evil.example",
      origin: "https://evil.example",
    },
  });
  assert.equal(isTrustedOrigin(spoofedForwarded), false);

  const validDirect = new Request("https://docs.yunhe.workers.dev/api/realtime/11111111-1111-1111-1111-111111111111", {
    headers: { origin: "https://docs.yunhe.workers.dev" },
  });
  assert.equal(isTrustedOrigin(validDirect), true);

  // 本地 Quick Tunnel（request.url 为回环，代理转发公网 host）仍允许
  const validTunnel = new Request("http://127.0.0.1:8787/api/files", {
    method: "POST",
    headers: {
      host: "demo.trycloudflare.com",
      "x-forwarded-proto": "https",
      origin: "https://demo.trycloudflare.com",
    },
  });
  assert.equal(isTrustedOrigin(validTunnel), true);
});

await check("HTTPS 检测、安全响应头与分享页 Referrer-Policy", () => {
  assert.equal(isSecureRequest(new Request("https://docs.yunhe.workers.dev/api/share-access")), true);
  assert.equal(isSecureRequest(new Request("http://127.0.0.1:8787/api/share-access", { headers: { "x-forwarded-proto": "https" } })), true);
  assert.equal(isSecureRequest(new Request("http://127.0.0.1:5173/api/share-access")), false);

  const secureCookie = formatShareAccessCookie({ name: "yunhe_share_abcd", value: "1234" }, "a".repeat(64), true);
  assert.match(secureCookie, /HttpOnly/);
  assert.match(secureCookie, /SameSite=Lax/);
  assert.match(secureCookie, /; Secure$/);

  const localCookie = formatShareAccessCookie({ name: "yunhe_share_abcd", value: "1234" }, "a".repeat(64), false);
  assert.doesNotMatch(localCookie, /Secure/);

  const htmlReq = new Request("https://docs.yunhe.workers.dev/login");
  const htmlRes = applySecurityHeaders(new Response("<html></html>", { headers: { "content-type": "text/html; charset=utf-8" } }), htmlReq);
  assert.equal(htmlRes.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(htmlRes.headers.get("X-Frame-Options"), "DENY");
  assert.equal(htmlRes.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(htmlRes.headers.get("Strict-Transport-Security") || "", /max-age=31536000/);
  assert.match(htmlRes.headers.get("Content-Security-Policy") || "", /frame-ancestors 'none'/);
  assert.match(htmlRes.headers.get("Content-Security-Policy") || "", /frame-src https:\/\/challenges\.cloudflare\.com blob:;/);

  const shareReq = new Request("https://docs.yunhe.workers.dev/share/secret-token");
  const shareRes = applySecurityHeaders(new Response("<html></html>", { headers: { "content-type": "text/html" } }), shareReq);
  assert.equal(shareRes.headers.get("Referrer-Policy"), "no-referrer");
});

console.log("\n安全鉴权与来源校验测试全部通过：" + passed + " 组");
