"use client";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, LoaderCircle, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { apiRequest } from "../../docs/document-sync";
import "./ai-settings.css";

type Settings = { configured: boolean; baseUrl: string; model: string; updatedAt: string | null; role: string; canManage: boolean };

export default function AiSettingsClient() {
  const [data, setData] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<Settings>("/api/ai/settings")
      .then((result) => {
        if (!active) return;
        setData(result);
        setBaseUrl(result.baseUrl || "");
        setModel(result.model || "");
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "AI 设置加载失败"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function save() {
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await apiRequest<Settings>("/api/ai/settings", { method: "PUT", body: JSON.stringify({ baseUrl: baseUrl.trim() || undefined, model: model.trim() || undefined, apiKey: apiKey.trim() || undefined }) });
      setData((previous) => previous ? { ...previous, configured: true, baseUrl: result.baseUrl || baseUrl, model: result.model || model, updatedAt: result.updatedAt || null } : previous);
      setApiKey("");
      setNotice("AI 设置已保存。成员现在可以在文档和表格中使用 AI 助手。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    } finally { setSaving(false); }
  }

  async function clear() {
    if (saving) return;
    setSaving(true); setError(""); setNotice("");
    try {
      await apiRequest("/api/ai/settings", { method: "PUT", body: JSON.stringify({ clear: true }) });
      setData((previous) => previous ? { ...previous, configured: false, updatedAt: null } : previous);
      setApiKey("");
      setNotice("已清除 AI 配置，成员将无法使用 AI 助手。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "清除失败");
    } finally { setSaving(false); }
  }

  return <div className="ai-settings-page">
    <header className="ai-settings-head">
      <a href="/" className="ai-settings-back" aria-label="返回首页"><ArrowLeft size={18}/></a>
      <Sparkles size={20}/><h1>AI 助手设置</h1>
    </header>
    <main className="ai-settings-card">
      {loading ? <div className="ai-settings-status"><LoaderCircle className="spin" size={20}/><span>正在读取 AI 设置…</span></div>
        : !data ? <div className="ai-settings-error" role="alert">{error || "AI 设置加载失败"}<a href="/login">登录后重试</a></div>
        : <>
          <p className="ai-settings-desc">AI 助手使用当前工作空间配置的 OpenAI 兼容接口（<code>/chat/completions</code>）。API Key 只保存在服务端，不会回传给浏览器；每个成员 5 分钟内最多调用 30 次。</p>
          {!data.canManage && <div className="ai-settings-note"><ShieldCheck size={16}/><span>只有空间管理员可以修改 AI 配置；你可以使用已配置的 AI 助手。</span></div>}
          <div className="ai-settings-state">{data.configured ? <span className="ai-state on"><Check size={14}/>已配置 AI 服务</span> : <span className="ai-state off">尚未配置</span>}{data.updatedAt && <small>最近更新：{new Date(data.updatedAt).toLocaleString("zh-CN")}</small>}</div>
          <label className="ai-settings-field"><span>接口地址 Base URL</span><input type="url" aria-label="AI 接口地址" placeholder="https://api.openai.com/v1（留空使用默认）" value={baseUrl} disabled={!data.canManage} onChange={(event) => setBaseUrl(event.target.value)} maxLength={300}/></label>
          <label className="ai-settings-field"><span>模型名称</span><input type="text" aria-label="AI 模型名称" placeholder="gpt-4o-mini（留空使用默认）" value={model} disabled={!data.canManage} onChange={(event) => setModel(event.target.value)} maxLength={100}/></label>
          <label className="ai-settings-field"><span>API Key{data.configured ? "（留空则保持不变）" : ""}</span><input type="password" aria-label="AI API Key" placeholder={data.configured ? "已配置，如需更换请填写新的 Key" : "至少 8 位，不含空白"} value={apiKey} disabled={!data.canManage} onChange={(event) => setApiKey(event.target.value)} maxLength={500} autoComplete="off"/></label>
          {error && <p className="ai-settings-error" role="alert">{error}</p>}
          {notice && <p className="ai-settings-success" role="status">{notice}</p>}
          {data.canManage && <div className="ai-settings-actions">
            <button type="button" className="ai-save" disabled={saving} onClick={() => void save()}>{saving ? <LoaderCircle className="spin" size={15}/> : <Check size={15}/>}保存设置</button>
            {data.configured && <button type="button" className="ai-clear" disabled={saving} onClick={() => void clear()}><Trash2 size={14}/>清除配置</button>}
          </div>}
        </>}
    </main>
  </div>;
}
