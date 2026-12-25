import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";

// PWA 应用壳离线缓存：校验 manifest / 注册代码 / Worker 响应头，并在模拟 Service Worker 环境中
// 执行 public/sw.js，验证安装预缓存、静态资源缓存优先、导航网络优先与离线回退。
const root = new URL("..", import.meta.url);
let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

const swSource = readFileSync(new URL("public/sw.js", root), "utf8");
const manifest = JSON.parse(readFileSync(new URL("public/manifest.webmanifest", root), "utf8"));
const layoutSource = readFileSync(new URL("app/layout.tsx", root), "utf8");
const registerSource = readFileSync(new URL("app/PwaRegister.tsx", root), "utf8");
const headersSource = readFileSync(new URL("public/_headers", root), "utf8");

await check("PWA 资产与接入：manifest 合法且图标存在，布局挂载注册组件，_headers 对 /sw.js 设置 no-cache", () => {
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(new URL("public" + icon.src, root)), "缺少图标文件: " + icon.src);
  }
  assert.match(layoutSource, /import PwaRegister from "\.\/PwaRegister"/);
  assert.match(layoutSource, /<PwaRegister \/>/);
  assert.match(registerSource, /serviceWorker\.register\("\/sw\.js", \{ scope: "\/" \}\)/);
  assert.match(registerSource, /navigator\.onLine/);
  assert.match(headersSource, /\/sw\.js\r?\n\s+Cache-Control: no-cache, no-store, must-revalidate/);
  assert.match(headersSource, /\/sw\.js\r?\n(?:.*\r?\n)*?\s+Service-Worker-Allowed: \//);
  assert.match(headersSource, /\/_next\/static\/\*\r?\n\s+Cache-Control: public, max-age=31536000, immutable/);
  assert.doesNotThrow(() => new vm.Script(swSource, { filename: "sw.js" }), "sw.js 语法必须有效");
});

const origin = "https://docs.example.test";
const store = new Map();

function normalize(req, ignoreSearch = false) {
  const raw = typeof req === "string" ? req : req.url;
  const url = new URL(raw, origin);
  if (ignoreSearch) url.search = "";
  url.hash = "";
  return url.href;
}

function findEntry(map, req, ignoreSearch) {
  const target = normalize(req, ignoreSearch);
  for (const key of map.keys()) {
    const candidate = ignoreSearch ? normalize(key, true) : key;
    if (candidate === target) return key;
  }
  return null;
}

function openCache(name) {
  if (!store.has(name)) store.set(name, new Map());
  const map = store.get(name);
  return {
    async put(req, response) { map.set(normalize(req), response.clone()); },
    async match(req, options = {}) {
      const key = findEntry(map, req, Boolean(options.ignoreSearch));
      return key ? map.get(key).clone() : undefined;
    },
    async keys() { return [...map.keys()].map((url) => new Request(url)); },
    async delete(req) {
      const key = findEntry(map, req, false);
      return key ? map.delete(key) : false;
    },
  };
}

const caches = {
  async open(name) { return openCache(name); },
  async keys() { return [...store.keys()]; },
  async delete(name) { return store.delete(name); },
  async match(req, options = {}) {
    const ignoreSearch = Boolean(options.ignoreSearch);
    const target = normalize(req, ignoreSearch);
    for (const map of store.values()) {
      for (const [key, response] of map.entries()) {
        const candidate = ignoreSearch ? normalize(key, true) : key;
        if (candidate === target) return response.clone();
      }
    }
    return undefined;
  },
};

let online = true;
const routes = new Map();
const fetchCalls = [];
const HOME_HTML = '<!doctype html><html><head><link rel="stylesheet" href="/_next/static/css/app.css"></head><body><div id="home-shell">云合文档首页壳</div><script src="/_next/static/chunks/app.js"></script></body></html>';
const DOC_HTML = '<!doctype html><html><body><div id="doc-shell">在线文档壳</div><script src="/_next/static/chunks/app.js"></script></body></html>';
routes.set("/", () => new Response(HOME_HTML, { headers: { "content-type": "text/html; charset=utf-8" } }));
routes.set("/docs/doc-1", () => new Response(DOC_HTML, { headers: { "content-type": "text/html; charset=utf-8" } }));
routes.set("/_next/static/chunks/app.js", () => new Response("console.log('app-chunk');", { headers: { "content-type": "text/javascript" } }));
routes.set("/_next/static/css/app.css", () => new Response("body{color:#1f2329}", { headers: { "content-type": "text/css" } }));
routes.set("/manifest.webmanifest", () => new Response(JSON.stringify(manifest), { headers: { "content-type": "application/manifest+json" } }));
routes.set("/api/state", () => new Response('{"ok":true}', { headers: { "content-type": "application/json" } }));
for (const path of ["/favicon.svg", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"]) {
  routes.set(path, () => new Response("asset:" + path, { headers: { "content-type": "application/octet-stream" } }));
}

async function fakeFetch(input) {
  const raw = typeof input === "string" ? input : input.url;
  const url = new URL(raw, origin);
  fetchCalls.push(url.pathname + url.search);
  if (!online) throw new TypeError("Failed to fetch");
  const handler = routes.get(url.pathname + url.search) || routes.get(url.pathname);
  if (!handler) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
  return handler();
}

const listeners = {};
const self = {
  location: { origin, href: origin + "/sw.js" },
  addEventListener(type, fn) { listeners[type] = fn; },
  skipWaiting: async () => {},
  clients: { claim: async () => {} },
  registration: {},
};
const context = vm.createContext({
  self, caches, fetch: fakeFetch, URL, Request, Response, Headers, console, Promise, setTimeout, clearTimeout, TextEncoder, TextDecoder,
});
vm.runInContext(swSource, context, { filename: "sw.js" });

async function dispatchLifecycle(type) {
  const waits = [];
  listeners[type]({ waitUntil(promise) { waits.push(Promise.resolve(promise)); } });
  await Promise.all(waits);
}

async function dispatchFetch(request) {
  let responsePromise;
  listeners.fetch({
    request,
    respondWith(promise) { responsePromise = Promise.resolve(promise); },
  });
  return responsePromise ? await responsePromise : undefined;
}

function navRequest(path) {
  const request = new Request(origin + path, { headers: { accept: "text/html" } });
  Object.defineProperty(request, "mode", { value: "navigate", configurable: true });
  Object.defineProperty(request, "destination", { value: "document", configurable: true });
  return request;
}

await dispatchLifecycle("install");
await dispatchLifecycle("activate");

await check("安装阶段预缓存首页壳及其 _next/static 资源与关键静态文件", async () => {
  const shell = store.get("yunhe-shell-v1");
  assert.ok(shell, "应创建 shell 缓存");
  assert.ok(shell.has(origin + "/"), "应预缓存首页");
  assert.ok(shell.has(origin + "/_next/static/chunks/app.js"), "应从首页 HTML 解析并预缓存 JS");
  assert.ok(shell.has(origin + "/_next/static/css/app.css"), "应从首页 HTML 解析并预缓存 CSS");
  assert.ok(shell.has(origin + "/manifest.webmanifest"));
  assert.ok(shell.has(origin + "/icons/icon-192.png"));
  assert.ok([...store.keys()].every((key) => key.startsWith("yunhe-")), "缓存名统一使用 yunhe- 前缀");
});

await check("静态资源离线可用：已预缓存的 JS 断网时直接命中缓存且不触发网络", async () => {
  online = false;
  const before = fetchCalls.length;
  const response = await dispatchFetch(new Request(origin + "/_next/static/chunks/app.js"));
  assert.ok(response, "静态资源应被 Service Worker 响应");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /app-chunk/);
  assert.equal(fetchCalls.length, before, "命中缓存后不应再请求网络");
  online = true;
});

await check("导航网络优先：在线访问页面会写入运行时缓存，断网重开同页面命中缓存", async () => {
  online = true;
  const onlineResponse = await dispatchFetch(navRequest("/docs/doc-1"));
  assert.ok(onlineResponse);
  assert.match(await onlineResponse.text(), /在线文档壳/);
  assert.ok(store.get("yunhe-runtime-v1").has(origin + "/docs/doc-1"), "在线导航应写入运行时缓存");

  online = false;
  const offlineResponse = await dispatchFetch(navRequest("/docs/doc-1"));
  assert.match(await offlineResponse.text(), /在线文档壳/, "离线访问已缓存文档应返回缓存的 HTML");
  online = true;
});

await check("离线回退：未缓存页面重定向到首页壳，无缓存时返回内置离线提示页", async () => {
  online = false;
  const fallback = await dispatchFetch(navRequest("/docs/never-visited"));
  assert.ok(fallback);
  assert.equal(fallback.status, 302, "未缓存路由离线时应重定向到首页");
  assert.equal(fallback.headers.get("location"), origin + "/");
  const home = await dispatchFetch(navRequest("/"));
  assert.ok(home);
  assert.match(await home.text(), /home-shell/, "首页离线时应返回已缓存的首页壳");

  // 清理全部缓存后，再离线访问应返回内置离线提示页
  for (const name of [...store.keys()]) store.delete(name);
  const offlinePage = await dispatchFetch(navRequest("/"));
  assert.ok(offlinePage);
  const html = await offlinePage.text();
  assert.match(html, /当前处于离线状态/);
  assert.match(html, /重新加载/);
  const noCacheUnknown = await dispatchFetch(navRequest("/docs/never-visited"));
  assert.match(await noCacheUnknown.text(), /当前处于离线状态/, "无首页壳可回退时直接返回离线提示页");
  online = true;
});

await check("排除规则：/api/、/sw.js 与 /share/ 分享页不拦截、不写入离线缓存", async () => {
  let responded = false;
  listeners.fetch({ request: new Request(origin + "/api/state"), respondWith() { responded = true; } });
  assert.equal(responded, false, "/api/ 不应被 Service Worker 拦截");
  listeners.fetch({ request: new Request(origin + "/sw.js"), respondWith() { responded = true; } });
  assert.equal(responded, false, "/sw.js 不应被拦截");
  listeners.fetch({ request: navRequest("/share/token-123"), respondWith() { responded = true; } });
  assert.equal(responded, false, "/share/ 分享页不应写入离线缓存");
});

console.log("\nPWA 应用壳离线缓存测试全部通过：" + passed + " 组");
