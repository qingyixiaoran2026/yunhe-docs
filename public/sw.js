/* 云合文档 PWA 应用壳 Service Worker
 * 策略：
 * - 导航请求（HTML）：网络优先，成功后写入运行时缓存；离线时回退到同 URL 缓存 → 重定向首页壳缓存 → 离线提示页。
 * - 静态资源（/_next/static、图标、字体等）：缓存优先（带哈希的产物不可变），未命中再走网络并回填。
 * - 其他同源 GET（如 RSC 路由载荷）：网络优先，离线回退缓存。
 * - /api/、/sw.js 与 /share/ 分享页不缓存（分享页不写入本机离线缓存）。
 */
const VERSION = "v1";
const CACHE_PREFIX = "yunhe-";
const SHELL_CACHE = "yunhe-shell-" + VERSION;
const RUNTIME_CACHE = "yunhe-runtime-" + VERSION;
const PRECACHE_PATHS = [
  "/",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];
const MAX_RUNTIME_ENTRIES = 80;

function abs(path) {
  return new URL(path, self.location.origin).href;
}

function offlineHtml() {
  return [
    "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">",
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">",
    "<title>云合文档 · 离线</title><style>",
    "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f5f6f7;color:#1f2329;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif}",
    ".offline-box{max-width:420px;margin:20px;padding:28px 26px;background:#fff;border:1px solid #e5e6eb;border-radius:14px;box-shadow:0 8px 30px #1f232914;text-align:center}",
    "h1{margin:0 0 10px;font-size:17px;font-weight:600;color:#1f2329}",
    "p{margin:0 0 18px;font-size:13px;line-height:1.8;color:#646a73}",
    "button{height:36px;padding:0 18px;border:0;border-radius:8px;background:#3370ff;color:#fff;font-size:13px;cursor:pointer}",
    "</style></head><body><div class=\"offline-box\"><h1>当前处于离线状态</h1>",
    "<p>这个页面还没有缓存到本机。已打开过的文档和表格可以离线继续编辑，恢复网络后会自动同步。</p>",
    "<button onclick=\"location.reload()\">重新加载</button></div></body></html>",
  ].join("");
}

function offlineResponse() {
  return new Response(offlineHtml(), {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isExcluded(url) {
  return (
    url.origin !== self.location.origin ||
    url.pathname === "/sw.js" ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/share/")
  );
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.svg" ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(?:js|css|png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf)$/i.test(url.pathname)
  );
}

function isHtmlResponse(response) {
  return (response.headers.get("content-type") || "").toLowerCase().includes("text/html");
}

function sameOriginResponse(response) {
  if (!response.url) return true;
  try { return new URL(response.url).origin === self.location.origin; } catch { return false; }
}

async function trimCache(cache, maxEntries) {
  try {
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    for (const key of keys.slice(0, keys.length - maxEntries)) await cache.delete(key);
  } catch {
    // 清理失败不影响主流程
  }
}

async function matchCached(request) {
  const runtime = await caches.open(RUNTIME_CACHE);
  const hit = await runtime.match(request, { ignoreSearch: true });
  if (hit) return hit;
  return caches.match(request, { ignoreSearch: true });
}

async function shellFallback() {
  const runtime = await caches.open(RUNTIME_CACHE);
  const lastHome = await runtime.match(abs("/"), { ignoreSearch: true });
  if (lastHome) return lastHome;
  const shell = await caches.open(SHELL_CACHE);
  return (await shell.match(abs("/"), { ignoreSearch: true })) || null;
}

async function handleNavigation(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.status === 200 && sameOriginResponse(response) && isHtmlResponse(response)) {
      await cache.put(request, response.clone());
      await trimCache(cache, MAX_RUNTIME_ENTRIES);
    }
    return response;
  } catch {
    return offlineNavigation(request);
  }
}

async function offlineNavigation(request) {
  const cached = await matchCached(request);
  if (cached) return cached;
  const shell = await shellFallback();
  if (!shell) return offlineResponse();
  // 未缓存的路由重定向到首页壳，避免在离线状态展示 404 页面
  const path = new URL(request.url).pathname;
  if (path !== "/" && path !== "/index.html") return Response.redirect(abs("/"), 302);
  return shell;
}

async function handleStatic(request) {
  const cached = await matchCached(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.status === 200 && sameOriginResponse(response)) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone());
      await trimCache(cache, MAX_RUNTIME_ENTRIES);
    }
    return response;
  } catch {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

async function handleRuntime(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (response && response.status === 200 && sameOriginResponse(response) && !contentType.includes("text/event-stream")) {
      await cache.put(request, response.clone());
      await trimCache(cache, MAX_RUNTIME_ENTRIES);
    }
    return response;
  } catch {
    const cached = await matchCached(request);
    if (cached) return cached;
    if (request.mode === "navigate" || request.destination === "document") {
      return offlineNavigation(request);
    }
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await Promise.allSettled(PRECACHE_PATHS.map(async (path) => {
      try {
        const response = await fetch(abs(path), { cache: "no-store" });
        if (response && (response.ok || response.status === 200 || response.type === "opaque")) {
          await shell.put(abs(path), response);
        }
      } catch {
        // 单个预缓存失败不影响安装
      }
    }));
    // 解析首页 HTML 中引用的 _next/static 资源并预缓存，保证首次安装后即可离线打开应用壳
    try {
      const home = await shell.match(abs("/"));
      if (home) {
        const html = await home.text();
        const assets = new Set();
        const pattern = /(?:src|href)="(\/_next\/static\/[^"]+)"/g;
        let match;
        while ((match = pattern.exec(html))) assets.add(match[1]);
        await Promise.allSettled([...assets].map(async (assetPath) => {
          try {
            const response = await fetch(abs(assetPath), { cache: "no-store" });
            if (response && response.status === 200) await shell.put(abs(assetPath), response);
          } catch {
            // ignore
          }
        }));
      }
    } catch {
      // ignore
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== SHELL_CACHE && key !== RUNTIME_CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (!request || request.method !== "GET") return;
  let url;
  try { url = new URL(request.url); } catch { return; }
  if (isExcluded(url)) return;
  if (request.mode === "navigate" || request.destination === "document") {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (isStaticAsset(url)) {
    event.respondWith(handleStatic(request));
    return;
  }
  event.respondWith(handleRuntime(request));
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
