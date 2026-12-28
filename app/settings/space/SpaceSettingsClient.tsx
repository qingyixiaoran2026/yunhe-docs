"use client";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Cloud,
  FileSearch,
  Folder,
  KeyRound,
  LoaderCircle,
  Palette,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import "./space-settings.css";

type Workspace = {
  id: string;
  name: string;
  role: string;
  description: string;
  colorStyle: string;
  personal: boolean;
  memberCount: number;
  fileCount: number;
};

const COLORS = [
  { id: "blue", label: "云蓝" },
  { id: "green", label: "松绿" },
  { id: "orange", label: "暖橙" },
  { id: "violet", label: "雾紫" },
  { id: "rose", label: "玫瑰" },
  { id: "slate", label: "岩灰" },
];

function SpaceAvatar({
  personal,
  color,
  large = false,
}: {
  personal: boolean;
  color: string;
  large?: boolean;
}) {
  return (
    <span
      className={
        "space-settings-avatar workspace-style-" +
        color +
        (large ? " large" : "")
      }
    >
      {personal ? "我" : <Folder size={large ? 29 : 18} strokeWidth={1.7} />}
    </span>
  );
}

export default function SpaceSettingsClient() {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState("blue");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const applyWorkspace = useCallback((next: Workspace) => {
    setWorkspace(next);
    setName(
      next.personal && next.name === "我的协作空间" ? "我的空间" : next.name
    );
    setDescription(next.description || "");
    setColor(next.colorStyle || "blue");
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const id =
        new URLSearchParams(window.location.search).get("spaceId") || "";
      fetch(
        "/api/workspace" + (id ? "?spaceId=" + encodeURIComponent(id) : ""),
        { cache: "no-store" }
      )
        .then(async (response) => {
          if (response.status === 401) {
            window.location.assign(
              "/login?return_to=" +
                encodeURIComponent(
                  window.location.pathname + window.location.search
                )
            );
            return null;
          }
          const body = (await response.json().catch(() => ({}))) as {
            workspace?: Workspace;
            error?: string;
          };
          if (!response.ok || !body.workspace)
            throw new Error(body.error || "空间设置加载失败。");
          return body.workspace;
        })
        .then((next) => {
          if (next) applyWorkspace(next);
        })
        .catch((cause) =>
          setError(
            cause instanceof Error ? cause.message : "空间设置加载失败。"
          )
        )
        .finally(() => setLoading(false));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [applyWorkspace]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!workspace || busy) return;
    if (!name.trim()) {
      setError("空间名称不能为空。");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/workspace", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          spaceId: workspace.personal ? undefined : workspace.id,
          name: name.trim(),
          description,
          colorStyle: color,
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        workspace?: Workspace;
        error?: string;
      };
      if (!response.ok || !body.workspace)
        throw new Error(body.error || "保存失败。");
      applyWorkspace(body.workspace);
      setNotice("空间设置已保存。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败。");
    } finally {
      setBusy(false);
    }
  }

  async function removeOrLeave() {
    if (!workspace || workspace.personal || deleting) return;
    setDeleting(true);
    setError("");
    try {
      const response = await fetch(
        "/api/workspace?spaceId=" + encodeURIComponent(workspace.id),
        { method: "DELETE" }
      );
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "操作失败。");
      window.location.assign("/spaces");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败。");
      setDeleting(false);
    }
  }

  const owner = workspace?.role === "owner";
  const backHref = workspace?.personal
    ? "/"
    : workspace
    ? "/spaces/" + encodeURIComponent(workspace.id)
    : "/spaces";
  const displayName =
    workspace?.personal && workspace.name === "我的协作空间"
      ? "我的空间"
      : workspace?.name || "空间设置";

  return (
    <div className="space-settings-page">
      <header className="space-settings-topbar">
        <a className="space-settings-brand" href="/">
          <span>
            <Cloud size={21} />
          </span>
          <strong>云合文档</strong>
        </a>
        <a className="space-settings-back" href={backHref}>
          <ArrowLeft size={15} />
          返回空间
        </a>
      </header>
      <main className="space-settings-main">
        {loading ? (
          <div className="space-settings-state">
            <LoaderCircle className="spin" size={25} />
            <p>正在读取空间设置…</p>
          </div>
        ) : !workspace ? (
          <div className="space-settings-state">
            <X size={25} />
            <h1>无法打开空间设置</h1>
            <p>{error || "空间不存在或你没有权限。"}</p>
            <a href="/spaces">返回团队空间</a>
          </div>
        ) : (
          <>
            <div className="space-settings-heading">
              <div className="space-settings-preview">
                <SpaceAvatar
                  personal={workspace.personal}
                  color={color}
                  large
                />
                <div>
                  <span>
                    {workspace.personal
                      ? "个人空间"
                      : owner
                      ? "我管理的共享空间"
                      : "我加入的共享空间"}
                  </span>
                  <h1>{displayName}</h1>
                  <p>
                    {description ||
                      (workspace.personal
                        ? "这是你的个人空间，可以自定义名称、说明和主题颜色。"
                        : "共享空间的名称、说明和颜色会显示在团队空间目录和侧栏中。")}
                  </p>
                </div>
              </div>
              <div className="space-settings-stats">
                <span>
                  <Users size={15} />
                  {workspace.memberCount} 位成员
                </span>
                <span>
                  <Folder size={15} />
                  {workspace.fileCount} 个项目
                </span>
                <span>
                  <ShieldCheck size={15} />
                  {workspace.personal
                    ? "仅自己所有"
                    : owner
                    ? "队长 · 可管理"
                    : workspace.role === "editor"
                    ? "成员 · 可编辑"
                    : "成员 · 只读"}
                </span>
              </div>
            </div>

            <form
              className="space-settings-card"
              onSubmit={(event) => void save(event)}
            >
              <div className="space-settings-card-head">
                <div>
                  <h2>基础资料</h2>
                  <p>
                    这些信息只用于标识空间，不会改变空间中的文件和成员权限。
                  </p>
                </div>
                {!owner && <em>只读</em>}
              </div>
              <label className="space-settings-field">
                <span>空间名称</span>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={50}
                  disabled={!owner}
                  placeholder={
                    workspace.personal ? "我的空间" : "输入共享空间名称"
                  }
                />
                <small>{name.length}/50</small>
              </label>
              <label className="space-settings-field">
                <span>空间说明</span>
                <textarea
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={300}
                  disabled={!owner}
                  rows={3}
                  placeholder="例如：产品设计组的方案、排期与共享资料"
                />
                <small>{description.length}/300</small>
              </label>
              <fieldset className="space-settings-colors" disabled={!owner}>
                <legend>
                  <Palette size={15} />
                  主题颜色
                </legend>
                <div>
                  {COLORS.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      className={
                        (color === item.id ? "selected " : "") +
                        "workspace-style-" +
                        item.id
                      }
                      aria-label={item.label}
                      title={item.label}
                      onClick={() => setColor(item.id)}
                    >
                      <SpaceAvatar
                        personal={workspace.personal}
                        color={item.id}
                      />
                      {color === item.id && <Check size={13} />}
                    </button>
                  ))}
                </div>
                <small>颜色会用于侧栏空间头像、团队空间卡片和设置页。</small>
              </fieldset>
              {error && <p className="space-settings-alert error">{error}</p>}
              {notice && (
                <p className="space-settings-alert success">
                  <Check size={15} />
                  {notice}
                </p>
              )}
              {owner && (
                <div className="space-settings-actions">
                  <button
                    type="submit"
                    className="space-settings-primary"
                    disabled={busy}
                  >
                    {busy ? (
                      <LoaderCircle size={16} className="spin" />
                    ) : (
                      <Check size={16} />
                    )}
                    保存空间设置
                  </button>
                </div>
              )}
            </form>

            {owner && (
              <section className="space-settings-card space-admin-links">
                <div className="space-settings-card-head">
                  <div>
                    <h2>空间高级管理</h2>
                    <p>
                      配置当前空间的 AI 模型与用量、企业单点登录（OIDC SSO）以及操作与安全审计日志。
                    </p>
                  </div>
                </div>
                <div className="space-admin-grid">
                  <a
                    className="space-admin-item"
                    href={
                      "/settings/ai" +
                      (workspace.personal
                        ? ""
                        : "?spaceId=" + encodeURIComponent(workspace.id))
                    }
                  >
                    <span className="space-admin-icon ai">
                      <Sparkles size={18} />
                    </span>
                    <div>
                      <strong>AI 助手与用量</strong>
                      <small>配置模型接口、加密密钥并查看调用统计</small>
                    </div>
                    <ArrowUpRight size={15} />
                  </a>
                  <a
                    className="space-admin-item"
                    href={
                      "/settings/sso" +
                      (workspace.personal
                        ? ""
                        : "?spaceId=" + encodeURIComponent(workspace.id))
                    }
                  >
                    <span className="space-admin-icon sso">
                      <KeyRound size={18} />
                    </span>
                    <div>
                      <strong>企业 SSO 单点登录</strong>
                      <small>绑定 OIDC 身份提供方与企业邮箱域名</small>
                    </div>
                    <ArrowUpRight size={15} />
                  </a>
                  <a
                    className="space-admin-item"
                    href={
                      "/settings/audit" +
                      (workspace.personal
                        ? ""
                        : "?spaceId=" + encodeURIComponent(workspace.id))
                    }
                  >
                    <span className="space-admin-icon audit">
                      <FileSearch size={18} />
                    </span>
                    <div>
                      <strong>审计后台与日志导出</strong>
                      <small>检索协作动态与安全事件并导出 CSV</small>
                    </div>
                    <ArrowUpRight size={15} />
                  </a>
                </div>
              </section>
            )}

            {!workspace.personal && (
              <section className="space-settings-danger">
                <div>
                  <h2>{owner ? "解散共享空间" : "退出共享空间"}</h2>
                  <p>
                    {owner
                      ? "解散后，空间内所有文件、版本、评论、权限和成员关系都会被移除，其他成员会自动退出并收到系统通知。此操作不可恢复。"
                      : "退出后你将无法继续访问这个共享空间及其中的文件，队长和你会收到系统通知。"}
                  </p>
                </div>
                {!confirmDelete ? (
                  <button
                    type="button"
                    className="space-danger-button"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={15} />
                    {owner ? "解散空间" : "退出空间"}
                  </button>
                ) : (
                  <div className="space-danger-confirm">
                    <span>
                      {owner ? "确认永久解散这个空间？" : "确认退出这个空间？"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      disabled={deleting}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="confirm"
                      onClick={() => void removeOrLeave()}
                      disabled={deleting}
                    >
                      {deleting ? (
                        <LoaderCircle size={14} className="spin" />
                      ) : (
                        <Trash2 size={14} />
                      )}
                      {owner ? "确认解散" : "确认退出"}
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
