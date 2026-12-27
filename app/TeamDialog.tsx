"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Link2,
  LoaderCircle,
  Mail,
  Plus,
  Settings,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import "./team-dialogs.css";

type Member = {
  id: string;
  name: string;
  email: string;
  username: string;
  role: string;
  avatarStyle: string;
  avatarUrl: string | null;
};
type Friend = {
  id: string;
  name: string;
  email: string;
  username: string;
  avatarStyle: string;
  avatarUrl: string | null;
};

function Avatar({
  name,
  style = "blue",
  url,
  size = "normal",
}: {
  name: string;
  style?: string;
  url?: string | null;
  size?: "normal" | "small";
}) {
  return (
    <span className={"td-avatar " + size + " td-style-" + (style || "blue")}>
      {url ? (
        <img src={url} alt={name + " 的头像"} />
      ) : (
        (name || "云").slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

function roleLabel(role: string) {
  return role === "owner"
    ? "队长"
    : role === "editor"
    ? "成员 · 可编辑"
    : "成员 · 只读";
}

export default function TeamDialog({
  spaceId,
  workspaceName,
  members,
  currentUserId,
  isOwner,
  onClose,
  onRefresh,
  onNotice,
}: {
  spaceId: string;
  workspaceName: string;
  members: Member[];
  currentUserId: string;
  isOwner: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string, error?: boolean) => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<"email" | "friends" | "link">("email");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("editor");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [friends, setFriends] = useState<Friend[]>([]);
  const [friendsLoading, setFriendsLoading] = useState(false);
  const [inviteRole, setInviteRole] = useState("editor");
  const [inviteLink, setInviteLink] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    document.addEventListener("keydown", onKey);
    window.setTimeout(
      () =>
        panelRef.current
          ?.querySelector<HTMLElement>("button,input,select")
          ?.focus(),
      40
    );
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [busy, onClose]);

  useEffect(() => {
    if (tab !== "friends" || !isOwner) return;
    let active = true;
    fetch("/api/friends", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          friends?: Friend[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "好友列表加载失败。");
        return data.friends || [];
      })
      .then((list) => {
        if (active) setFriends(list);
      })
      .catch((cause) => {
        if (active)
          setError(
            cause instanceof Error ? cause.message : "好友列表加载失败。"
          );
      })
      .finally(() => {
        if (active) setFriendsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tab, isOwner]);

  const memberIds = useMemo(
    () => new Set(members.map((member) => member.id)),
    [members]
  );

  async function addByEmail(targetEmail: string, addRole = role) {
    if (!targetEmail.trim() || busy) return;
    setBusy("add");
    setError("");
    try {
      const response = await fetch("/api/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: targetEmail.trim(),
          role: addRole,
          spaceId,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "添加成员失败。");
      setEmail("");
      await onRefresh();
      onNotice("已把 " + targetEmail.trim() + " 加入空间");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "添加成员失败。";
      setError(message);
    } finally {
      setBusy("");
    }
  }

  async function changeRole(member: Member, nextRole: string) {
    setBusy(member.id);
    setError("");
    try {
      const response = await fetch("/api/members/" + member.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole, spaceId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "更新权限失败。");
      await onRefresh();
      onNotice(member.name + " 的权限已更新");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "更新权限失败。");
    } finally {
      setBusy("");
    }
  }

  async function removeMember(member: Member) {
    if (
      !window.confirm(
        "确定把 " +
          member.name +
          " 移出这个团队空间吗？对方将无法继续访问空间里的文件。"
      )
    )
      return;
    setBusy(member.id);
    setError("");
    try {
      const response = await fetch(
        "/api/members/" + member.id + "?spaceId=" + encodeURIComponent(spaceId),
        {
          method: "DELETE",
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "移除成员失败。");
      await onRefresh();
      onNotice("已将 " + member.name + " 移出团队");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "移除成员失败。");
    } finally {
      setBusy("");
    }
  }

  async function createInvite() {
    setBusy("invite");
    setError("");
    setInviteLink("");
    try {
      const response = await fetch("/api/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: inviteRole, spaceId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        token?: string;
        error?: string;
      };
      if (!response.ok || !data.token)
        throw new Error(data.error || "生成邀请链接失败。");
      setInviteLink(window.location.origin + "/?invite=" + data.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "生成邀请链接失败。");
    } finally {
      setBusy("");
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setError("无法自动复制，请选中链接后手动复制。");
    }
  }

  return (
    <div
      className="td-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={panelRef}
        className="td-panel team-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="团队成员"
      >
        <header className="td-header">
          <div className="team-head-title">
            <span className="team-space-mark">
              <Users size={21} />
            </span>
            <div>
              <span>团队空间</span>
              <h2>{workspaceName}</h2>
              <p>共 {members.length} 位成员</p>
            </div>
          </div>
          <div className="td-header-actions">
            <a
              className="td-space-settings"
              href={"/settings/space?spaceId=" + encodeURIComponent(spaceId)}
            >
              <Settings size={14} />
              空间设置
            </a>
            <button
              type="button"
              className="td-close"
              aria-label="关闭团队成员"
              disabled={Boolean(busy)}
              onClick={onClose}
            >
              <X size={19} />
            </button>
          </div>
        </header>
        <div className="team-dialog-body">
          <section className="team-members-panel">
            <div className="team-section-heading">
              <div>
                <h3>空间成员</h3>
                <p>队长可管理成员与权限。</p>
              </div>
              <div className="team-avatar-stack">
                {members.slice(0, 6).map((member) => (
                  <Avatar
                    key={member.id}
                    name={member.name}
                    style={member.avatarStyle}
                    url={member.avatarUrl}
                    size="small"
                  />
                ))}
              </div>
            </div>
            <div className="team-member-list">
              {members.map((member) => (
                <article className="team-member-row" key={member.id}>
                  <Avatar
                    name={member.name}
                    style={member.avatarStyle}
                    url={member.avatarUrl}
                  />
                  <div className="team-member-copy">
                    <strong>
                      {member.name}
                      {member.id === currentUserId ? <em>我</em> : null}
                    </strong>
                    <small>
                      @{member.username} · {member.email}
                    </small>
                  </div>
                  {isOwner && member.role !== "owner" ? (
                    <>
                      <select
                        aria-label={member.name + " 的权限"}
                        value={member.role}
                        disabled={Boolean(busy)}
                        onChange={(event) =>
                          void changeRole(member, event.target.value)
                        }
                      >
                        <option value="editor">可编辑</option>
                        <option value="viewer">只读</option>
                      </select>
                      <button
                        type="button"
                        className="member-remove"
                        aria-label={"移除 " + member.name}
                        disabled={Boolean(busy)}
                        onClick={() => void removeMember(member)}
                      >
                        {busy === member.id ? (
                          <LoaderCircle size={14} className="spin" />
                        ) : (
                          <X size={15} />
                        )}
                      </button>
                    </>
                  ) : (
                    <span className={"team-role role-" + member.role}>
                      {member.role === "owner" ? (
                        <ShieldCheck size={13} />
                      ) : null}
                      {roleLabel(member.role)}
                    </span>
                  )}
                </article>
              ))}
            </div>
          </section>
          <section className="team-add-panel">
            {isOwner ? (
              <>
                <div className="team-section-heading">
                  <div>
                    <h3>邀请成员</h3>
                    <p>通过账号、邮箱、好友或邀请链接加入空间。</p>
                  </div>
                </div>
                <div className="team-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "email"}
                    className={tab === "email" ? "active" : ""}
                    onClick={() => {
                      setTab("email");
                      setError("");
                    }}
                  >
                    <Mail size={14} />
                    账号 / 邮箱
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "friends"}
                    className={tab === "friends" ? "active" : ""}
                    onClick={() => {
                      setTab("friends");
                      setFriendsLoading(true);
                      setError("");
                    }}
                  >
                    <UserPlus size={14} />
                    好友
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={tab === "link"}
                    className={tab === "link" ? "active" : ""}
                    onClick={() => {
                      setTab("link");
                      setError("");
                    }}
                  >
                    <Link2 size={14} />
                    邀请链接
                  </button>
                </div>
                {tab === "email" && (
                  <form
                    className="team-add-email"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void addByEmail(email);
                    }}
                  >
                    <label>
                      <span>对方的唯一账号名或邮箱</span>
                      <input
                        type="text"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        placeholder="@yunhe_mofan 或 name@example.com"
                        autoCapitalize="none"
                        spellCheck={false}
                        required
                      />
                    </label>
                    <label>
                      <span>加入后的身份</span>
                      <select
                        value={role}
                        onChange={(event) => setRole(event.target.value)}
                      >
                        <option value="editor">成员 · 可编辑文件</option>
                        <option value="viewer">成员 · 只读浏览</option>
                      </select>
                    </label>
                    <button
                      type="submit"
                      className="team-add-submit"
                      disabled={Boolean(busy) || !email.trim()}
                    >
                      {busy === "add" ? (
                        <LoaderCircle size={15} className="spin" />
                      ) : (
                        <Plus size={15} />
                      )}
                      直接加入空间
                    </button>
                    <p>
                      对方需要先注册云合账号；如果还没有账号，可以改用「邀请链接」。
                    </p>
                  </form>
                )}
                {tab === "friends" && (
                  <div className="team-friend-picker">
                    {friendsLoading ? (
                      <div className="team-add-empty">
                        <LoaderCircle size={20} className="spin" />
                        <p>正在读取好友…</p>
                      </div>
                    ) : friends.length === 0 ? (
                      <div className="team-add-empty">
                        <UserPlus size={25} />
                        <h4>还没有好友</h4>
                        <p>先到「联系人」里添加好友，之后就能直接拉进团队。</p>
                        <a href="/friends">去添加好友</a>
                      </div>
                    ) : (
                      friends.map((friend) => (
                        <div className="team-friend-row" key={friend.id}>
                          <Avatar
                            name={friend.name}
                            style={friend.avatarStyle}
                            url={friend.avatarUrl}
                            size="small"
                          />
                          <span>
                            <strong>{friend.name}</strong>
                            <small>
                              @{friend.username} · {friend.email}
                            </small>
                          </span>
                          {memberIds.has(friend.id) ? (
                            <em>
                              <Check size={13} />
                              已在空间
                            </em>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              onClick={() =>
                                void addByEmail(friend.email, role)
                              }
                            >
                              添加
                              <Plus size={13} />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                    {friends.length > 0 && (
                      <div className="team-friend-role">
                        <span>通过好友列表添加时，默认身份</span>
                        <select
                          value={role}
                          onChange={(event) => setRole(event.target.value)}
                        >
                          <option value="editor">成员 · 可编辑</option>
                          <option value="viewer">成员 · 只读</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}
                {tab === "link" && (
                  <div className="team-link-panel">
                    <label>
                      <span>链接邀请权限</span>
                      <select
                        value={inviteRole}
                        onChange={(event) => {
                          setInviteRole(event.target.value);
                          setInviteLink("");
                        }}
                      >
                        <option value="editor">成员 · 可编辑文件</option>
                        <option value="viewer">成员 · 只读浏览</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      className="team-add-submit"
                      disabled={Boolean(busy)}
                      onClick={() => void createInvite()}
                    >
                      {busy === "invite" ? (
                        <LoaderCircle size={15} className="spin" />
                      ) : (
                        <Link2 size={15} />
                      )}
                      生成 7 天邀请链接
                    </button>
                    {inviteLink && (
                      <div className="team-copy-link">
                        <input
                          readOnly
                          aria-label="团队邀请链接"
                          value={inviteLink}
                          onFocus={(event) => event.target.select()}
                        />
                        <button type="button" onClick={() => void copyInvite()}>
                          {copied ? <Check size={14} /> : <Copy size={14} />}{" "}
                          {copied ? "已复制" : "复制"}
                        </button>
                      </div>
                    )}
                    <p>
                      对方登录后打开链接即可加入；成员加入后，你可以随时在左侧修改权限或移出空间。
                    </p>
                  </div>
                )}
                {error && (
                  <div className="team-error" role="alert">
                    {error}
                  </div>
                )}
              </>
            ) : (
              <div className="team-readonly-note">
                <ShieldCheck size={23} />
                <h4>仅队长可以管理成员</h4>
                <p>
                  你可以查看空间里的成员和身份。需要邀请或调整权限时，请联系当前空间的队长。
                </p>
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
