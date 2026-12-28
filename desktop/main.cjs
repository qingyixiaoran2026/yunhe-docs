"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  session,
  shell,
} = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const APP_NAME = "云合文档";
const IS_WINDOWS = process.platform === "win32";
const IS_MAC = process.platform === "darwin";
const DEFAULT_DATABASE_ID = "00000000-0000-4000-8000-000000000000";
const OFFICIAL_CLOUD_URL = "https://docs.yunhe.workers.dev";

// Keep data in an ASCII-safe directory on every platform. YUNHE_DESKTOP_DATA_DIR
// can be used for portable setups and for isolated smoke tests. If a host
// security policy blocks the roaming profile, try the home directory and then
// the working directory instead of failing before a window can be shown.
function resolveDataRoot() {
  const override = process.env.YUNHE_DESKTOP_DATA_DIR?.trim();
  if (override) {
    const chosen = path.resolve(override);
    fs.mkdirSync(chosen, { recursive: true });
    fs.accessSync(chosen, fs.constants.W_OK);
    return chosen;
  }
  const candidates = [
    path.join(app.getPath("appData"), "YunheDocs"),
    path.join(os.homedir(), "YunheDocs"),
    path.join(process.cwd(), "YunheDocs"),
  ];
  let lastError = null;
  for (const candidate of candidates) {
    try {
      fs.mkdirSync(candidate, { recursive: true });
      fs.accessSync(candidate, fs.constants.W_OK);
      return candidate;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`无法创建应用数据目录：${lastError?.message || lastError}`);
}

const dataRoot = resolveDataRoot();
app.setPath("userData", dataRoot);
const desktopSettingsPath = path.join(dataRoot, "desktop-settings.json");

function normalizeCloudUrl(raw) {
  const value = String(raw || "")
    .trim()
    .replace(/\/+$/, "");
  if (!value) throw new Error("请输入云端服务器地址。");
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("服务器地址格式不正确。");
  }
  const local =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(local && parsed.protocol === "http:")) {
    throw new Error("云端服务器必须使用 HTTPS（本机测试地址除外）。");
  }
  if (parsed.username || parsed.password) {
    throw new Error("服务器地址不能包含账号或密码。");
  }
  return parsed.origin;
}

function readDesktopSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(desktopSettingsPath, "utf8"));
    const mode = value?.workspaceMode === "cloud" ? "cloud" : "local";
    const cloudUrl = value?.cloudUrl
      ? normalizeCloudUrl(value.cloudUrl)
      : OFFICIAL_CLOUD_URL;
    return { workspaceMode: mode, cloudUrl };
  } catch {
    return { workspaceMode: "local", cloudUrl: OFFICIAL_CLOUD_URL };
  }
}

function writeDesktopSettings(next) {
  const value = {
    workspaceMode: next.workspaceMode === "cloud" ? "cloud" : "local",
    cloudUrl: normalizeCloudUrl(next.cloudUrl || OFFICIAL_CLOUD_URL),
    updatedAt: new Date().toISOString(),
  };
  const temporary = desktopSettingsPath + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temporary, desktopSettingsPath);
  return value;
}

const startupDesktopSettings = readDesktopSettings();
const ENV_LOCAL_MODE = process.env.YUNHE_DESKTOP_LOCAL;
const CLOUD_SERVER_URL = normalizeCloudUrl(
  process.env.YUNHE_CLOUD_URL ||
    startupDesktopSettings.cloudUrl ||
    OFFICIAL_CLOUD_URL
);
const CLOUD_SERVER_ORIGIN = new URL(CLOUD_SERVER_URL).origin;
// 默认使用本地模式，保证当前网络下可以正常打开。用户可在“软件设置”
// 中主动切换到云端工作区；环境变量仍可用于自动化测试和运维覆盖。
const LOCAL_MODE =
  ENV_LOCAL_MODE !== undefined
    ? ENV_LOCAL_MODE !== "0"
    : startupDesktopSettings.workspaceMode !== "cloud";
const DESKTOP_SETTINGS_MANAGED_BY_ENV = Boolean(
  ENV_LOCAL_MODE !== undefined || process.env.YUNHE_CLOUD_URL
);

const runtimeRoot = app.getAppPath();
const stateRoot = path.join(dataRoot, "data", "state");
const d1Persist = path.join(stateRoot, "v3", "d1");
const logsDir = path.join(dataRoot, "logs");
const backendLogPath = path.join(logsDir, "backend.log");
const mainLogPath = path.join(logsDir, "main.log");
const runtimeTmp = path.join(dataRoot, "runtime");
const sidecarTmp = path.join(dataRoot, "tmp");
const configPath = path.join(runtimeRoot, "dist", "server", "wrangler.json");
// Invoke Wrangler's CLI entry directly. Its bin wrapper re-spawns
// process.execPath with Node flags, which Electron's Node mode does not parse
// the same way as a normal Node executable.
const wranglerCli = path.join(
  runtimeRoot,
  "node_modules",
  "wrangler",
  "wrangler-dist",
  "cli.js"
);
const wranglerPreload = path.join(
  runtimeRoot,
  "desktop",
  "wrangler-preload.cjs"
);
const migrationsScript = path.join(runtimeRoot, "desktop", "migrations.mjs");
const drizzleDir = path.join(runtimeRoot, "drizzle");

let mainWindow = null;
let backendProcess = null;
let migrationProcess = null;
let backendOrigin = "";
let backendReady = false;
let lanAccessEnabled = process.env.YUNHE_DESKTOP_LAN === "1";
let switchingBackend = false;
let quitRequested = false;
let quitAllowed = false;
let relaunchOnQuit = false;
let logStream = null;
let desktopBridgeRegistered = false;

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  try {
    if (logStream) logStream.write(line);
  } catch {
    // Logging must never prevent the application from starting.
  }
}

function initializeLogs() {
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(runtimeTmp, { recursive: true });
  fs.mkdirSync(sidecarTmp, { recursive: true });
  try {
    if (
      fs.existsSync(backendLogPath) &&
      fs.statSync(backendLogPath).size > 5 * 1024 * 1024
    ) {
      fs.renameSync(backendLogPath, `${backendLogPath}.old`);
    }
  } catch {
    // A stale log is not a fatal condition.
  }
  fs.writeFileSync(backendLogPath, "");
  logStream = fs.createWriteStream(mainLogPath, { flags: "a" });
}

function appendBackendLog(text) {
  try {
    fs.appendFileSync(
      backendLogPath,
      `\n[desktop ${new Date().toISOString()}] ${String(text).trim()}\n`
    );
  } catch {
    // Ignore diagnostics failures.
  }
}

function sidecarEnvironment(extra = {}) {
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    WRANGLER_SEND_METRICS: "false",
    CLOUDFLARE_CF_FETCH_ENABLED: "false",
    WRANGLER_WRITE_LOGS: "false",
    WRANGLER_LOG_PATH: path.join(runtimeTmp, "wrangler", "logs"),
    WRANGLER_REGISTRY_PATH: path.join(runtimeTmp, "wrangler", "dev-registry"),
    MINIFLARE_REGISTRY_PATH: path.join(runtimeTmp, "wrangler", "registry"),
    // Electron's Node mode may not be allowed to write the OS temp directory
    // on restricted Windows hosts. Keep all sidecar scratch files beside the
    // application's own data instead.
    TEMP: sidecarTmp,
    TMP: sidecarTmp,
    TMPDIR: sidecarTmp,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    ...extra,
  };
}

function createBackendLogFd() {
  return fs.openSync(backendLogPath, "a");
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function probeHttp(url, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = http.get(
      url,
      { agent: false, timeout: timeoutMs },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          if (body.length < 2048) body += chunk;
        });
        response.on("end", () =>
          finish({ status: response.statusCode || 0, body })
        );
        response.on("error", () => finish(null));
      }
    );
    request.on("timeout", () => {
      request.destroy();
      finish(null);
    });
    request.on("error", () => finish(null));
  });
}

function getFreePort(bindHost = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen({ port: 0, host: bindHost }, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

function getLanAccessUrls() {
  if (!lanAccessEnabled || !backendOrigin) return [];
  let port = "";
  try {
    port = new URL(backendOrigin).port;
  } catch {
    return [];
  }
  if (!port) return [];
  const addresses = [];
  const fallbackAddresses = [];
  const isPrivateLan = (address) => {
    if (address.startsWith("10.") || address.startsWith("192.168."))
      return true;
    const match = /^172\.(\d+)\./.exec(address);
    return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
  };
  const isVirtualInterface = (name) =>
    /vmware|virtualbox|vbox|hyper-v|vethernet|docker|wsl|loopback|tailscale|zerotier|^utun|^tun\d|^tap\d/i.test(
      name
    );
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      const isIpv4 = entry.family === "IPv4" || entry.family === 4;
      if (
        !isIpv4 ||
        entry.internal ||
        !entry.address ||
        !isPrivateLan(entry.address)
      )
        continue;
      if (isVirtualInterface(name)) fallbackAddresses.push(entry.address);
      else addresses.push(entry.address);
    }
  }
  const unique = [
    ...new Set(addresses.length > 0 ? addresses : fallbackAddresses),
  ];
  const rank = (address) =>
    address.startsWith("192.168.")
      ? 0
      : address.startsWith("10.")
      ? 1
      : address.startsWith("172.")
      ? 2
      : 3;
  unique.sort((a, b) => rank(a) - rank(b));
  return unique.map((address) => `http://${address}:${port}`);
}

function childHasExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function stopChildTree(child, label) {
  if (!child || childHasExited(child)) return;
  log(`Stopping ${label} process ${child.pid}.`);

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    child.once("exit", finish);

    if (IS_WINDOWS) {
      // Wrangler and Miniflare both launch a Workerd child process. taskkill /T
      // terminates the entire tree so no local server is left behind.
      const killer = spawn(
        "taskkill",
        ["/pid", String(child.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" }
      );
      killer.once("error", () => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Already gone.
        }
      });
    } else {
      // Sidecars are spawned as their own process group on POSIX.
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        try {
          child.kill("SIGTERM");
        } catch {
          // Already gone.
        }
      }
      const forceTimer = setTimeout(() => {
        if (settled) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // Already gone.
        }
      }, 4000);
      forceTimer.unref();
    }

    const safetyTimer = setTimeout(finish, 8000);
    safetyTimer.unref();
  });
  log(`Stopped ${label}.`);
}

async function stopAllSidecars() {
  backendReady = false;
  const backend = backendProcess;
  backendProcess = null;
  const migration = migrationProcess;
  migrationProcess = null;
  await Promise.all([
    stopChildTree(backend, "backend"),
    stopChildTree(migration, "migration"),
  ]);
}

function requestQuit() {
  if (quitRequested) return;
  quitRequested = true;
  stopAllSidecars().finally(() => {
    quitAllowed = true;
    if (relaunchOnQuit) app.relaunch();
    app.quit();
  });
}

function createApplicationMenu() {
  // Windows/Linux 使用应用内的一体化导航，不再显示传统“文件/编辑/视图/窗口/帮助”菜单栏。
  if (!IS_MAC) {
    Menu.setApplicationMenu(null);
    return;
  }
  const fileMenu = {
    label: "文件",
    submenu: [
      {
        label: "打开数据目录",
        click: () => void shell.openPath(path.join(dataRoot, "data")),
      },
      {
        label: "打开日志目录",
        click: () => void shell.openPath(logsDir),
      },
      {
        label: lanAccessEnabled
          ? "关闭手机访问（局域网）"
          : "开启手机访问（局域网）",
        enabled: !switchingBackend,
        click: () => void toggleLanAccess(),
      },
      { type: "separator" },
      IS_MAC
        ? { role: "close", label: "关闭窗口" }
        : { role: "quit", label: "退出云合文档" },
    ],
  };
  const editMenu = {
    label: "编辑",
    submenu: [
      { role: "undo", label: "撤销" },
      { role: "redo", label: "重做" },
      { type: "separator" },
      { role: "cut", label: "剪切" },
      { role: "copy", label: "复制" },
      { role: "paste", label: "粘贴" },
      { role: "delete", label: "删除" },
      { role: "selectAll", label: "全选" },
    ],
  };
  const viewSubmenu = [
    { role: "reload", label: "重新加载" },
    { type: "separator" },
    { role: "resetZoom", label: "实际大小" },
    { role: "zoomIn", label: "放大" },
    { role: "zoomOut", label: "缩小" },
    { type: "separator" },
    { role: "togglefullscreen", label: "切换全屏" },
  ];
  if (!app.isPackaged) {
    viewSubmenu.splice(1, 0, { role: "toggleDevTools", label: "开发者工具" });
  }
  const template = [
    ...(IS_MAC
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: "about", label: `关于${APP_NAME}` },
              { type: "separator" },
              { role: "hide", label: `隐藏${APP_NAME}` },
              { role: "hideOthers", label: "隐藏其他" },
              { role: "unhide", label: "全部显示" },
              { type: "separator" },
              { role: "quit", label: `退出${APP_NAME}` },
            ],
          },
        ]
      : []),
    fileMenu,
    editMenu,
    { label: "视图", submenu: viewSubmenu },
    {
      label: "窗口",
      submenu: [
        { role: "minimize", label: "最小化" },
        ...(IS_MAC
          ? [
              { role: "zoom", label: "缩放" },
              { role: "front", label: "前置全部窗口" },
            ]
          : [{ role: "close", label: "关闭窗口" }]),
      ],
    },
    {
      role: "help",
      label: "帮助",
      submenu: [
        {
          label: "关于云合文档",
          click: () => {
            void dialog.showMessageBox(mainWindow, {
              type: "info",
              title: `关于${APP_NAME}`,
              message: APP_NAME,
              detail:
                `版本 ${app.getVersion()}\n本地优先的中文协作文档与在线表格桌面应用\n\n` +
                `数据目录：${dataRoot}\n运行平台：${process.platform} ${process.arch}`,
              buttons: ["确定"],
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isAppUrl(url) {
  if (!backendOrigin) return false;
  try {
    return new URL(url).origin === backendOrigin;
  } catch {
    return false;
  }
}

function isSplashUrl(url) {
  try {
    const splash = pathToFileURL(
      path.join(runtimeRoot, "desktop", "splash.html")
    );
    return new URL(url).href === splash.href;
  } catch {
    return false;
  }
}

function isExternalUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function registerDesktopBridge() {
  if (desktopBridgeRegistered) return;
  desktopBridgeRegistered = true;
  ipcMain.handle("yunhe:export-pdf", async (event) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      !isAppUrl(event.senderFrame?.url || event.sender.getURL())
    ) {
      throw new Error("仅允许从云合文档窗口导出 PDF。");
    }
    const pdf = await event.sender.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    });
    if (!pdf || pdf.length === 0) throw new Error("未生成有效的 PDF 文件。");
    return pdf;
  });
  const isTrustedSender = (event) =>
    Boolean(
      mainWindow &&
        !mainWindow.isDestroyed() &&
        event.sender === mainWindow.webContents &&
        isAppUrl(event.senderFrame?.url || event.sender.getURL())
    );
  // 自定义标题栏在启动画面阶段也要能最小化、最大化和关闭窗口。
  const isWindowControlSender = (event) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents
    ) {
      return false;
    }
    const url = event.senderFrame?.url || event.sender.getURL();
    return isAppUrl(url) || isSplashUrl(url);
  };
  ipcMain.handle("yunhe:desktop-info", (event) => {
    if (!isTrustedSender(event)) throw new Error("无权读取桌面信息。");
    return {
      lanAccessEnabled: LOCAL_MODE ? lanAccessEnabled : false,
      dataRoot: path.join(dataRoot, "data"),
      logsDir,
      version: app.getVersion(),
      mode: LOCAL_MODE ? "local" : "cloud",
      serverUrl: CLOUD_SERVER_ORIGIN,
      officialServerUrl: OFFICIAL_CLOUD_URL,
      managedByEnv: DESKTOP_SETTINGS_MANAGED_BY_ENV,
    };
  });
  ipcMain.handle("yunhe:set-workspace-mode", async (event, input) => {
    if (!isTrustedSender(event)) throw new Error("无权修改工作区连接。");
    if (DESKTOP_SETTINGS_MANAGED_BY_ENV)
      throw new Error("当前连接方式由环境变量管理，不能在界面中修改。");
    const mode = input?.mode === "cloud" ? "cloud" : "local";
    const cloudUrl = normalizeCloudUrl(
      input?.cloudUrl || startupDesktopSettings.cloudUrl || OFFICIAL_CLOUD_URL
    );
    writeDesktopSettings({ workspaceMode: mode, cloudUrl });
    setTimeout(() => {
      relaunchOnQuit = true;
      requestQuit();
    }, 350);
    return { ok: true, restarting: true, mode, serverUrl: cloudUrl };
  });
  ipcMain.handle("yunhe:check-updates", async (event) => {
    if (!isTrustedSender(event)) throw new Error("无权检查更新。");
    const response = await fetch(
      "https://api.github.com/repos/qingyixiaoran2026/yunhe-docs/releases/latest",
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "YunheDocs-Desktop/" + app.getVersion(),
        },
        signal: AbortSignal.timeout(10_000),
      }
    ).catch(() => null);
    if (!response?.ok) throw new Error("暂时无法连接更新服务，请稍后再试。");
    const release = await response.json().catch(() => null);
    if (!release || typeof release.tag_name !== "string")
      throw new Error("更新服务返回了无法识别的结果。");
    const normalize = (value) =>
      String(value || "")
        .replace(/^v/i, "")
        .split(/[.-]/)
        .slice(0, 3)
        .map((part) => Number.parseInt(part, 10) || 0);
    const current = normalize(app.getVersion());
    const latest = normalize(release.tag_name);
    let updateAvailable = false;
    for (let index = 0; index < 3; index += 1) {
      if ((latest[index] || 0) === (current[index] || 0)) continue;
      updateAvailable = (latest[index] || 0) > (current[index] || 0);
      break;
    }
    return {
      currentVersion: app.getVersion(),
      latestVersion: String(release.tag_name).replace(/^v/i, ""),
      updateAvailable,
      url:
        typeof release.html_url === "string"
          ? release.html_url
          : "https://github.com/qingyixiaoran2026/yunhe-docs/releases",
      publishedAt:
        typeof release.published_at === "string" ? release.published_at : "",
      notes: typeof release.body === "string" ? release.body.slice(0, 800) : "",
    };
  });
  ipcMain.handle("yunhe:open-data-dir", async (event) => {
    if (!isTrustedSender(event)) throw new Error("无权打开数据目录。");
    await shell.openPath(path.join(dataRoot, "data"));
    return { ok: true };
  });
  ipcMain.handle("yunhe:open-log-dir", async (event) => {
    if (!isTrustedSender(event)) throw new Error("无权打开日志目录。");
    await shell.openPath(logsDir);
    return { ok: true };
  });
  ipcMain.handle("yunhe:toggle-lan-access", async (event) => {
    if (!isTrustedSender(event)) throw new Error("无权修改局域网访问。");
    if (!LOCAL_MODE) return { enabled: false };
    await toggleLanAccess();
    return { enabled: lanAccessEnabled };
  });
  ipcMain.on("yunhe:window-minimize", (event) => {
    if (!isWindowControlSender(event)) return;
    mainWindow.minimize();
  });
  ipcMain.handle("yunhe:window-toggle-maximize", (event) => {
    if (!isWindowControlSender(event)) throw new Error("无权限。");
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return { maximized: mainWindow.isMaximized() };
  });
  ipcMain.handle("yunhe:window-is-maximized", (event) => {
    if (!isWindowControlSender(event)) throw new Error("无权限。");
    return { maximized: mainWindow.isMaximized() };
  });
  ipcMain.on("yunhe:window-close", (event) => {
    if (!isWindowControlSender(event)) return;
    mainWindow.close();
  });
}

function guardNavigation(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      void window.loadURL(url);
    } else if (isExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (isExternalUrl(url)) void shell.openExternal(url);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: APP_NAME,
    icon: path.join(runtimeRoot, "build", "icon.png"),
    backgroundColor: "#f2f5ef",
    show: false,
    autoHideMenuBar: true,
    frame: IS_MAC,
    ...(IS_MAC ? { titleBarStyle: "hiddenInset" } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(runtimeRoot, "desktop", "preload.cjs"),
      spellcheck: true,
      devTools: !app.isPackaged || process.argv.includes("--enable-devtools"),
    },
  });
  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  });
  const sendWindowState = () => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send(
        "yunhe:window-state",
        mainWindow.isMaximized()
      );
  };
  mainWindow.on("maximize", sendWindowState);
  mainWindow.on("unmaximize", sendWindowState);
  mainWindow.webContents.on(
    "did-fail-load",
    async (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (
        LOCAL_MODE ||
        !isMainFrame ||
        errorCode === -3 ||
        !validatedURL.startsWith(CLOUD_SERVER_ORIGIN) ||
        quitRequested
      )
        return;
      log(
        `Cloud page failed to load: ${errorCode} ${errorDescription} ${validatedURL}`
      );
      const result = await dialog.showMessageBox(mainWindow, {
        type: "error",
        title: `${APP_NAME}无法连接云端`,
        message: "暂时无法连接云合文档云端服务",
        detail:
          `服务地址：${CLOUD_SERVER_ORIGIN}\n` +
          `错误：${errorDescription || errorCode}\n\n` +
          "请检查网络连接后重试。",
        buttons: ["重试", "切换本地工作区", "退出"],
        defaultId: 0,
        cancelId: 2,
      });
      if (result.response === 0) {
        if (mainWindow && !mainWindow.isDestroyed())
          void mainWindow.loadURL(`${CLOUD_SERVER_ORIGIN}/`);
      } else if (result.response === 1 && !DESKTOP_SETTINGS_MANAGED_BY_ENV) {
        try {
          writeDesktopSettings({
            workspaceMode: "local",
            cloudUrl: startupDesktopSettings.cloudUrl || CLOUD_SERVER_ORIGIN,
          });
          relaunchOnQuit = true;
          requestQuit();
        } catch (error) {
          dialog.showErrorBox(
            APP_NAME,
            "切换本地工作区失败：" + (error?.message || String(error))
          );
        }
      } else {
        requestQuit();
      }
    }
  );
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  guardNavigation(mainWindow);
  void mainWindow.loadFile(path.join(runtimeRoot, "desktop", "splash.html"));
}

async function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function readDatabaseId() {
  try {
    const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
    return (
      config.d1_databases?.find((entry) => entry.binding === "DB")
        ?.database_id || DEFAULT_DATABASE_ID
    );
  } catch {
    return DEFAULT_DATABASE_ID;
  }
}

function assertRuntimeFiles() {
  const required = [
    configPath,
    wranglerCli,
    wranglerPreload,
    migrationsScript,
    path.join(drizzleDir),
  ];
  const missing = required.filter((file) => !fs.existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      `应用资源不完整，缺少：\n${missing.join("\n")}\n请重新安装应用。`
    );
  }
}

async function runMigrations() {
  fs.mkdirSync(d1Persist, { recursive: true });
  fs.mkdirSync(path.join(runtimeTmp, "wrangler", "logs"), { recursive: true });
  fs.mkdirSync(path.join(runtimeTmp, "wrangler", "dev-registry"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(runtimeTmp, "wrangler", "registry"), {
    recursive: true,
  });
  log("Running local database migrations.");
  const logFd = createBackendLogFd();
  let child;
  try {
    child = spawn(
      process.execPath,
      [
        migrationsScript,
        "--d1-persist",
        d1Persist,
        "--database-id",
        readDatabaseId(),
        "--drizzle-dir",
        drizzleDir,
      ],
      {
        cwd: runtimeRoot,
        env: sidecarEnvironment(),
        stdio: ["ignore", logFd, logFd],
        windowsHide: true,
        detached: !IS_WINDOWS,
      }
    );
  } finally {
    fs.closeSync(logFd);
  }
  migrationProcess = child;
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `数据库初始化失败（退出码 ${code ?? signal ?? "unknown"}）。`
            )
          );
      });
    });
  } finally {
    if (migrationProcess === child) migrationProcess = null;
  }
  log("Database migrations completed.");
}

function launchBackend(port, host = "127.0.0.1") {
  const logFd = createBackendLogFd();
  let child;
  try {
    child = spawn(
      process.execPath,
      [
        "--require",
        wranglerPreload,
        wranglerCli,
        "dev",
        "--config",
        configPath,
        "--local",
        "--persist-to",
        stateRoot,
        "--ip",
        host,
        "--port",
        String(port),
        "--inspector-port",
        "0",
      ],
      {
        cwd: runtimeRoot,
        env: sidecarEnvironment(),
        stdio: ["ignore", logFd, logFd],
        windowsHide: true,
        detached: !IS_WINDOWS,
      }
    );
  } finally {
    fs.closeSync(logFd);
  }
  backendProcess = child;
  child.once("exit", (code, signal) => {
    log(`Backend exited (code=${code}, signal=${signal}).`);
    if (backendProcess === child) backendProcess = null;
    if (quitRequested) return;
    if (backendReady) {
      backendReady = false;
      void handleUnexpectedBackendExit(code, signal);
    }
  });
  return child;
}

async function waitForBackend(child, port, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (quitRequested) throw new Error("应用正在退出。");
    if (childHasExited(child)) {
      throw new Error(
        `本地服务启动失败（退出码 ${
          child.exitCode ?? child.signalCode ?? "unknown"
        }）。`
      );
    }
    const response = await probeHttp(
      `http://127.0.0.1:${port}/api/auth/me`,
      1500
    );
    if (response?.status === 200 && response.body.includes('"user"')) {
      return;
    }
    await delay(300);
  }
  throw new Error("等待本地服务启动超时。");
}

async function startBackend({ lan = false } = {}) {
  const host = lan ? "0.0.0.0" : "127.0.0.1";
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    if (quitRequested) throw new Error("应用正在退出。");
    const port = await getFreePort(lan ? "0.0.0.0" : "127.0.0.1");
    backendOrigin = `http://127.0.0.1:${port}`;
    log(
      `Starting backend on ${backendOrigin} (bind ${host}, attempt ${attempt}).`
    );
    const child = launchBackend(port, host);
    try {
      await waitForBackend(child, port);
      if (quitRequested) throw new Error("应用正在退出。");
      backendReady = true;
      lanAccessEnabled = lan;
      log("Backend is ready.");
      return;
    } catch (error) {
      lastError = error;
      log(`Backend attempt ${attempt} failed: ${error.message}`);
      await stopChildTree(child, "backend");
      if (backendProcess === child) backendProcess = null;
    }
  }
  throw lastError || new Error("本地服务启动失败。");
}

async function switchBackend(lan) {
  backendReady = false;
  const previous = backendProcess;
  backendProcess = null;
  await stopChildTree(previous, "backend");
  await startBackend({ lan });
  if (quitRequested) return;
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  log(`Loading ${backendOrigin}/ in the desktop window.`);
  await mainWindow.loadURL(`${backendOrigin}/`);
}

async function toggleLanAccess() {
  if (switchingBackend || !backendReady || quitRequested) return;
  switchingBackend = true;
  const enable = !lanAccessEnabled;
  try {
    await switchBackend(enable);
    if (quitRequested) return;
    if (enable) {
      const urls = getLanAccessUrls();
      if (urls.length === 0) {
        await switchBackend(false);
        throw new Error("没有检测到可供手机访问的局域网 IPv4 地址。");
      }
      log(`LAN access enabled at ${urls.join(", ")}.`);
      await dialog.showMessageBox(mainWindow, {
        type: "info",
        title: "手机访问已开启",
        message: "局域网访问已开启",
        detail:
          "在手机端云合文档点击“连接自己的服务地址”，输入：\n\n" +
          urls.join("\n") +
          "\n\n手机和电脑需连接同一个 Wi-Fi。若 Windows 防火墙询问，请允许专用网络访问。\n" +
          "数据仍只保存在这台电脑上；使用完毕后可在“账号菜单 → 桌面与设备”关闭手机访问。",
        buttons: ["知道了"],
      });
    } else {
      log("LAN access disabled.");
      await dialog.showMessageBox(mainWindow, {
        type: "info",
        title: "手机访问已关闭",
        message: "局域网访问已关闭",
        detail: "本地服务已恢复为仅本机 127.0.0.1 可访问。",
        buttons: ["知道了"],
      });
    }
  } catch (error) {
    log(`LAN access toggle failed: ${error.stack || error}`);
    appendBackendLog(`LAN ACCESS TOGGLE ERROR: ${error.stack || error}`);
    try {
      if (!backendReady && !quitRequested) await switchBackend(false);
    } catch (recoveryError) {
      log(
        `Could not restore local backend: ${
          recoveryError.stack || recoveryError
        }`
      );
    }
    if (!quitRequested) {
      await dialog.showMessageBox(mainWindow, {
        type: "error",
        title: "手机访问设置失败",
        message: "无法切换局域网访问",
        detail: `${
          error.message || error
        }\n\n已尽量恢复为仅本机访问。请查看日志：${backendLogPath}`,
        buttons: ["确定"],
      });
    }
  } finally {
    switchingBackend = false;
    createApplicationMenu();
  }
  return { enabled: lanAccessEnabled };
}

async function handleUnexpectedBackendExit(code, signal) {
  if (quitRequested || !mainWindow || mainWindow.isDestroyed()) return;
  appendBackendLog(
    `Backend exited unexpectedly (code=${code}, signal=${signal}).`
  );
  const result = await dialog.showMessageBox(mainWindow, {
    type: "error",
    title: APP_NAME,
    message: "本地文档服务意外停止",
    detail:
      `退出码：${code ?? signal ?? "unknown"}\n` +
      `日志文件：${backendLogPath}\n\n` +
      "可以重启应用继续使用，已保存的数据不会丢失。",
    buttons: ["重启应用", "退出"],
    defaultId: 0,
    cancelId: 1,
  });
  if (result.response === 0) {
    app.relaunch();
    quitAllowed = true;
    app.exit(0);
  } else {
    requestQuit();
  }
}

async function showStartupError(error) {
  log(`Startup error: ${error.stack || error}`);
  appendBackendLog(`STARTUP ERROR: ${error.stack || error}`);
  if (quitRequested) return;
  try {
    await dialog.showMessageBox(mainWindow, {
      type: "error",
      title: `${APP_NAME}启动失败`,
      message: `${APP_NAME}无法启动`,
      detail:
        `${error.message || error}\n\n` +
        `日志文件：${backendLogPath}\n` +
        "请根据日志排查，或尝试重新安装应用。",
      buttons: ["退出"],
    });
  } finally {
    quitRequested = true;
    await stopAllSidecars();
    quitAllowed = true;
    app.quit();
  }
}

async function bootstrap() {
  initializeLogs();
  if (IS_WINDOWS) app.setAppUserModelId("com.yunhedocs.desktop");
  log(
    `Starting ${APP_NAME} ${app.getVersion()} on ${process.platform}-${
      process.arch
    }.`
  );
  log(`Runtime root: ${runtimeRoot}`);
  log(`Data root: ${dataRoot}`);

  session.defaultSession.setPermissionRequestHandler(
    (webContents, permission, callback) => {
      const allowed = new Set([
        "notifications",
        "clipboard-read",
        "clipboard-sanitized-write",
        "fullscreen",
      ]);
      callback(isAppUrl(webContents.getURL()) && allowed.has(permission));
    }
  );

  registerDesktopBridge();
  createApplicationMenu();
  createWindow();

  try {
    if (!LOCAL_MODE) {
      backendOrigin = CLOUD_SERVER_ORIGIN;
      backendReady = true;
      log(`Cloud mode: loading ${backendOrigin}/ in the desktop window.`);
      await mainWindow.loadURL(`${backendOrigin}/`).catch(() => undefined);
      return;
    }
    assertRuntimeFiles();
    await runMigrations();
    if (quitRequested) return;
    await startBackend({ lan: lanAccessEnabled });
    if (quitRequested) return;
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    log(`Loading ${backendOrigin}/ in the desktop window.`);
    await mainWindow.loadURL(`${backendOrigin}/`);
  } catch (error) {
    await showStartupError(error);
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) void showWindow();
  });

  app.on("before-quit", (event) => {
    if (quitAllowed) return;
    event.preventDefault();
    requestQuit();
  });

  app.on("window-all-closed", () => {
    if (!IS_MAC) app.quit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      if (backendReady && backendOrigin) {
        void mainWindow.loadURL(`${backendOrigin}/`);
      }
    }
  });

  app
    .whenReady()
    .then(bootstrap)
    .catch((error) => {
      appendBackendLog(`FATAL: ${error.stack || error}`);
      dialog.showErrorBox(`${APP_NAME}启动失败`, String(error.stack || error));
      quitAllowed = true;
      app.quit();
    });

  process.on("uncaughtException", (error) => {
    log(`Uncaught exception: ${error.stack || error}`);
  });
  process.on("unhandledRejection", (error) => {
    log(`Unhandled rejection: ${error?.stack || error}`);
  });
}
