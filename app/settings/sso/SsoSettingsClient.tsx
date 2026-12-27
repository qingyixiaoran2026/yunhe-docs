"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { apiRequest } from "../../docs/document-sync";
import "../ai/ai-settings.css";
import "./sso-settings.css";

type SsoConfig = {
  configured: boolean;
  enabled: boolean;
  issuer: string;
  clientId: string;
  emailDomain: string;
  defaultRole: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  hasClientSecret: boolean;
  role: string;
  canManage: boolean;
};

export default function SsoSettingsClient() {
  const [spaceId, setSpaceId] = useState("");
  const [data, setData] = useState<SsoConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [emailDomain, setEmailDomain] = useState("");
  const [defaultRole, setDefaultRole] = useState("editor");
  const [authorizationEndpoint, setAuthorizationEndpoint] = useState("");
  const [tokenEndpoint, setTokenEndpoint] = useState("");
  const [userinfoEndpoint, setUserinfoEndpoint] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const id = new URLSearchParams(window.location.search).get("spaceId") || "";
    queueMicrotask(() => {
      if (active) setSpaceId(id);
    });
    apiRequest<SsoConfig>(
      "/api/sso/config" + (id ? "?spaceId=" + encodeURIComponent(id) : "")
    )
      .then((result) => {
        if (!active) return;
        setData(result);
        setIssuer(result.issuer || "");
        setClientId(result.clientId || "");
        setEmailDomain(result.emailDomain || "");
        setDefaultRole(result.defaultRole === "viewer" ? "viewer" : "editor");
        setAuthorizationEndpoint(result.authorizationEndpoint || "");
        setTokenEndpoint(result.tokenEndpoint || "");
        setUserinfoEndpoint(result.userinfoEndpoint || "");
        setEnabled(Boolean(result.enabled));
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "SSO 设置加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await apiRequest<SsoConfig>("/api/sso/config", {
        method: "PUT",
        body: JSON.stringify({
          issuer: issuer.trim(),
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim() || undefined,
          emailDomain: emailDomain.trim(),
          defaultRole,
          authorizationEndpoint: authorizationEndpoint.trim(),
          tokenEndpoint: tokenEndpoint.trim(),
          userinfoEndpoint: userinfoEndpoint.trim(),
          enabled,
          spaceId: spaceId || undefined,
        }),
      });
      setClientSecret("");
      setData((previous) =>
        previous
          ? {
              ...previous,
              configured: true,
              enabled,
              issuer: issuer.trim(),
              clientId: clientId.trim(),
              emailDomain: emailDomain.trim().toLowerCase(),
              defaultRole,
              authorizationEndpoint: authorizationEndpoint.trim(),
              tokenEndpoint: tokenEndpoint.trim(),
              userinfoEndpoint: userinfoEndpoint.trim(),
              hasClientSecret: true,
            }
          : previous
      );
      setNotice(
        "SSO 配置已保存。成员可在登录页填写企业邮箱后点击“使用企业 SSO 登录”。"
      );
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
      await apiRequest(
        "/api/sso/config" +
          (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : ""),
        { method: "DELETE" }
      );
      setData((previous) =>
        previous
          ? {
              ...previous,
              configured: false,
              enabled: false,
              issuer: "",
              clientId: "",
              emailDomain: "",
              hasClientSecret: false,
              authorizationEndpoint: "",
              tokenEndpoint: "",
              userinfoEndpoint: "",
            }
          : previous
      );
      setIssuer("");
      setClientId("");
      setClientSecret("");
      setEmailDomain("");
      setAuthorizationEndpoint("");
      setTokenEndpoint("");
      setUserinfoEndpoint("");
      setNotice("已清除 SSO 配置。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "清除失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ai-settings-page">
      <header className="ai-settings-head">
        <a
          href={
            "/settings/audit" +
            (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "")
          }
          className="ai-settings-back"
          aria-label="返回审计日志"
        >
          <ArrowLeft size={18} />
        </a>
        <ShieldCheck size={20} />
        <h1>企业 SSO 设置</h1>
      </header>
      <main className="ai-settings-card">
        {loading ? (
          <div className="ai-settings-status">
            <LoaderCircle className="spin" size={20} />
            <span>正在读取 SSO 设置…</span>
          </div>
        ) : !data ? (
          <div className="ai-settings-error" role="alert">
            {error || "SSO 设置加载失败"}
            <a href="/login">登录后重试</a>
          </div>
        ) : (
          <>
            <p className="ai-settings-desc">
              为当前工作空间接入标准 OpenID
              Connect（OIDC）单点登录。回调地址（Redirect
              URI）请在企业身份提供方中登记为{" "}
              <code>
                {(typeof window !== "undefined" ? window.location.origin : "") +
                  "/api/auth/sso/callback"}
              </code>
              。首次通过 SSO
              登录的成员会自动加入本空间并按“默认角色”授权；Client Secret
              加密存储且不回传浏览器。
            </p>
            {!data.canManage && (
              <div className="ai-settings-note">
                <ShieldCheck size={16} />
                <span>只有空间管理员可以修改 SSO 配置。</span>
              </div>
            )}
            <div className="ai-settings-state">
              {data.configured ? (
                <span className="ai-state on">
                  <Check size={14} />
                  {data.enabled ? "已启用 SSO" : "SSO 已停用"}
                </span>
              ) : (
                <span className="ai-state off">尚未配置 SSO</span>
              )}
            </div>
            <label className="ai-settings-field">
              <span>
                Issuer 地址（用于自动读取 .well-known/openid-configuration）
              </span>
              <input
                type="url"
                aria-label="SSO Issuer"
                placeholder="https://idp.example.com"
                value={issuer}
                disabled={!data.canManage}
                onChange={(event) => setIssuer(event.target.value)}
                maxLength={400}
              />
            </label>
            <label className="ai-settings-field">
              <span>Client ID</span>
              <input
                type="text"
                aria-label="SSO Client ID"
                value={clientId}
                disabled={!data.canManage}
                onChange={(event) => setClientId(event.target.value)}
                maxLength={200}
                autoComplete="off"
              />
            </label>
            <label className="ai-settings-field">
              <span>
                Client Secret
                {data.hasClientSecret ? "（留空则保持不变，已加密存储）" : ""}
              </span>
              <input
                type="password"
                aria-label="SSO Client Secret"
                placeholder={
                  data.hasClientSecret
                    ? "已配置，如需更换请填写新的 Secret"
                    : "4–500 个字符，不含空白"
                }
                value={clientSecret}
                disabled={!data.canManage}
                onChange={(event) => setClientSecret(event.target.value)}
                maxLength={500}
                autoComplete="off"
              />
            </label>
            <label className="ai-settings-field">
              <span>允许自动加入的企业邮箱域名</span>
              <input
                type="text"
                aria-label="企业邮箱域名"
                placeholder="corp.example.com"
                value={emailDomain}
                disabled={!data.canManage}
                onChange={(event) => setEmailDomain(event.target.value)}
                maxLength={180}
                autoComplete="off"
              />
            </label>
            <label className="ai-settings-field">
              <span>新成员默认角色</span>
              <select
                className="sso-select"
                aria-label="默认角色"
                value={defaultRole}
                disabled={!data.canManage}
                onChange={(event) =>
                  setDefaultRole(
                    event.target.value === "viewer" ? "viewer" : "editor"
                  )
                }
              >
                <option value="editor">编辑者（可创建与编辑内容）</option>
                <option value="viewer">查看者（只读）</option>
              </select>
            </label>
            <details className="sso-advanced">
              <summary>
                高级：手动指定 OIDC 端点（可选，留空则使用 Issuer 服务发现）
              </summary>
              <label className="ai-settings-field">
                <span>Authorization Endpoint</span>
                <input
                  type="url"
                  aria-label="授权端点"
                  placeholder="https://idp.example.com/oauth2/authorize"
                  value={authorizationEndpoint}
                  disabled={!data.canManage}
                  onChange={(event) =>
                    setAuthorizationEndpoint(event.target.value)
                  }
                  maxLength={400}
                />
              </label>
              <label className="ai-settings-field">
                <span>Token Endpoint</span>
                <input
                  type="url"
                  aria-label="令牌端点"
                  placeholder="https://idp.example.com/oauth2/token"
                  value={tokenEndpoint}
                  disabled={!data.canManage}
                  onChange={(event) => setTokenEndpoint(event.target.value)}
                  maxLength={400}
                />
              </label>
              <label className="ai-settings-field">
                <span>UserInfo Endpoint</span>
                <input
                  type="url"
                  aria-label="用户信息端点"
                  placeholder="https://idp.example.com/oauth2/userinfo"
                  value={userinfoEndpoint}
                  disabled={!data.canManage}
                  onChange={(event) => setUserinfoEndpoint(event.target.value)}
                  maxLength={400}
                />
              </label>
            </details>
            <label className="sso-check">
              <input
                type="checkbox"
                checked={enabled}
                disabled={!data.canManage}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span>
                启用 SSO 登录（关闭后登录页将无法通过本空间 SSO 登录）
              </span>
            </label>
            <p className="ai-settings-desc sso-callback">
              登录页回调地址：<code>/api/auth/sso/callback</code>
              。成员在登录页填写企业邮箱并点击“使用企业 SSO
              登录”，会按邮箱域名匹配本空间 SSO 配置。
            </p>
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
                  保存 SSO 设置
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
            <p className="sso-tip">
              <KeyRound size={14} />
              登录页企业 SSO
              入口：成员在邮箱栏填写企业邮箱后，点击登录按钮下方的“使用企业 SSO
              登录”。
            </p>
          </>
        )}
      </main>
    </div>
  );
}
