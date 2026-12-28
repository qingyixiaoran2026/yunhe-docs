"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, FileText, Link2, LoaderCircle, LockKeyhole, MessageCircle, QrCode, Share2, Trash2, Users, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { apiRequest } from "./document-sync";
import { useDialogTrap } from "../useDialogTrap";
import "./share.css";

type Member = { userId: string; name: string; email: string; role: string; granted: boolean; effectiveRole: string };
type Permissions = { file: { id: string; name: string }; currentUserId: string; role: string; canManage: boolean; members: Member[] };
type ShareLink = { id: string; expiresAt: string | null; createdAt: string; creatorName: string; hasPassword?: boolean; role?: string; inviteEmail?: string | null; watermark?: string | null; allowCopy?: boolean };
type SharedAccess = { userId: string; name: string; email: string; role: string; expiresAt: string | null; createdAt: string; linkId: string };

const ROLE_LABEL: Record<string, string> = { owner: "管理员", editor: "编辑者", viewer: "查看者" };

export default function SharePanel({
  id,
  name,
  kindLabel = "文档",
  onClose,
  onNotice,
}: {
  id: string;
  name: string;
  kindLabel?: string;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [data, setData] = useState<Permissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyUser, setBusyUser] = useState("");
  const [copied, setCopied] = useState(false);
  const [link] = useState(() => (typeof window !== "undefined" ? window.location.href : ""));
  const [shareLinks, setShareLinks] = useState<ShareLink[]>([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [linksError, setLinksError] = useState("");
  const [expiry, setExpiry] = useState("7");
  const [customDays, setCustomDays] = useState("14");
  const [sharePassword, setSharePassword] = useState("");
  const [shareRole, setShareRole] = useState<"viewer" | "editor">("viewer");
  const [inviteEmail, setInviteEmail] = useState("");
  const [watermarkOn, setWatermarkOn] = useState(false);
  const [watermarkText, setWatermarkText] = useState("");
  const [allowCopyOn, setAllowCopyOn] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState("");
  const [sharedAccess, setSharedAccess] = useState<SharedAccess[]>([]);
  const [accessLoading, setAccessLoading] = useState(true);
  const [accessError, setAccessError] = useState("");
  const [busyAccess, setBusyAccess] = useState("");
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<Permissions>(`/api/files/${id}/permissions`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "成员权限加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    let active = true;
    apiRequest<{ links: ShareLink[] }>(`/api/files/${id}/share-links`)
      .then((res) => {
        if (active) {
          setShareLinks(res.links);
          setLinksError("");
        }
      })
      .catch((cause) => {
        if (active) setLinksError(cause instanceof Error ? cause.message : "公开链接加载失败");
      })
      .finally(() => {
        if (active) setLinksLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id]);

  const reloadSharedAccess = async () => {
    try {
      const result = await apiRequest<{ access: SharedAccess[] }>(`/api/files/${id}/shared-access`);
      setSharedAccess(result.access);
      setAccessError("");
    } catch (cause) {
      setAccessError(cause instanceof Error ? cause.message : "外部访问列表加载失败");
    } finally {
      setAccessLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    apiRequest<{ access: SharedAccess[] }>(`/api/files/${id}/shared-access`)
      .then((result) => { if (active) { setSharedAccess(result.access); setAccessError(""); } })
      .catch((cause) => { if (active) setAccessError(cause instanceof Error ? cause.message : "外部访问列表加载失败"); })
      .finally(() => { if (active) setAccessLoading(false); });
    return () => { active = false; };
  }, [id]);

  useDialogTrap(panel, onClose);

  async function reloadPermissions() {
    setLoading(true);
    setError("");
    try {
      setData(await apiRequest<Permissions>(`/api/files/${id}/permissions`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "成员权限加载失败");
    } finally {
      setLoading(false);
    }
  }

  async function copy(url = createdUrl || window.location.href) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotice("请手动选中并复制链接");
    }
  }

  async function systemShare(target = "微信或 QQ") {
    const url = createdUrl || link;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: name, text: "与你分享" + (kindLabel === "文档" ? "云合文档" : "云合" + kindLabel) + "《" + name + "》", url });
        return;
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
      }
    }
    await copy(url);
    setQrOpen(true);
    onNotice("已复制链接并打开二维码。电脑端可直接扫码，手机端可粘贴到" + target + "。");
  }

  async function createShareLink() {
    if (!data || data.role === "viewer") return;
    setCreating(true);
    setCreatedUrl("");
    try {
      const expiresDays = expiry === "custom" ? Number(customDays) : expiry === "0" ? null : Number(expiry);
      const result = await apiRequest<{ link: ShareLink & { url: string } }>(`/api/files/${id}/share-links`, {
        method: "POST",
        body: JSON.stringify({
          expiresDays,
          password: sharePassword.trim() || undefined,
          role: shareRole,
          inviteEmail: inviteEmail.trim() || undefined,
          watermark: watermarkOn ? (watermarkText.trim() || true) : false,
          allowCopy: allowCopyOn,
        }),
      });
      setShareLinks((current) => [result.link, ...current]);
      const url = window.location.origin + result.link.url;
      setCreatedUrl(url);
      try {
        await navigator.clipboard.writeText(url);
        onNotice("分享链接已创建并复制。");
      } catch {
        onNotice("分享链接已创建，请手动复制。");
      }
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : "公开链接创建失败");
    } finally {
      setCreating(false);
    }
  }

  async function revokeShareLink(linkId: string) {
    if (!data || data.role === "viewer") return;
    try {
      const result = await apiRequest<{ ok: boolean; revoked?: number }>(`/api/files/${id}/share-links/${linkId}`, { method: "DELETE" });
      setShareLinks((current) => current.filter((item) => item.id !== linkId));
      await reloadSharedAccess();
      onNotice(result.revoked ? "分享链接已撤销，同时回收了 " + result.revoked + " 位外部成员的访问权。" : "分享链接已撤销。");
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : "撤销失败");
    }
  }

  async function revokeSharedAccess(userId: string, name: string) {
    if (!data || data.role === "viewer" || busyAccess) return;
    setBusyAccess(userId);
    try {
      await apiRequest(`/api/files/${id}/shared-access/${userId}`, { method: "DELETE" });
      setSharedAccess((current) => current.filter((item) => item.userId !== userId));
      onNotice("已撤销 " + name + " 的" + kindLabel + "访问权，并断开其在线的实时连接。");
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : "撤销访问失败");
    } finally {
      setBusyAccess("");
    }
  }

  async function toggle(member: Member) {
    if (!data?.canManage || busyUser) return;
    setBusyUser(member.userId);
    try {
      const canEdit = !member.granted;
      await apiRequest(`/api/files/${id}/permissions`, { method: "PUT", body: JSON.stringify({ userId: member.userId, canEdit }) });
      setData((current) =>
        current
          ? {
              ...current,
              members: current.members.map((item) =>
                item.userId === member.userId ? { ...item, granted: canEdit, effectiveRole: canEdit ? "editor" : item.role } : item,
              ),
            }
          : current,
      );
      onNotice(canEdit ? "已允许 " + member.name + " 编辑这份" + kindLabel + "。" : "已收回 " + member.name + " 的单独编辑权限。");
    } catch (cause) {
      onNotice(cause instanceof Error ? cause.message : "权限更新失败");
    } finally {
      setBusyUser("");
    }
  }

  const canWrite = Boolean(data && data.role !== "viewer");

  return (
    <div className="doc-modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={panel} className="doc-share-modal share-panel" role="dialog" aria-modal="true" aria-label={"分享" + kindLabel}>
        <header>
          <h2>分享{kindLabel}</h2>
          <button aria-label="关闭分享" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="share-file">
          <FileText size={27} />
          <strong>{name}</strong>
        </div>
        <p>
          <Users size={17} />
          {createdUrl ? "外部分享链接已准备好，可直接复制、扫码或调用系统分享" : "当前页面链接可供工作空间成员访问；生成外部分享链接后可发给站外成员"}
        </p>
        <section className="share-quick" aria-label="快速分享">
          <div className="share-link">
            <input aria-label={kindLabel + "分享链接"} readOnly value={createdUrl || link} onFocus={(event) => event.target.select()} />
            <button type="button" onClick={() => void copy()}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? "已复制" : "复制链接"}
            </button>
          </div>
          <div className="share-channels">
            <button type="button" className="channel-wechat" onClick={() => void systemShare("微信")}>
              <span className="share-channel-icon wechat"><MessageCircle size={18} /></span>
              <span><strong>微信</strong><small>手机分享 / 电脑扫码</small></span>
            </button>
            <button type="button" className="channel-qq" onClick={() => void systemShare("QQ")}>
              <span className="share-channel-icon qq"><MessageCircle size={18} /></span>
              <span><strong>QQ</strong><small>手机分享 / 复制链接</small></span>
            </button>
            <button type="button" className="channel-qr" onClick={() => setQrOpen((value) => !value)} aria-expanded={qrOpen}>
              <span className="share-channel-icon qr"><QrCode size={18} /></span>
              <span><strong>二维码</strong><small>手机扫码打开</small></span>
            </button>
            <button type="button" className="channel-copy" onClick={() => void copy()}>
              <span className="share-channel-icon social"><Share2 size={18} /></span>
              <span><strong>复制链接</strong><small>{copied ? "已复制到剪贴板" : "粘贴到任意聊天"}</small></span>
            </button>
          </div>
          {qrOpen && (
            <div className="share-qr-card">
              <QRCodeSVG value={createdUrl || link} size={168} level="M" bgColor="#ffffff" fgColor="#1f2329" />
              <div>
                <strong>手机扫码打开</strong>
                <small>{createdUrl ? "用微信、QQ 或手机相机扫描二维码。" : "当前是工作空间内部链接，生成外部分享链接后再发给站外成员。"}</small>
                <button type="button" onClick={() => void copy()}><Copy size={14} />复制当前链接</button>
              </div>
            </div>
          )}
          <p className="share-channel-note">电脑浏览器通常不能直接唤起微信或 QQ；手机端会调用系统分享面板，电脑端可使用二维码或复制链接。真正的小程序卡片需要单独注册微信小程序并提供 AppID。</p>
        </section>

        <section className="share-members" aria-label="成员权限">
          <header>
            <h3>成员权限</h3>
            <small>{data?.canManage ? "查看者可以单独获得这份" + kindLabel + "的编辑权限" : "仅空间管理员可以调整"}</small>
          </header>
          {loading ? (
            <div className="share-members-empty">
              <LoaderCircle size={18} className="spin" />
              <span>正在读取成员…</span>
            </div>
          ) : error ? (
            <div className="share-members-empty error" role="alert">
              {error}
              <button onClick={() => void reloadPermissions()}>重试</button>
            </div>
          ) : (
            data?.members.map((member) => (
              <div key={member.userId} className="share-member">
                <span className="share-member-avatar">{member.name.slice(0, 1)}</span>
                <span className="share-member-name">
                  {member.name}
                  {member.userId === data.currentUserId ? <em>（你）</em> : null}
                  <small>{member.email}</small>
                </span>
                <span className={"share-member-role " + member.effectiveRole}>
                  {member.granted && member.role === "viewer" ? "已单独授权编辑" : ROLE_LABEL[member.effectiveRole] || member.effectiveRole}
                </span>
                {data.canManage && member.role === "viewer" ? (
                  <button
                    className={"share-member-toggle " + (member.granted ? "on" : "")}
                    disabled={busyUser === member.userId}
                    onClick={() => void toggle(member)}
                  >
                    {busyUser === member.userId ? <LoaderCircle size={13} className="spin" /> : member.granted ? <Check size={13} /> : <LockKeyhole size={13} />}
                    {member.granted ? "收回编辑权限" : "允许编辑"}
                  </button>
                ) : null}
              </div>
            ))
          )}
          {data && !data.canManage ? (
            <p className="share-members-note">
              <LockKeyhole size={13} />
              只读成员可以查看{kindLabel}，但不能修改内容；需要编辑权限时请联系空间管理员。
            </p>
          ) : null}
        </section>

        <section className="share-public" aria-label="分享链接">
          <header>
            <h3>分享链接</h3>
            <small>可按人分享（限定登录邮箱）或创建链接；支持水印与禁止复制导出</small>
          </header>
          {createdUrl && (
            <div className="share-public-created">
              <input aria-label="新创建的公开链接" readOnly value={createdUrl} onFocus={(event) => event.target.select()} />
              <button
                type="button"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(createdUrl)
                    .then(() => onNotice("链接已复制"))
                    .catch(() => onNotice("请手动复制链接"))
                }
              >
                复制
              </button>
            </div>
          )}
          {canWrite && (
            <div className="share-public-create">
              <select aria-label="公开链接有效期" value={expiry} onChange={(event) => setExpiry(event.target.value)}>
                <option value="7">7 天</option>
                <option value="30">30 天</option>
                <option value="custom">自定义</option>
                <option value="0">永久</option>
              </select>
              {expiry === "custom" ? (
                <input
                  className="share-public-days"
                  type="number"
                  aria-label="自定义有效天数"
                  min={1}
                  max={90}
                  value={customDays}
                  onChange={(event) => setCustomDays(event.target.value)}
                />
              ) : null}
              <select aria-label="分享角色" value={shareRole} onChange={(event) => setShareRole(event.target.value === "editor" ? "editor" : "viewer")}>
                <option value="viewer">只读</option>
                <option value="editor">可编辑（需登录）</option>
              </select>
              <input
                className="share-public-password"
                type="password"
                aria-label="公开链接访问密码"
                placeholder="访问密码（可选，至少 6 位）"
                minLength={6}
                maxLength={64}
                value={sharePassword}
                onChange={(event) => setSharePassword(event.target.value)}
              />
              <input
                className="share-public-email"
                type="email"
                aria-label="指定访问邮箱"
                placeholder="指定邮箱（可选，按人分享）"
                maxLength={200}
                value={inviteEmail}
                onChange={(event) => setInviteEmail(event.target.value)}
              />
              <div className="share-public-options">
                <label>
                  <input type="checkbox" checked={watermarkOn} onChange={(event) => setWatermarkOn(event.target.checked)} />
                  添加水印
                </label>
                {watermarkOn ? (
                  <input
                    className="share-public-watermark"
                    type="text"
                    aria-label="水印文字"
                    placeholder="水印文字（默认：云合文档 · 禁止外传）"
                    maxLength={60}
                    value={watermarkText}
                    onChange={(event) => setWatermarkText(event.target.value)}
                  />
                ) : null}
                <label>
                  <input type="checkbox" checked={!allowCopyOn} onChange={(event) => setAllowCopyOn(!event.target.checked)} />
                  禁止复制与导出
                </label>
                <button type="button" disabled={creating} onClick={() => void createShareLink()}>
                  {creating ? <LoaderCircle size={14} className="spin" /> : <Link2 size={14} />}
                  创建分享链接
                </button>
              </div>
            </div>
          )}
          {linksLoading ? (
            <div className="share-members-empty">
              <LoaderCircle size={16} className="spin" />
              <span>正在读取公开链接…</span>
            </div>
          ) : linksError ? (
            <div className="share-members-empty error" role="alert">
              {linksError}
            </div>
          ) : shareLinks.length ? (
            <ul className="share-public-list">
              {shareLinks.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>{item.creatorName}</strong>
                    <small>
                      {new Date(item.createdAt).toLocaleString("zh-CN")} 创建 ·{" "}
                      {item.expiresAt ? new Date(item.expiresAt).toLocaleDateString("zh-CN") + " 过期" : "永久有效"}
                      {item.hasPassword ? " · 需密码" : ""}
                      {item.role === "editor" ? " · 可编辑（需登录）" : " · 只读"}
                      {item.inviteEmail ? " · 仅限 " + item.inviteEmail : ""}
                      {item.watermark ? " · 水印" : ""}
                      {item.allowCopy === false ? " · 禁止复制导出" : ""}
                    </small>
                  </div>
                  {canWrite && (
                    <button type="button" onClick={() => void revokeShareLink(item.id)}>
                      <Trash2 size={13} />
                      撤销
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="share-public-empty">还没有公开链接。</p>
          )}
          <p className="share-public-warning">未限定邮箱的只读链接不需要登录即可查看；可编辑链接与限定邮箱链接需要对方登录云合账号，且仅作用于这份{kindLabel}。请只发给可信的人，随时可以撤销。</p>
        </section>
        <section className="share-members" aria-label="外部成员访问">
          <header>
            <h3>外部成员访问</h3>
            <small>通过分享链接兑换的站外账号；撤销后立即断开其在线连接</small>
          </header>
          {accessLoading ? (
            <div className="share-members-empty"><LoaderCircle size={16} className="spin" /><span>正在读取外部访问…</span></div>
          ) : accessError ? (
            <div className="share-members-empty error" role="alert">{accessError}</div>
          ) : sharedAccess.length ? sharedAccess.map((item) => (
            <div key={item.userId} className="share-member">
              <span className="share-member-avatar">{item.name.slice(0, 1)}</span>
              <span className="share-member-name">
                {item.name}
                <small>{item.email}{item.expiresAt ? " · " + new Date(item.expiresAt).toLocaleDateString("zh-CN") + " 过期" : " · 永久有效"}</small>
              </span>
              <span className={"share-member-role " + item.role}>{item.role === "editor" ? "可编辑" : "只读"}</span>
              {canWrite && <button type="button" className="share-member-toggle" disabled={busyAccess === item.userId} onClick={() => void revokeSharedAccess(item.userId, item.name)}>{busyAccess === item.userId ? <LoaderCircle size={13} className="spin" /> : <Trash2 size={13} />}撤销访问</button>}
            </div>
          )) : <p className="share-public-empty">还没有外部成员通过分享链接获得访问。</p>}
        </section>
        <small>空间成员权限保持不变；站外用户通过分享链接只能访问被分享的这一份{kindLabel}。本地地址仅能在这台电脑上打开。</small>
        <a href="/">前往首页管理团队</a>
      </section>
    </div>
  );
}
