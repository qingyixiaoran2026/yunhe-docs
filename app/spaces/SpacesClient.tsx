"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  FileText,
  FolderKanban,
  LoaderCircle,
  Plus,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import "./spaces.css";

type SpaceMember = {
  id: string;
  name: string;
  username: string;
  role: string;
  avatarStyle: string;
  avatarUrl: string | null;
};
type Space = {
  id: string;
  name: string;
  description: string;
  colorStyle: string;
  iconUrl: string | null;
  role: string;
  createdAt: string;
  joinedAt: string;
  memberCount: number;
  fileCount: number;
  members: SpaceMember[];
};
type Me = {
  id: string;
  name: string;
  username: string;
  avatarStyle: string;
  avatarUrl: string | null;
};
type SpaceFilter = "all" | "managed" | "joined";

function memberRoleLabel(role: string) {
  return role === "owner" ? "队长" : role === "editor" ? "可编辑" : "只读";
}

function extractInviteToken(value: string) {
  const input = value.trim();
  if (/^[a-f0-9]{64}$/i.test(input)) return input.toLowerCase();
  try {
    const url = new URL(input);
    const token = url.searchParams.get("invite") || "";
    return /^[a-f0-9]{64}$/i.test(token) ? token.toLowerCase() : "";
  } catch {
    return "";
  }
}

export default function SpacesClient() {
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [entering, setEntering] = useState("");
  const [filter, setFilter] = useState<SpaceFilter>("all");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const [joining, setJoining] = useState(false);
  const [inviteInput, setInviteInput] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState("");

  const load = useCallback(async () => {
    try {
      const [spaceResponse, meResponse] = await Promise.all([
        fetch("/api/workspaces", { cache: "no-store" }),
        fetch("/api/auth/me", { cache: "no-store" }),
      ]);
      if (spaceResponse.status === 401) {
        window.location.assign("/login?return_to=%2Fspaces");
        return;
      }
      const spaceBody = (await spaceResponse.json().catch(() => ({}))) as {
        spaces?: Space[];
        error?: string;
      };
      const meBody = (await meResponse.json().catch(() => ({}))) as {
        user?: Me | null;
      };
      if (!spaceResponse.ok)
        throw new Error(spaceBody.error || "团队空间加载失败。");
      setSpaces(spaceBody.spaces || []);
      setMe(meBody.user || null);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "团队空间加载失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const managed = useMemo(
    () => spaces.filter((space) => space.role === "owner"),
    [spaces]
  );
  const joined = useMemo(
    () => spaces.filter((space) => space.role !== "owner"),
    [spaces]
  );
  const visibleSpaces =
    filter === "managed" ? managed : filter === "joined" ? joined : spaces;

  async function enterSpace(space: Space) {
    if (entering) return;
    setEntering(space.id);
    setError("");
    window.location.assign("/spaces/" + encodeURIComponent(space.id));
  }
  function returnToPersonal() {
    window.location.assign("/");
  }

  async function createSpace(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || createBusy) return;
    setCreateBusy(true);
    setCreateError("");
    try {
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        workspace?: { id: string };
      };
      if (!response.ok) throw new Error(body.error || "创建团队空间失败。");
      if (!body.workspace?.id) throw new Error("创建成功但没有返回空间标识。");
      window.location.assign(
        "/spaces/" + encodeURIComponent(body.workspace.id)
      );
    } catch (cause) {
      setCreateError(
        cause instanceof Error ? cause.message : "创建团队空间失败。"
      );
      setCreateBusy(false);
    }
  }

  async function joinSpace(event: React.FormEvent) {
    event.preventDefault();
    if (joinBusy) return;
    const token = extractInviteToken(inviteInput);
    if (!token) {
      setJoinError(
        "请输入完整的 64 位邀请码，或粘贴带 invite 参数的邀请链接。"
      );
      return;
    }
    setJoinBusy(true);
    setJoinError("");
    try {
      const response = await fetch("/api/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        workspace?: { id: string };
      };
      if (!response.ok) throw new Error(body.error || "加入空间失败。");
      if (!body.workspace?.id) throw new Error("加入成功但没有返回空间标识。");
      window.location.assign(
        "/spaces/" + encodeURIComponent(body.workspace.id)
      );
    } catch (cause) {
      setJoinError(cause instanceof Error ? cause.message : "加入空间失败。");
      setJoinBusy(false);
    }
  }

  function renderSpaceCard(space: Space, index: number) {
    const owner = space.role === "owner";
    return (
      <article
        className={
          "space-card " +
          (owner ? "managed " : "joined ") +
          "tone-" +
          (index % 5)
        }
        key={space.id}
      >
        <div className="space-card-top">
          <span
            className={
              "space-icon workspace-style-" + (space.colorStyle || "blue")
            }
          >
            {space.iconUrl ? (
              <img src={space.iconUrl} alt={space.name} />
            ) : (
              <FolderKanban size={22} />
            )}
          </span>
          <div className="space-card-title">
            <h2>{space.name}</h2>
            <p title={space.description || undefined}>
              {space.description ||
                (owner
                  ? "由我创建并管理"
                  : space.role === "editor"
                  ? "我以成员身份加入 · 可编辑"
                  : "我以成员身份加入 · 只读")}
            </p>
          </div>
          <span
            className={"space-role " + (owner ? "role-owner" : "role-member")}
          >
            {owner ? <ShieldCheck size={13} /> : <Users size={13} />}
            {owner ? "我管理的" : "成员加入"}
          </span>
        </div>
        <div className="space-card-stats">
          <div>
            <FileText size={15} />
            <span>
              <strong>{space.fileCount}</strong> 个文件与文件夹
            </span>
          </div>
          <div>
            <Users size={15} />
            <span>
              <strong>{space.memberCount}</strong> 位成员
            </span>
          </div>
        </div>
        <div className="space-card-members">
          <div className="space-avatar-stack">
            {space.members.slice(0, 5).map((member) => (
              <span
                key={member.id}
                className={
                  "space-avatar avatar-style-" + (member.avatarStyle || "blue")
                }
              >
                {member.avatarUrl ? (
                  <img src={member.avatarUrl} alt={member.name + " 的头像"} />
                ) : (
                  member.name.slice(0, 1).toUpperCase()
                )}
              </span>
            ))}
          </div>
          <div className="space-member-names">
            {space.members.slice(0, 3).map((member) => (
              <span key={member.id}>
                <strong>{member.name}</strong>
                <small>{memberRoleLabel(member.role)}</small>
              </span>
            ))}
            {space.memberCount > 3 && <em>+{space.memberCount - 3}</em>}
          </div>
        </div>
        <footer className="space-card-foot">
          <span>
            创建于{" "}
            {new Date(space.createdAt).toLocaleDateString("zh-CN", {
              year: "numeric",
              month: "short",
            })}
          </span>
          <div className="space-card-actions">
            <a
              className="space-card-settings"
              href={"/settings/space?spaceId=" + encodeURIComponent(space.id)}
              aria-label={"设置 " + space.name}
              title="空间设置"
            >
              <Settings size={14} />
            </a>
            <button
              type="button"
              onClick={() => void enterSpace(space)}
              disabled={Boolean(entering)}
            >
              {entering === space.id ? (
                <LoaderCircle size={15} className="spin" />
              ) : null}
              {entering === space.id ? "正在进入…" : "进入空间"}
              <ArrowRight size={15} />
            </button>
          </div>
        </footer>
      </article>
    );
  }

  function renderSection(
    title: string,
    subtitle: string,
    items: Space[],
    startIndex: number,
    emptyText?: string
  ) {
    if (!items.length && !emptyText) return null;
    return (
      <section className="space-group">
        <div className="space-group-head">
          <div>
            <h2>
              {title}
              <span>{items.length}</span>
            </h2>
            <p>{subtitle}</p>
          </div>
        </div>
        {items.length ? (
          <div className="spaces-grid">
            {items.map((space, index) =>
              renderSpaceCard(space, startIndex + index)
            )}
          </div>
        ) : (
          <div className="space-group-empty">
            <FolderKanban size={22} />
            <p>{emptyText}</p>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="spaces-page">
      <header className="spaces-topbar">
        <a className="spaces-brand" href="/">
          <span>
            <Cloud size={21} />
          </span>
          <div>
            <strong>云合文档</strong>
            <small>YUNHE DOCS</small>
          </div>
        </a>
        <button
          type="button"
          className="spaces-back"
          onClick={() => void returnToPersonal()}
          disabled={Boolean(entering)}
        >
          <ArrowLeft size={15} />
          返回我的空间
        </button>
        <div className="spaces-account">
          {me && (
            <span
              className={
                "spaces-me-avatar avatar-style-" + (me.avatarStyle || "blue")
              }
            >
              {me.avatarUrl ? (
                <img src={me.avatarUrl} alt={me.name + " 的头像"} />
              ) : (
                me.name.slice(0, 1).toUpperCase()
              )}
            </span>
          )}
          {me && (
            <span>
              <strong>{me.name}</strong>
              <small>@{me.username}</small>
            </span>
          )}
        </div>
      </header>
      <main className="spaces-main">
        <section className="spaces-heading">
          <div>
            <span className="spaces-eyebrow">
              <FolderKanban size={15} />
              协作目录
            </span>
            <h1>团队空间</h1>
            <p>
              管理你创建和加入的共享空间。每个空间都有独立的成员、文件与权限。
            </p>
          </div>
          <div className="spaces-heading-actions">
            <button
              type="button"
              className="spaces-join-button"
              onClick={() => {
                setJoining(true);
                setCreating(false);
                setJoinError("");
              }}
            >
              <Users size={16} />
              加入空间
            </button>
            <button
              type="button"
              className="spaces-new-button"
              onClick={() => {
                setCreating(true);
                setJoining(false);
                setName("");
                setCreateError("");
              }}
            >
              <Plus size={17} />
              创建新空间
            </button>
          </div>
        </section>

        {creating && (
          <form
            className="spaces-create-panel"
            onSubmit={(event) => void createSpace(event)}
          >
            <div className="spaces-create-icon">
              <FolderKanban size={22} />
            </div>
            <div className="spaces-create-copy">
              <strong>创建共享空间</strong>
              <small>创建后你会成为队长，可以邀请成员并设置权限。</small>
            </div>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={50}
              placeholder="输入空间名称，例如：产品设计组"
              required
            />
            <button
              type="button"
              className="spaces-cancel"
              disabled={createBusy}
              onClick={() => {
                setCreating(false);
                setCreateError("");
              }}
            >
              <X size={15} />
              取消
            </button>
            <button
              type="submit"
              className="spaces-create-submit"
              disabled={createBusy || !name.trim()}
            >
              {createBusy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Plus size={16} />
              )}
              创建并进入
            </button>
            {createError && (
              <p className="spaces-create-error" role="alert">
                {createError}
              </p>
            )}
          </form>
        )}

        {joining && (
          <form
            className="spaces-join-panel"
            onSubmit={(event) => void joinSpace(event)}
          >
            <div className="spaces-create-icon joined">
              <Users size={22} />
            </div>
            <div className="spaces-create-copy">
              <strong>加入已有团队空间</strong>
              <small>粘贴队长发来的邀请链接或邀请码。</small>
            </div>
            <input
              autoFocus
              value={inviteInput}
              onChange={(event) => setInviteInput(event.target.value)}
              placeholder="粘贴邀请链接或 64 位邀请码"
              required
            />
            <button
              type="button"
              className="spaces-cancel"
              disabled={joinBusy}
              onClick={() => {
                setJoining(false);
                setJoinError("");
              }}
            >
              <X size={15} />
              取消
            </button>
            <button
              type="submit"
              className="spaces-create-submit joined"
              disabled={joinBusy || !inviteInput.trim()}
            >
              {joinBusy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Check size={16} />
              )}
              验证并加入
            </button>
            {joinError && (
              <p className="spaces-create-error" role="alert">
                {joinError}
              </p>
            )}
          </form>
        )}

        {error && (
          <div className="spaces-error" role="alert">
            {error}
            <button type="button" onClick={() => void load()}>
              重新加载
            </button>
          </div>
        )}
        <div className="spaces-summary">
          <button
            type="button"
            className={filter === "all" ? "active" : ""}
            onClick={() => setFilter("all")}
          >
            <FolderKanban size={16} />
            <span>
              <strong>全部空间</strong>
              <small>我创建与加入的</small>
            </span>
            <em>{spaces.length}</em>
          </button>
          <button
            type="button"
            className={filter === "managed" ? "active" : ""}
            onClick={() => setFilter("managed")}
          >
            <ShieldCheck size={16} />
            <span>
              <strong>我管理的空间</strong>
              <small>我创建并管理成员</small>
            </span>
            <em>{managed.length}</em>
          </button>
          <button
            type="button"
            className={filter === "joined" ? "active" : ""}
            onClick={() => setFilter("joined")}
          >
            <Users size={16} />
            <span>
              <strong>我加入的空间</strong>
              <small>他人创建，我作为成员</small>
            </span>
            <em>{joined.length}</em>
          </button>
        </div>

        {loading ? (
          <div className="spaces-loading">
            <LoaderCircle size={24} className="spin" />
            <p>正在读取团队空间…</p>
          </div>
        ) : filter === "all" ? (
          <>
            {renderSection(
              "我管理的空间",
              "由我创建，可邀请成员、分配权限。",
              managed,
              0,
              managed.length
                ? ""
                : "还没有自己管理的团队空间，点击右上角「创建新空间」开始。"
            )}
            {renderSection(
              "我加入的空间",
              "由其他队长管理，我以可编辑或只读身份参与。",
              joined,
              managed.length,
              joined.length
                ? ""
                : "还没有通过邀请加入的团队空间，可以点击「加入空间」粘贴邀请链接。"
            )}
            {!spaces.length && (
              <div className="spaces-empty-note">
                <FolderKanban size={24} />
                <h3>还没有团队空间</h3>
                <p>创建空间并邀请队友，或使用邀请链接加入已有空间。</p>
              </div>
            )}
          </>
        ) : (
          <section className="space-group">
            <div className="space-group-head">
              <div>
                <h2>
                  {filter === "managed" ? "我管理的空间" : "我加入的空间"}
                  <span>{visibleSpaces.length}</span>
                </h2>
                <p>
                  {filter === "managed"
                    ? "由我创建并管理成员的空间"
                    : "由其他队长管理、我作为成员加入的空间"}
                </p>
              </div>
            </div>
            {visibleSpaces.length ? (
              <div className="spaces-grid">
                {visibleSpaces.map((space, index) =>
                  renderSpaceCard(space, index)
                )}
              </div>
            ) : (
              <div className="space-group-empty">
                <FolderKanban size={22} />
                <p>
                  {filter === "managed"
                    ? "还没有自己管理的团队空间。"
                    : "还没有加入其他人的团队空间。"}
                </p>
              </div>
            )}
          </section>
        )}
        <div className="spaces-note">
          <Check size={14} />
          进入团队空间不会移动个人空间里的文件。
        </div>
      </main>
    </div>
  );
}
