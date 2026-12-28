"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BellRing,
  Check,
  Cloud,
  CloudCog,
  Download,
  FolderOpen,
  Info,
  Laptop,
  LoaderCircle,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Sun,
} from "lucide-react";

export const APPEARANCE_STORAGE_KEY = "yunhe.appearance.v1";

export type AppearancePreferences = {
  theme: "light" | "dark" | "system";
  accent: "blue" | "teal" | "violet" | "orange" | "rose";
  glass: boolean;
  glassTransparency: number;
  badge: "number" | "dot";
};

export const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme: "light",
  accent: "blue",
  glass: false,
  glassTransparency: 55,
  badge: "number",
};

const ACCENTS: Array<{
  id: AppearancePreferences["accent"];
  label: string;
  primary: string;
  hover: string;
  active: string;
  bg: string;
  border: string;
}> = [
  {
    id: "blue",
    label: "云合蓝",
    primary: "#3370ff",
    hover: "#245bdb",
    active: "#1f53c7",
    bg: "#e8f0ff",
    border: "#b8ccff",
  },
  {
    id: "teal",
    label: "松石绿",
    primary: "#0f9f8f",
    hover: "#0b8376",
    active: "#096d62",
    bg: "#e2f6f3",
    border: "#a9e0d8",
  },
  {
    id: "violet",
    label: "暮山紫",
    primary: "#7c5cff",
    hover: "#6848e6",
    active: "#593bc9",
    bg: "#f0ecff",
    border: "#d4c8ff",
  },
  {
    id: "orange",
    label: "暖阳橙",
    primary: "#e66a2c",
    hover: "#c9571f",
    active: "#ad491a",
    bg: "#fff0e8",
    border: "#ffd1ba",
  },
  {
    id: "rose",
    label: "玫瑰红",
    primary: "#d94b72",
    hover: "#bd3c60",
    active: "#a23150",
    bg: "#ffe8ee",
    border: "#ffc0cf",
  },
];

function normalizePreferences(value: unknown): AppearancePreferences {
  const raw =
    value && typeof value === "object"
      ? (value as Partial<AppearancePreferences>)
      : {};
  return {
    theme: raw.theme === "dark" || raw.theme === "system" ? raw.theme : "light",
    accent: ACCENTS.some((item) => item.id === raw.accent)
      ? (raw.accent as AppearancePreferences["accent"])
      : "blue",
    glass: Boolean(raw.glass),
    glassTransparency:
      typeof raw.glassTransparency === "number" &&
      Number.isFinite(raw.glassTransparency)
        ? Math.max(0, Math.min(100, Math.round(raw.glassTransparency)))
        : DEFAULT_APPEARANCE.glassTransparency,
    badge: raw.badge === "dot" ? "dot" : "number",
  };
}

export function applyAppearancePreferences(prefs: AppearancePreferences): void {
  const root = document.documentElement;
  const systemDark =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  root.dataset.theme =
    prefs.theme === "dark" || (prefs.theme === "system" && systemDark)
      ? "dark"
      : "light";
  root.dataset.themePreference = prefs.theme;
  root.dataset.glass = prefs.glass ? "on" : "off";
  root.dataset.badge = prefs.badge;
  root.style.setProperty(
    "--glass-surface-opacity",
    Math.round(94 - prefs.glassTransparency * 0.64) + "%"
  );
  root.style.setProperty(
    "--glass-highlight-opacity",
    (0.28 + (1 - prefs.glassTransparency / 100) * 0.34).toFixed(2)
  );
  const accent = ACCENTS.find((item) => item.id === prefs.accent) || ACCENTS[0];
  root.style.setProperty("--lark-primary", accent.primary);
  root.style.setProperty("--lark-primary-hover", accent.hover);
  root.style.setProperty("--lark-primary-active", accent.active);
  root.style.setProperty("--lark-primary-bg", accent.bg);
  root.style.setProperty("--lark-primary-border", accent.border);
  root.style.setProperty("--primary", accent.primary);
  window.dispatchEvent(new Event("yunhe:appearance-change"));
}

type DesktopInfo = Awaited<
  ReturnType<NonNullable<Window["yunheDesktop"]>["info"]>
>;
type UpdateResult = Awaited<
  ReturnType<NonNullable<Window["yunheDesktop"]>["checkForUpdates"]>
>;

export default function AppSettingsClient() {
  const [prefs, setPrefs] = useState<AppearancePreferences>(DEFAULT_APPEARANCE);
  const [loaded, setLoaded] = useState(false);
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);
  const [targetMode, setTargetMode] = useState<"local" | "cloud">("local");
  const [cloudUrl, setCloudUrl] = useState("https://docs.yunhe.workers.dev");
  const [switching, setSwitching] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateResult | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [desktopBusy, setDesktopBusy] = useState("");

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = JSON.parse(
          window.localStorage.getItem(APPEARANCE_STORAGE_KEY) || "null"
        );
        setPrefs(normalizePreferences(stored));
      } catch {
        setPrefs(DEFAULT_APPEARANCE);
      }
      setLoaded(true);
    });
    const bridge = window.yunheDesktop;
    if (bridge) {
      bridge
        .info()
        .then((info) => {
          if (!active) return;
          setDesktopInfo(info);
          setTargetMode(info.mode || "local");
          setCloudUrl(
            info.serverUrl ||
              info.officialServerUrl ||
              "https://docs.yunhe.workers.dev"
          );
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, []);

  function updatePreferences(patch: Partial<AppearancePreferences>) {
    setPrefs((current) => {
      const next = normalizePreferences({ ...current, ...patch });
      try {
        window.localStorage.setItem(
          APPEARANCE_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // localStorage may be unavailable in strict privacy modes.
      }
      applyAppearancePreferences(next);
      return next;
    });
    setNotice("外观设置已保存，并对当前设备立即生效。");
    setError("");
  }

  function resetPreferences() {
    try {
      window.localStorage.removeItem(APPEARANCE_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
    setPrefs(DEFAULT_APPEARANCE);
    applyAppearancePreferences(DEFAULT_APPEARANCE);
    setNotice("已恢复默认外观。");
    setError("");
  }

  async function applyWorkspaceMode() {
    const bridge = window.yunheDesktop;
    if (!bridge || switching) return;
    setSwitching(true);
    setError("");
    setNotice("");
    try {
      await bridge.setWorkspaceMode({ mode: targetMode, cloudUrl });
      setNotice(
        targetMode === "cloud"
          ? "已保存云端工作区配置，应用正在重启并连接服务器…"
          : "已保存本地工作区配置，应用正在重启…"
      );
    } catch (caught) {
      setSwitching(false);
      setError(
        caught instanceof Error ? caught.message : "保存工作区设置失败。"
      );
    }
  }

  async function checkUpdates() {
    const bridge = window.yunheDesktop;
    if (!bridge || checkingUpdate) return;
    setCheckingUpdate(true);
    setError("");
    setUpdateResult(null);
    try {
      setUpdateResult(await bridge.checkForUpdates());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "检查更新失败。");
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function runDesktopAction(key: string, action: () => Promise<unknown>) {
    if (desktopBusy) return;
    setDesktopBusy(key);
    setError("");
    try {
      await action();
      setNotice(key === "lan" ? "局域网访问状态已更新。" : "已打开目录。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "操作失败。");
    } finally {
      setDesktopBusy("");
    }
  }

  const bridge = typeof window !== "undefined" ? window.yunheDesktop : null;

  return (
    <div className="app-settings-page">
      <header className="app-settings-topbar account-topbar">
        <a className="settings-brand" href="/">
          <span>
            <Cloud size={20} />
          </span>
          <strong>云合文档</strong>
          <em>软件设置</em>
        </a>
        <a className="settings-back" href="/">
          <ArrowLeft size={15} />
          返回工作台
        </a>
      </header>

      <main className="app-settings-main">
        <div className="app-settings-heading">
          <span className="settings-kicker">PREFERENCES</span>
          <h1>软件设置</h1>
          <p>调整这台设备上的界面、提醒方式与桌面工作区连接。</p>
        </div>

        {(notice || error) && (
          <div
            className={"settings-banner " + (error ? "error" : "")}
            role={error ? "alert" : "status"}
          >
            {error ? <Info size={16} /> : <Check size={16} />}
            <span>{error || notice}</span>
          </div>
        )}

        <div className="app-settings-layout">
          <nav className="app-settings-nav" aria-label="软件设置分类">
            <a href="#appearance">
              <Palette size={16} />
              外观与主题
            </a>
            <a href="#notifications">
              <BellRing size={16} />
              消息与提醒
            </a>
            {bridge && (
              <a href="#workspace">
                <CloudCog size={16} />
                工作区与更新
              </a>
            )}
          </nav>

          <div className="app-settings-content">
            <section className="app-settings-card" id="appearance">
              <div className="settings-card-head">
                <span>
                  <Sun size={18} />
                </span>
                <div>
                  <h2>外观与主题</h2>
                  <p>
                    主题和强调色只保存在当前设备，不会影响团队空间中的其他成员。
                  </p>
                </div>
              </div>

              <div className="settings-block">
                <div className="settings-block-title">
                  <strong>颜色模式</strong>
                  <small>
                    深色模式适合夜间使用，跟随系统会随电脑外观自动切换。
                  </small>
                </div>
                <div
                  className="settings-segmented"
                  role="radiogroup"
                  aria-label="颜色模式"
                >
                  {[
                    { id: "light" as const, label: "浅色", icon: Sun },
                    { id: "dark" as const, label: "深色", icon: Moon },
                    { id: "system" as const, label: "跟随系统", icon: Monitor },
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        type="button"
                        role="radio"
                        aria-checked={prefs.theme === item.id}
                        className={prefs.theme === item.id ? "active" : ""}
                        key={item.id}
                        onClick={() => updatePreferences({ theme: item.id })}
                      >
                        <Icon size={15} />
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="settings-block">
                <div className="settings-block-title">
                  <strong>强调色</strong>
                  <small>
                    用于主要按钮、选中状态和链接，不改变文档正文中的自定义文字颜色。
                  </small>
                </div>
                <div
                  className="settings-swatches"
                  role="radiogroup"
                  aria-label="强调色"
                >
                  {ACCENTS.map((accent) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={prefs.accent === accent.id}
                      aria-label={accent.label}
                      title={accent.label}
                      className={prefs.accent === accent.id ? "active" : ""}
                      key={accent.id}
                      onClick={() => updatePreferences({ accent: accent.id })}
                    >
                      <i style={{ background: accent.primary }} />
                      <span>{accent.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-row">
                <span className="settings-row-icon">
                  <Sparkles size={17} />
                </span>
                <div className="settings-row-copy">
                  <strong>液态玻璃效果</strong>
                  <small>
                    采用多层高光、折射模糊与边缘反光，让侧栏、顶栏和浮层呈现苹果液态玻璃质感；文档正文仍保持不透明，避免影响阅读。
                  </small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.glass}
                  className={"settings-switch " + (prefs.glass ? "on" : "")}
                  onClick={() => updatePreferences({ glass: !prefs.glass })}
                >
                  <i />
                </button>
              </div>
              {prefs.glass && (
                <div className="settings-glass-panel">
                  <div className="settings-glass-control">
                    <div>
                      <strong>玻璃透明度</strong>
                      <small>
                        数值越高，背景和页面内容透出的越多；默认 55%
                        兼顾通透感与文字可读性。
                      </small>
                    </div>
                    <strong className="settings-glass-value">
                      {prefs.glassTransparency}%
                    </strong>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={prefs.glassTransparency}
                    aria-label="液态玻璃透明度"
                    onChange={(event) =>
                      updatePreferences({
                        glassTransparency: Number(event.target.value),
                      })
                    }
                  />
                  <div className="settings-glass-scale">
                    <span>更通透</span>
                    <span>更清晰</span>
                  </div>
                  <div className="settings-glass-presets">
                    {[
                      { value: 25, label: "克制", hint: "高可读性" },
                      { value: 55, label: "均衡", hint: "推荐" },
                      { value: 80, label: "通透", hint: "更轻盈" },
                    ].map((preset) => (
                      <button
                        type="button"
                        key={preset.value}
                        className={
                          prefs.glassTransparency === preset.value
                            ? "active"
                            : ""
                        }
                        onClick={() =>
                          updatePreferences({
                            glassTransparency: preset.value,
                          })
                        }
                      >
                        <strong>{preset.label}</strong>
                        <small>{preset.hint}</small>
                      </button>
                    ))}
                  </div>
                  <div className="settings-glass-preview" aria-hidden="true">
                    <div className="settings-glass-sample">
                      <Sparkles size={15} />
                      <span>
                        <strong>液态玻璃实时预览</strong>
                        <small>调整滑杆时，实际界面会同步变化</small>
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className="app-settings-card" id="notifications">
              <div className="settings-card-head">
                <span>
                  <BellRing size={18} />
                </span>
                <div>
                  <h2>消息与提醒</h2>
                  <p>
                    未读数量仍会保留在联系人列表和无障碍标签中，这里只改变角标外观。
                  </p>
                </div>
              </div>
              <div className="settings-block">
                <div className="settings-block-title">
                  <strong>未读角标样式</strong>
                  <small>
                    数字适合需要快速了解数量；红点更安静，适合只想看到是否有新消息。
                  </small>
                </div>
                <div className="settings-badge-preview">
                  {[
                    {
                      id: "number" as const,
                      label: "数字角标",
                      hint: "显示 9+ 这样的未读数量",
                    },
                    {
                      id: "dot" as const,
                      label: "红点提示",
                      hint: "只显示是否未读",
                    },
                  ].map((item) => (
                    <button
                      type="button"
                      className={prefs.badge === item.id ? "active" : ""}
                      key={item.id}
                      onClick={() => updatePreferences({ badge: item.id })}
                    >
                      <span className={"badge-demo " + item.id}>
                        {item.id === "number" ? "9+" : ""}
                      </span>
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.hint}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {bridge && (
              <section className="app-settings-card" id="workspace">
                <div className="settings-card-head">
                  <span>
                    <CloudCog size={18} />
                  </span>
                  <div>
                    <h2>桌面工作区与更新</h2>
                    <p>
                      当前版本 {desktopInfo?.version || "读取中…"}
                      。本地模式把数据保存在这台电脑；云端模式让多台设备使用同一个账号下的在线数据。
                    </p>
                  </div>
                </div>

                <div className="settings-workspace-choice">
                  <button
                    type="button"
                    className={targetMode === "local" ? "active" : ""}
                    onClick={() => setTargetMode("local")}
                  >
                    <span>
                      <Laptop size={19} />
                    </span>
                    <strong>本地工作区</strong>
                    <small>离线也能打开，数据只保存在当前电脑</small>
                  </button>
                  <button
                    type="button"
                    className={targetMode === "cloud" ? "active" : ""}
                    onClick={() => setTargetMode("cloud")}
                  >
                    <span>
                      <Cloud size={19} />
                    </span>
                    <strong>云端工作区</strong>
                    <small>电脑、网页和手机共享同一份云端数据</small>
                  </button>
                </div>

                {targetMode === "cloud" && (
                  <label className="settings-field">
                    <span>云端服务器地址</span>
                    <input
                      value={cloudUrl}
                      onChange={(event) => setCloudUrl(event.target.value)}
                      placeholder="https://docs.yunhe.workers.dev"
                      spellCheck={false}
                      inputMode="url"
                      disabled={switching}
                    />
                    <small>
                      官方地址为 docs.yunhe.workers.dev。也可以填写自己部署的
                      Cloudflare Worker 地址，必须使用 HTTPS。
                    </small>
                  </label>
                )}

                {desktopInfo?.managedByEnv && (
                  <div className="settings-warning">
                    <Info size={15} />
                    当前连接方式由环境变量管理，界面修改不会生效。
                  </div>
                )}

                <div className="settings-action-row">
                  <button
                    type="button"
                    className="settings-primary"
                    disabled={
                      switching ||
                      Boolean(desktopInfo?.managedByEnv) ||
                      targetMode === (desktopInfo?.mode || "local")
                    }
                    onClick={() => void applyWorkspaceMode()}
                  >
                    {switching ? (
                      <LoaderCircle size={16} className="spin" />
                    ) : (
                      <RefreshCw size={16} />
                    )}
                    {switching ? "正在保存并重启…" : "应用并重启"}
                  </button>
                  <small>切换不会删除原有数据；重新打开应用后生效。</small>
                </div>

                <div className="settings-divider" />

                <div className="settings-desktop-tools">
                  <div>
                    <strong>应用更新</strong>
                    <small>
                      从 GitHub Release 检查新版本，当前版本{" "}
                      {desktopInfo?.version || "-"}。
                    </small>
                  </div>
                  <button
                    type="button"
                    onClick={() => void checkUpdates()}
                    disabled={checkingUpdate}
                  >
                    {checkingUpdate ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    {checkingUpdate ? "正在检查…" : "检查更新"}
                  </button>
                </div>
                {updateResult && (
                  <div
                    className={
                      "settings-update-result " +
                      (updateResult.updateAvailable ? "available" : "")
                    }
                  >
                    {updateResult.updateAvailable ? (
                      <>
                        <strong>发现新版本 {updateResult.latestVersion}</strong>
                        <p>
                          当前版本 {updateResult.currentVersion}
                          。安装包需要下载并手动安装，
                          应用不会在后台静默替换程序。
                        </p>
                        <a
                          href={updateResult.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          查看版本说明与下载
                        </a>
                      </>
                    ) : (
                      <>
                        <strong>已经是最新版本</strong>
                        <p>
                          当前 {updateResult.currentVersion} 与 GitHub
                          最新版本一致。
                        </p>
                      </>
                    )}
                  </div>
                )}

                <div className="settings-desktop-tools">
                  <div>
                    <strong>本机数据与诊断</strong>
                    <small>打开本地数据或日志目录，便于备份和排查问题。</small>
                  </div>
                  <div className="settings-tool-buttons">
                    <button
                      type="button"
                      disabled={Boolean(desktopBusy)}
                      onClick={() =>
                        void runDesktopAction("data", () =>
                          bridge.openDataDir()
                        )
                      }
                    >
                      <FolderOpen size={15} />
                      数据目录
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(desktopBusy)}
                      onClick={() =>
                        void runDesktopAction("logs", () => bridge.openLogDir())
                      }
                    >
                      <FolderOpen size={15} />
                      日志目录
                    </button>
                  </div>
                </div>

                {desktopInfo?.mode === "local" && (
                  <div className="settings-desktop-tools">
                    <div>
                      <strong>局域网访问</strong>
                      <small>
                        开启后同一 Wi-Fi 下的手机可以连接这台电脑的本地工作区。
                      </small>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(desktopBusy)}
                      onClick={() =>
                        void runDesktopAction("lan", () =>
                          bridge.toggleLanAccess()
                        )
                      }
                    >
                      <Smartphone size={15} />
                      {desktopInfo.lanAccessEnabled ? "关闭" : "开启"}
                    </button>
                  </div>
                )}
              </section>
            )}

            <section className="app-settings-card settings-about-card">
              <div>
                <strong>恢复默认外观</strong>
                <small>
                  恢复浅色、云合蓝、数字角标并关闭液态玻璃，不影响账号和文档。
                </small>
              </div>
              <button
                type="button"
                onClick={resetPreferences}
                disabled={!loaded}
              >
                <RotateCcw size={15} />
                恢复默认
              </button>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
