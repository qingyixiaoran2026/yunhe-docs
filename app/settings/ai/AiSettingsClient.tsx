"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  Check,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { apiRequest } from "../../docs/document-sync";
import "./ai-settings.css";

type Settings = {
  configured: boolean;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
  role: string;
  canManage: boolean;
};
type Usage = {
  days: number;
  totals: {
    calls: number;
    success: number;
    failed: number;
    chars: number;
    durationMs: number;
  };
  byTask: { task: string; count: number; chars: number }[];
  byDay: { day: string; count: number; chars: number }[];
  byUser: { name: string; count: number; chars: number }[];
  recent: {
    id: string;
    createdAt: string;
    userName: string;
    task: string;
    model: string;
    chars: number;
    ok: boolean;
    errorCode: string | null;
    durationMs: number;
    fileName: string | null;
  }[];
};

const TASK_LABELS: Record<string, string> = {
  polish: "润色",
  translate: "翻译",
  summarize: "摘要",
  formula: "公式生成",
};
const AI_PROVIDERS = {
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
  },
  qwen: {
    label: "通义千问（兼容模式）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  custom: { label: "自定义 OpenAI 兼容服务", baseUrl: "", model: "" },
} as const;

export default function AiSettingsClient() {
  const [spaceId, setSpaceId] = useState("");
  const [data, setData] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [provider, setProvider] = useState<keyof typeof AI_PROVIDERS>("openai");
  const [saving, setSaving] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [usageDays, setUsageDays] = useState(7);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState("");

  useEffect(() => {
    let active = true;
    const id = new URLSearchParams(window.location.search).get("spaceId") || "";
    queueMicrotask(() => {
      if (active) setSpaceId(id);
    });
    apiRequest<Settings>(
      "/api/ai/settings" + (id ? "?spaceId=" + encodeURIComponent(id) : "")
    )
      .then((result) => {
        if (!active) return;
        setData(result);
        setBaseUrl(result.baseUrl || "");
        setModel(result.model || "");
        const lower = (result.baseUrl || "").toLowerCase();
        setProvider(
          lower.includes("deepseek")
            ? "deepseek"
            : lower.includes("dashscope")
            ? "qwen"
            : lower.includes("openai.com")
            ? "openai"
            : "custom"
        );
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "AI 设置加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!data?.canManage) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setUsageLoading(true);
      setUsageError("");
      apiRequest<Usage>(
        `/api/ai/usage?days=${usageDays}` +
          (spaceId ? "&spaceId=" + encodeURIComponent(spaceId) : "")
      )
        .then((result) => {
          if (active) setUsage(result);
        })
        .catch((cause) => {
          if (active)
            setUsageError(
              cause instanceof Error ? cause.message : "用量统计加载失败"
            );
        })
        .finally(() => {
          if (active) setUsageLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [data?.canManage, usageDays, spaceId]);

  function reloadUsage() {
    setUsageLoading(true);
    setUsageError("");
    apiRequest<Usage>(
      `/api/ai/usage?days=${usageDays}` +
        (spaceId ? "&spaceId=" + encodeURIComponent(spaceId) : "")
    )
      .then((result) => setUsage(result))
      .catch((cause) =>
        setUsageError(
          cause instanceof Error ? cause.message : "用量统计加载失败"
        )
      )
      .finally(() => setUsageLoading(false));
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<Settings>("/api/ai/settings", {
        method: "PUT",
        body: JSON.stringify({
          baseUrl: baseUrl.trim() || undefined,
          model: model.trim() || undefined,
          apiKey: apiKey.trim() || undefined,
          spaceId: spaceId || undefined,
        }),
      });
      setData((previous) =>
        previous
          ? {
              ...previous,
              configured: true,
              baseUrl: result.baseUrl || baseUrl,
              model: result.model || model,
              updatedAt: result.updatedAt || null,
            }
          : previous
      );
      setApiKey("");
      setNotice("AI 设置已保存。成员现在可以在文档和表格中使用 AI 助手。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await apiRequest("/api/ai/settings", {
        method: "PUT",
        body: JSON.stringify({ clear: true, spaceId: spaceId || undefined }),
      });
      setData((previous) =>
        previous
          ? { ...previous, configured: false, updatedAt: null }
          : previous
      );
      setApiKey("");
      setNotice("已清除 AI 配置，成员将无法使用 AI 助手。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "清除失败");
    } finally {
      setSaving(false);
    }
  }

  function chooseProvider(next: keyof typeof AI_PROVIDERS) {
    setProvider(next);
    const preset = AI_PROVIDERS[next];
    if (next !== "custom") {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
  }

  const maxDay = usage
    ? Math.max(1, ...usage.byDay.map((item) => item.count))
    : 1;
  const totalTask = usage
    ? Math.max(
        1,
        usage.byTask.reduce((sum, item) => sum + item.count, 0)
      )
    : 1;

  return (
    <div className="ai-settings-page">
      <header className="ai-settings-head">
        <a
          href={spaceId ? "/spaces/" + encodeURIComponent(spaceId) : "/"}
          className="ai-settings-back"
          aria-label="返回空间"
        >
          <ArrowLeft size={18} />
        </a>
        <Sparkles size={20} />
        <h1>AI 助手设置</h1>
        <nav className="ai-settings-nav">
          <a
            href={
              "/settings/audit" +
              (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "")
            }
          >
            审计日志
          </a>
          <a
            href={
              "/settings/sso" +
              (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "")
            }
          >
            SSO 设置
          </a>
        </nav>
      </header>
      <main className="ai-settings-card">
        {loading ? (
          <div className="ai-settings-status">
            <LoaderCircle className="spin" size={20} />
            <span>正在读取 AI 设置…</span>
          </div>
        ) : !data ? (
          <div className="ai-settings-error" role="alert">
            {error || "AI 设置加载失败"}
            <a href="/login">登录后重试</a>
          </div>
        ) : (
          <>
            <p className="ai-settings-desc">
              AI 助手使用当前工作空间配置的 OpenAI 兼容接口（
              <code>/chat/completions</code>）。API Key 会先在服务端用 AES-GCM
              加密再落库，且永远不回传给浏览器；文档润色/翻译/摘要支持流式输出；每个成员
              5 分钟内最多调用 30 次。
            </p>
            {!data.canManage && (
              <div className="ai-settings-note">
                <ShieldCheck size={16} />
                <span>
                  只有空间管理员可以修改 AI 配置和查看用量；你可以使用已配置的
                  AI 助手。
                </span>
              </div>
            )}
            <div className="ai-settings-state">
              {data.configured ? (
                <span className="ai-state on">
                  <Check size={14} />
                  已配置 AI 服务
                </span>
              ) : (
                <span className="ai-state off">尚未配置</span>
              )}
              {data.updatedAt && (
                <small>
                  最近更新：{new Date(data.updatedAt).toLocaleString("zh-CN")}
                </small>
              )}
            </div>
            <label className="ai-settings-field">
              <span>AI 服务提供商</span>
              <select
                aria-label="AI 服务提供商"
                value={provider}
                disabled={!data.canManage}
                onChange={(event) =>
                  chooseProvider(
                    event.target.value as keyof typeof AI_PROVIDERS
                  )
                }
              >
                {Object.entries(AI_PROVIDERS).map(([id, item]) => (
                  <option key={id} value={id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <small>
                DeepSeek、通义千问兼容模式和大多数国内外模型都使用 OpenAI 兼容的{" "}
                <code>/chat/completions</code> 接口；Anthropic、Gemini
                原生协议需要单独适配。
              </small>
            </label>
            <label className="ai-settings-field">
              <span>接口地址 Base URL</span>
              <input
                type="url"
                aria-label="AI 接口地址"
                placeholder="https://api.openai.com/v1（留空使用默认）"
                value={baseUrl}
                disabled={!data.canManage}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  setProvider("custom");
                }}
                maxLength={300}
              />
            </label>
            <label className="ai-settings-field">
              <span>模型名称</span>
              <input
                type="text"
                aria-label="AI 模型名称"
                placeholder="gpt-4o-mini（留空使用默认）"
                value={model}
                disabled={!data.canManage}
                onChange={(event) => setModel(event.target.value)}
                maxLength={100}
              />
            </label>
            <label className="ai-settings-field">
              <span>
                API Key{data.configured ? "（留空则保持不变，已加密存储）" : ""}
              </span>
              <input
                type="password"
                aria-label="AI API Key"
                placeholder={
                  data.configured
                    ? "已配置，如需更换请填写新的 Key"
                    : "至少 8 位，不含空白"
                }
                value={apiKey}
                disabled={!data.canManage}
                onChange={(event) => setApiKey(event.target.value)}
                maxLength={500}
                autoComplete="off"
              />
            </label>
            {error && (
              <p className="ai-settings-error" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="ai-settings-success" role="status">
                {notice}
              </p>
            )}
            {data.canManage && (
              <div className="ai-settings-actions">
                <button
                  type="button"
                  className="ai-save"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    <Check size={15} />
                  )}
                  保存设置
                </button>
                {data.configured && (
                  <button
                    type="button"
                    className="ai-clear"
                    disabled={saving}
                    onClick={() => void clear()}
                  >
                    <Trash2 size={14} />
                    清除配置
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </main>
      {data?.canManage && (
        <section
          className="ai-settings-card ai-usage-card"
          aria-label="AI 用量统计"
        >
          <header className="ai-usage-head">
            <h2>
              <BarChart3 size={17} />
              AI 用量统计
            </h2>
            <div className="ai-usage-controls">
              <select
                aria-label="统计时间范围"
                value={usageDays}
                onChange={(event) => setUsageDays(Number(event.target.value))}
              >
                <option value={1}>最近 1 天</option>
                <option value={7}>最近 7 天</option>
                <option value={30}>最近 30 天</option>
                <option value={90}>最近 90 天</option>
              </select>
              <button
                type="button"
                onClick={reloadUsage}
                disabled={usageLoading}
              >
                {usageLoading ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  <RefreshCw size={14} />
                )}
                刷新
              </button>
            </div>
          </header>
          {usageError && (
            <p className="ai-settings-error" role="alert">
              {usageError}
            </p>
          )}
          {!usage && usageLoading && (
            <div className="ai-settings-status">
              <LoaderCircle className="spin" size={18} />
              <span>正在统计用量…</span>
            </div>
          )}
          {usage && (
            <>
              <div className="ai-usage-stats">
                <div>
                  <strong>{usage.totals.calls}</strong>
                  <span>调用次数</span>
                </div>
                <div>
                  <strong>{usage.totals.success}</strong>
                  <span>成功</span>
                </div>
                <div>
                  <strong>{usage.totals.failed}</strong>
                  <span>失败</span>
                </div>
                <div>
                  <strong>{usage.totals.chars.toLocaleString("zh-CN")}</strong>
                  <span>输入字符数</span>
                </div>
                <div>
                  <strong>
                    {(usage.totals.durationMs / 1000).toFixed(1)}s
                  </strong>
                  <span>累计耗时</span>
                </div>
              </div>
              {usage.totals.calls === 0 ? (
                <p className="ai-usage-empty">
                  最近 {usage.days} 天还没有 AI 调用记录。
                </p>
              ) : (
                <>
                  <div className="ai-usage-grid">
                    <div className="ai-usage-block">
                      <h3>按任务类型</h3>
                      {usage.byTask.map((item) => (
                        <div key={item.task} className="ai-usage-row">
                          <span>{TASK_LABELS[item.task] || item.task}</span>
                          <div className="ai-usage-bar">
                            <i
                              style={{
                                width: `${Math.max(
                                  4,
                                  Math.round((item.count / totalTask) * 100)
                                )}%`,
                              }}
                            />
                          </div>
                          <em>
                            {item.count} 次 ·{" "}
                            {item.chars.toLocaleString("zh-CN")} 字
                          </em>
                        </div>
                      ))}
                      {usage.byTask.length === 0 && (
                        <small className="ai-usage-empty">暂无</small>
                      )}
                    </div>
                    <div className="ai-usage-block">
                      <h3>按成员</h3>
                      {usage.byUser.map((item) => (
                        <div key={item.name} className="ai-usage-user">
                          <span>{item.name}</span>
                          <em>
                            {item.count} 次 ·{" "}
                            {item.chars.toLocaleString("zh-CN")} 字
                          </em>
                        </div>
                      ))}
                      {usage.byUser.length === 0 && (
                        <small className="ai-usage-empty">暂无</small>
                      )}
                    </div>
                  </div>
                  <div className="ai-usage-block">
                    <h3>每日调用次数</h3>
                    <div className="ai-usage-days">
                      {usage.byDay.map((item) => (
                        <div
                          key={item.day}
                          className="ai-usage-day"
                          title={`${item.day}：${item.count} 次，${item.chars} 字`}
                        >
                          <div className="ai-usage-day-bar">
                            <i
                              style={{
                                height: `${Math.max(
                                  6,
                                  Math.round((item.count / maxDay) * 100)
                                )}%`,
                              }}
                            />
                          </div>
                          <span>{item.day.slice(5)}</span>
                          <small>{item.count}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="ai-usage-block">
                    <h3>最近调用记录</h3>
                    <div className="ai-usage-table-wrap">
                      <table className="ai-usage-table">
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>成员</th>
                            <th>任务</th>
                            <th>文档</th>
                            <th>模型</th>
                            <th>字符</th>
                            <th>耗时</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usage.recent.map((row) => (
                            <tr key={row.id}>
                              <td>
                                {new Date(row.createdAt).toLocaleString(
                                  "zh-CN"
                                )}
                              </td>
                              <td>{row.userName}</td>
                              <td>{TASK_LABELS[row.task] || row.task}</td>
                              <td>{row.fileName || "—"}</td>
                              <td>{row.model}</td>
                              <td>{row.chars}</td>
                              <td>{(row.durationMs / 1000).toFixed(1)}s</td>
                              <td>
                                {row.ok ? (
                                  <span className="ai-usage-ok">成功</span>
                                ) : (
                                  <span className="ai-usage-fail">
                                    失败
                                    {row.errorCode ? ` (${row.errorCode})` : ""}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
