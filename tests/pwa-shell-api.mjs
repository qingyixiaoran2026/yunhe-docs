import assert from "node:assert/strict";

// PWA 应用壳：验证 Worker 以正确的缓存头提供 /sw.js，并可从静态资源访问 manifest 与图标。
// 用法：node tests/pwa-shell-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);

async function get(path) {
  const response = await fetch(base + path, { headers: { accept: "*/*" }, signal: AbortSignal.timeout(15000) });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

const sw = await get("/sw.js");
assert.equal(sw.status, 200, "GET /sw.js 应返回 200");
assert.match(String(sw.headers.get("content-type") || ""), /javascript/, "sw.js Content-Type 应为 JavaScript");
assert.match(String(sw.headers.get("cache-control") || ""), /no-cache/, "sw.js 必须禁用缓存以便及时更新");
assert.equal(sw.headers.get("service-worker-allowed"), "/", "Service-Worker-Allowed 应为根路径");
assert.match(sw.text, /yunhe-shell-/, "sw.js 内容应为云合应用壳 Service Worker");
assert.match(sw.text, /addEventListener\("fetch"/, "sw.js 应注册 fetch 拦截");
pass("Worker 正确提供 /sw.js：JavaScript 类型、no-cache、Service-Worker-Allowed: / 且脚本内容正确");

const manifest = await get("/manifest.webmanifest");
assert.equal(manifest.status, 200, "manifest 应可访问");
const parsed = JSON.parse(manifest.text);
assert.equal(parsed.start_url, "/");
assert.equal(parsed.display, "standalone");
assert.ok(parsed.icons.some((icon) => icon.src === "/icons/icon-192.png"));
assert.ok(parsed.icons.some((icon) => icon.src === "/icons/icon-512.png"));
pass("manifest.webmanifest 可访问且包含 standalone 与 192/512 图标声明");

for (const path of ["/icons/icon-192.png", "/icons/icon-512.png", "/favicon.svg"]) {
  const asset = await get(path);
  assert.equal(asset.status, 200, path + " 应可访问");
}
pass("应用图标与 favicon 静态资源均可访问");
