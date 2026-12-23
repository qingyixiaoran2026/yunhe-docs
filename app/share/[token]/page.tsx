import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireDb } from "@/app/server/store";
import { hashShareToken, isShareLinkExpired, shareAccessCookie, SHARE_TOKEN_PATTERN } from "@/app/server/share";
import { renderStoredDocumentHtml } from "@/app/server/document-html";
import { SHEET_MIME } from "@/app/server/sheets";
import ShareGuard from "./ShareGuard";
import "../share.css";

export const dynamic = "force-dynamic";

type SharedFile = {
  fileId: string; tokenHash: string; expiresAt: string | null; createdAt: string; name: string; mime: string;
  trashed: number; passwordHash: string | null; workspaceId: string; workspaceName: string; creatorName: string;
  createdBy: string; role: string; inviteEmail: string | null; watermark: string | null; allowCopy: number;
};

type SessionViewer = { id: string; name: string; email: string };

async function resolveSessionViewer(db: D1Database): Promise<SessionViewer | null> {
  const token = (await cookies()).get("yunhe_session")?.value;
  if (!token) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return db
    .prepare("SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? LIMIT 1")
    .bind(tokenHash, new Date().toISOString())
    .first<SessionViewer>();
}

async function recordShareAccess(db: D1Database, entry: { workspaceId: string; actorId: string; action: string; target: string }) {
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  const recent = await db
    .prepare("SELECT 1 AS hit FROM activities WHERE workspace_id = ? AND action = ? AND target = ? AND created_at > ? LIMIT 1")
    .bind(entry.workspaceId, entry.action, entry.target, cutoff)
    .first();
  if (recent) return;
  await db
    .prepare("INSERT INTO activities (id, workspace_id, user_id, action, target, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), entry.workspaceId, entry.actorId, entry.action, entry.target, new Date().toISOString())
    .run();
}

// 把分享链接兑换为单文件访问权：空间成员按 file_grants 提升；站外用户写 shared_file_access（仅作用于该文件）。
async function redeemFileAccess(db: D1Database, row: SharedFile, viewer: SessionViewer) {
  const now = new Date().toISOString();
  const member = await db
    .prepare("SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?")
    .bind(row.workspaceId, viewer.id)
    .first<{ role: string }>();
  if (member) {
    if (row.role === "editor" && member.role === "viewer") {
      await db.prepare("INSERT OR REPLACE INTO file_grants (file_id, user_id, role, created_at) VALUES (?, ?, 'editor', ?)").bind(row.fileId, viewer.id, now).run();
    }
    return;
  }
  await db
    .prepare(
      "INSERT INTO shared_file_access (file_id, user_id, link_token_hash, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(file_id, user_id) DO UPDATE SET link_token_hash = excluded.link_token_hash, role = CASE WHEN shared_file_access.role = 'editor' THEN 'editor' ELSE excluded.role END, expires_at = excluded.expires_at",
    )
    .bind(row.fileId, viewer.id, row.tokenHash, row.role, row.expiresAt, now)
    .run();
}

function ShareNotice({ title, message, action }: { title: string; message: string; action?: { href: string; label: string } }) {
  return (
    <main className="share-public">
      <header className="share-public-head"><a className="share-public-brand" href="/"><span>云合文档</span><small>分享链接</small></a></header>
      <section className="share-public-paper share-password-card">
        <h1>{title}</h1>
        <p className="share-password-tip">{message}</p>
        {action ? <p className="share-password-tip"><a href={action.href}>{action.label}</a></p> : null}
      </section>
    </main>
  );
}

export default async function PublicSharePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  if (!SHARE_TOKEN_PATTERN.test(token)) notFound();
  const db = requireDb();
  const hash = await hashShareToken(token);
  const row = await db.prepare(
    "SELECT s.file_id AS fileId, s.expires_at AS expiresAt, s.created_at AS createdAt, s.password_hash AS passwordHash, s.workspace_id AS workspaceId, s.created_by AS createdBy, s.role AS role, s.invite_email AS inviteEmail, s.watermark AS watermark, s.allow_copy AS allowCopy, f.name, f.mime, f.trashed, w.name AS workspaceName, u.name AS creatorName FROM share_links s JOIN files f ON f.id = s.file_id JOIN workspaces w ON w.id = s.workspace_id JOIN users u ON u.id = s.created_by WHERE s.token_hash = ?"
  ).bind(hash).first<SharedFile>();
  if (!row || row.trashed || isShareLinkExpired(row.expiresAt)) notFound();
  row.tokenHash = hash;

  if (row.passwordHash) {
    const cookie = await shareAccessCookie(hash, row.passwordHash);
    const provided = (await cookies()).get(cookie.name)?.value;
    if (provided !== cookie.value) {
      return <main className="share-public">
        <header className="share-public-head"><a className="share-public-brand" href="/"><span>云合文档</span><small>只读分享</small></a></header>
        <section className="share-public-paper share-password-card">
          <h1>{row.name}</h1>
          <p className="share-password-tip">这份文档需要访问密码。请输入分享者提供的密码后查看。</p>
          {error ? <p className="share-password-error" role="alert">密码不正确，请重试。</p> : null}
          <form className="share-password-form" action="/api/share-access" method="post">
            <input type="hidden" name="token" value={token} />
            <input type="password" name="password" aria-label="访问密码" placeholder="输入访问密码" required minLength={4} maxLength={64} autoFocus />
            <button type="submit">查看文档</button>
          </form>
          <p className="share-password-tip">密码由分享者设置，遗忘请联系分享者重新创建链接。</p>
        </section>
      </main>;
    }
  }

  const viewer = await resolveSessionViewer(db);
  const returnTo = "/login?return_to=" + encodeURIComponent("/share/" + token);
  const needsLogin = Boolean(row.inviteEmail) || row.role === "editor";

  if (needsLogin) {
    if (!viewer) {
      return <ShareNotice title={row.name} message="此链接需要登录云合账号后查看。请使用获得授权的账号登录，再重新打开此链接。" action={{ href: returnTo, label: "登录云合账号" }} />;
    }
    if (row.inviteEmail && viewer.email.trim().toLowerCase() !== row.inviteEmail) {
      return <ShareNotice title={row.name} message={"这个链接仅限指定邮箱 " + row.inviteEmail + " 访问；当前登录账号为 " + viewer.email + "，无权查看或编辑。"} action={{ href: "/login?return_to=" + encodeURIComponent("/share/" + token), label: "更换账号登录" }} />;
    }
    await redeemFileAccess(db, row, viewer);
    await recordShareAccess(db, {
      workspaceId: row.workspaceId,
      actorId: viewer.id,
      action: row.role === "editor" ? "通过可编辑分享链接加入了协作" : "通过分享链接查看了文件",
      target: row.name + " · " + viewer.email,
    });
    redirect((row.mime === SHEET_MIME ? "/sheets/" : "/docs/") + row.fileId);
  }

  // 开放只读链接：记录访问（60 秒内同一访客去重）
  await recordShareAccess(db, viewer
    ? { workspaceId: row.workspaceId, actorId: viewer.id, action: "通过分享链接查看了文件", target: row.name + " · " + viewer.email }
    : { workspaceId: row.workspaceId, actorId: row.createdBy, action: "分享了链接，有访客查看了", target: row.name + " · 匿名访客" });

  const imageResolver = (src: string) => {
    const match = /^\/api\/documents\/([^/]+)\/images\/([0-9a-f-]{36})$/i.exec(src);
    return match && match[1] === row.fileId ? "/share/" + token + "/images/" + match[2] : null;
  };
  const rendered = await renderStoredDocumentHtml(db, row.fileId, imageResolver);
  if (!rendered.mime) notFound();
  const expiresText = row.expiresAt ? new Date(row.expiresAt).toLocaleString("zh-CN") : "永久有效";
  const noCopy = Number(row.allowCopy) === 0;

  return <main className="share-public">
    {noCopy ? <ShareGuard /> : null}
    {row.watermark ? (
      <div className="share-watermark" aria-hidden="true">
        {Array.from({ length: 28 }, (_, index) => <span key={index}>{row.watermark}</span>)}
      </div>
    ) : null}
    <header className="share-public-head">
      <a className="share-public-brand" href="/"><span>云合文档</span><small>只读分享</small></a>
      <span className="share-public-badge">{noCopy ? "只读 · 不可编辑 · 禁止复制导出" : "只读 · 不可编辑"}</span>
    </header>
    <article className="share-public-paper">
      <h1>{rendered.title || row.name}</h1>
      <div className="share-public-meta">
        <span>{row.workspaceName}</span><i />
        <span>由 {row.creatorName} 分享</span><i />
        <span>{expiresText}</span>
      </div>
      <div className="share-public-content" dangerouslySetInnerHTML={{ __html: rendered.html || "<p>（空白文档）</p>" }} />
    </article>
    <footer className="share-public-foot">
      <p>{noCopy ? "这是云合文档的受保护只读页面：仅限在线查看，禁止复制、下载、导出与打印。" : "这是云合文档的公开只读页面，获得链接的人都能查看，但不能编辑。"}</p>
      <a href="/login">登录云合</a>
      <a href="/">回到首页</a>
    </footer>
  </main>;
}
