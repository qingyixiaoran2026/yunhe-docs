import type { CSSProperties, ReactNode } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireDb, requireObjectStore } from "@/app/server/store";
import { hashShareToken, isShareLinkExpired, shareAccessCookie, SHARE_TOKEN_PATTERN } from "@/app/server/share";
import { renderStoredDocumentHtml } from "@/app/server/document-html";
import { cellPosition, columnLabel, SHEET_MIME, type SheetNumberFormat, type SheetRow } from "@/app/server/sheets";
import { ensurePages, mergeFilter, pageCellKey, pageFilter, pickPage, stripPageCell, type SheetPage } from "@/app/server/sheet-pages";
import { displayValue, formatCellDisplay, type FormulaCache, type FormulaLookup } from "@/app/sheets/formula";
import {
  artifactTypeFromMime,
  normalizeArtifactContent,
  type ArtifactContent,
  type ArtifactField,
  type ArtifactType,
} from "@/app/server/artifacts";
import ShareGuard from "./ShareGuard";
import "../share.css";

export const dynamic = "force-dynamic";

type SharedFile = {
  fileId: string; tokenHash: string; expiresAt: string | null; createdAt: string; name: string; mime: string;
  objectKey: string | null; trashed: number; passwordHash: string | null; workspaceId: string; workspaceName: string;
  creatorName: string; createdBy: string; role: string; inviteEmail: string | null; watermark: string | null; allowCopy: number;
};

type SessionViewer = { id: string; name: string; email: string };

type StoredSheetCell = {
  cell: string;
  value: string;
  bold: number;
  italic: number;
  color: string | null;
  background: string | null;
  align: string;
  number_format: string;
  border: number;
};

type RenderedSheet = {
  pages: SheetPage[];
  activePage: SheetPage;
  displayCols: number;
  displayRows: number;
  rows: Array<{
    rowNumber: number;
    cells: Array<{
      key: string;
      text: string;
      colSpan?: number;
      rowSpan?: number;
      style?: CSSProperties;
    }>;
  }>;
};

const ARTIFACT_LABELS: Record<ArtifactType, string> = {
  form: "在线收集表",
  mindmap: "思维导图",
  flowchart: "流程图",
  whiteboard: "智能白板",
};

const FORM_FIELD_LABELS: Record<ArtifactField["type"], string> = {
  text: "单行文本",
  textarea: "多行文本",
  radio: "单选",
  checkbox: "多选",
  select: "下拉选择",
};

const FLOW_NODE_LABELS: Record<"start" | "process" | "decision" | "end", string> = {
  start: "开始",
  process: "步骤",
  decision: "判断",
  end: "结束",
};

const SAFE_COLOR = /^#[0-9a-f]{3,8}$/i;

function shareKindLabel(mime: string): string {
  if (mime === SHEET_MIME) return "在线表格";
  const artifact = artifactTypeFromMime(mime);
  if (artifact) return ARTIFACT_LABELS[artifact];
  return "在线文档";
}

function shareTargetPath(fileId: string, mime: string): string {
  if (mime === SHEET_MIME) return "/sheets/" + fileId;
  if (artifactTypeFromMime(mime)) return "/artifacts/" + fileId;
  return "/docs/" + fileId;
}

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

async function loadSharedSheet(db: D1Database, fileId: string, pageId?: string): Promise<RenderedSheet | null> {
  const meta = await db.prepare("SELECT cols, rows FROM sheets WHERE file_id = ?").bind(fileId).first<SheetRow>();
  if (!meta) return null;
  const pages = await ensurePages(db, fileId, meta.cols, meta.rows);
  const activePage = pickPage(pages, pageId);
  const cFilter = pageFilter(fileId, activePage.id);
  const mFilter = mergeFilter(fileId, activePage.id);

  const [pageRows, everyCell, mergeRows] = await Promise.all([
    db
      .prepare(
        "SELECT cell, value, bold, italic, color, background, align, number_format, border FROM sheet_cells WHERE file_id = ? AND " +
          cFilter.where +
          " ORDER BY cell",
      )
      .bind(fileId, ...cFilter.args)
      .all<StoredSheetCell>(),
    db.prepare("SELECT cell, value FROM sheet_cells WHERE file_id = ?").bind(fileId).all<{ cell: string; value: string }>(),
    db
      .prepare("SELECT start_cell, end_cell FROM sheet_merges WHERE file_id = ? AND " + mFilter.where)
      .bind(fileId, ...mFilter.args)
      .all<{ start_cell: string; end_cell: string }>(),
  ]);

  const cells = new Map<string, StoredSheetCell>();
  let maxUsedCol = 0;
  let maxUsedRow = 0;
  for (const row of pageRows.results) {
    const ref = stripPageCell(fileId, activePage.id, row.cell) || row.cell;
    cells.set(ref, row);
    const hasContent = Boolean(row.value?.trim() || row.background || row.border);
    if (hasContent) {
      try {
        const pos = cellPosition(ref);
        if (pos.col > maxUsedCol) maxUsedCol = pos.col;
        if (pos.row > maxUsedRow) maxUsedRow = pos.row;
      } catch {
        // ignore invalid cell key
      }
    }
  }

  const allValues = new Map<string, string>();
  for (const item of everyCell.results) allValues.set(item.cell, item.value);
  const pageByName = new Map(pages.map((item) => [item.name.trim().toLowerCase(), item]));
  const lookup: FormulaLookup = (ref: string) => {
    const bang = ref.lastIndexOf("!");
    if (bang < 0) return cells.get(ref)?.value;
    const sheetName = ref.slice(0, bang).trim().toLowerCase();
    const cellRef = ref.slice(bang + 1);
    const target = pageByName.get(sheetName);
    if (!target) return "#REF!";
    if (target.id === activePage.id) return cells.get(cellRef)?.value;
    return allValues.get(pageCellKey(fileId, target.id, cellRef));
  };
  const formulaCache: FormulaCache = new Map();

  const mergeStarts = new Map<string, { colSpan: number; rowSpan: number }>();
  const covered = new Set<string>();
  for (const merge of mergeRows.results) {
    const startRef = stripPageCell(fileId, activePage.id, merge.start_cell);
    const endRef = stripPageCell(fileId, activePage.id, merge.end_cell);
    if (!startRef || !endRef) continue;
    try {
      const a = cellPosition(startRef);
      const b = cellPosition(endRef);
      const sc = Math.min(a.col, b.col);
      const ec = Math.max(a.col, b.col);
      const sr = Math.min(a.row, b.row);
      const er = Math.max(a.row, b.row);
      if (ec > activePage.cols || er > activePage.rows) continue;
      if (ec > maxUsedCol) maxUsedCol = ec;
      if (er > maxUsedRow) maxUsedRow = er;
      const topLeft = columnLabel(sc) + sr;
      mergeStarts.set(topLeft, { colSpan: ec - sc + 1, rowSpan: er - sr + 1 });
      for (let r = sr; r <= er; r += 1) {
        for (let c = sc; c <= ec; c += 1) {
          const ref = columnLabel(c) + r;
          if (ref !== topLeft) covered.add(ref);
        }
      }
    } catch {
      // ignore invalid merge bounds
    }
  }

  const displayCols = Math.min(activePage.cols, Math.max(maxUsedCol + 1, Math.min(activePage.cols, 8)));
  const displayRows = Math.min(activePage.rows, Math.max(maxUsedRow + 2, Math.min(activePage.rows, 15)));

  const rows: RenderedSheet["rows"] = [];
  for (let row = 0; row < displayRows; row += 1) {
    const rowCells: RenderedSheet["rows"][number]["cells"] = [];
    for (let col = 0; col < displayCols; col += 1) {
      const ref = columnLabel(col + 1) + (row + 1);
      if (covered.has(ref)) continue;
      const cell = cells.get(ref);
      const raw = cell?.value ?? "";
      const evaluated = displayValue(ref, raw, lookup, formulaCache, activePage.name);
      const numFmt = (["general", "number", "percent", "currency"].includes(cell?.number_format || "")
        ? cell?.number_format
        : "general") as SheetNumberFormat;
      const shown = formatCellDisplay(evaluated, numFmt);
      const span = mergeStarts.get(ref);
      const style: CSSProperties = {};
      if (cell?.bold) style.fontWeight = 700;
      if (cell?.italic) style.fontStyle = "italic";
      if (cell?.color && SAFE_COLOR.test(cell.color)) style.color = cell.color;
      if (cell?.background && SAFE_COLOR.test(cell.background)) style.backgroundColor = cell.background;
      if (cell?.align === "center" || cell?.align === "right" || cell?.align === "left") style.textAlign = cell.align;
      if (cell?.border) style.borderColor = "#7a9a88";
      rowCells.push({
        key: ref,
        text: shown,
        colSpan: span && span.colSpan > 1 ? span.colSpan : undefined,
        rowSpan: span && span.rowSpan > 1 ? span.rowSpan : undefined,
        style: Object.keys(style).length ? style : undefined,
      });
    }
    rows.push({ rowNumber: row + 1, cells: rowCells });
  }

  return { pages, activePage, displayCols, displayRows, rows };
}

function renderMindmapBranch(
  node: { id: string; parentId: string | null; text: string; color: number },
  childrenByParent: Map<string, Array<{ id: string; parentId: string | null; text: string; color: number }>>,
  visited: Set<string>,
  depth: number,
): ReactNode {
  if (depth > 24 || visited.has(node.id)) return null;
  visited.add(node.id);
  const children = childrenByParent.get(node.id) ?? [];
  const tone = Math.max(0, Math.min(5, node.color % 6));
  return (
    <li key={node.id} className="share-map-item">
      <div className={"share-map-node tone-" + tone + (depth === 0 ? " is-root" : "")}>
        {node.text || "（空白节点）"}
      </div>
      {children.length > 0 ? (
        <ul className="share-map-list">
          {children.map((child) => renderMindmapBranch(child, childrenByParent, visited, depth + 1))}
        </ul>
      ) : null}
    </li>
  );
}

function SharedArtifactView({ type, content }: { type: ArtifactType; content: ArtifactContent }) {
  if (type === "form" && "fields" in content) {
    return (
      <div className="share-artifact-form">
        {content.description ? <p className="share-artifact-desc">{content.description}</p> : null}
        <div className="share-artifact-summary">
          <span>共 {content.fields.length} 道题目</span>
          <span>已收集 {content.responses.length} 份回复</span>
        </div>
        {content.fields.length ? (
          <ol className="share-form-fields">
            {content.fields.map((field, index) => (
              <li key={field.id} className="share-form-field">
                <div className="share-form-field-head">
                  <span className="share-form-index">{String(index + 1).padStart(2, "0")}</span>
                  <strong>
                    {field.label}
                    {field.required ? <em>*</em> : null}
                  </strong>
                  <span className="share-form-type">{FORM_FIELD_LABELS[field.type]}</span>
                </div>
                {field.options.length > 0 ? (
                  <ul className="share-form-options">
                    {field.options.map((option, optIdx) => (
                      <li key={optIdx}>{option}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="share-form-placeholder">
                    {field.type === "textarea" ? "（多行文本输入区）" : "（单行文本输入区）"}
                  </div>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="share-artifact-empty">（暂未添加题目）</p>
        )}
        <p className="share-artifact-note">当前为公开只读预览，不展示成员提交的隐私回复；如需填写或查看汇总，请登录云合账号打开该收集表。</p>
      </div>
    );
  }

  if (type === "mindmap" && "nodes" in content && content.nodes.length > 0 && "parentId" in content.nodes[0]) {
    const nodes = content.nodes as Array<{ id: string; parentId: string | null; text: string; color: number }>;
    const root = nodes.find((node) => node.parentId === null) ?? nodes[0];
    const childrenByParent = new Map<string, typeof nodes>();
    for (const node of nodes) {
      if (!node.parentId) continue;
      const list = childrenByParent.get(node.parentId) ?? [];
      list.push(node);
      childrenByParent.set(node.parentId, list);
    }
    return (
      <div className="share-artifact-mindmap">
        <ul className="share-map-root">
          {renderMindmapBranch(root, childrenByParent, new Set(), 0)}
        </ul>
      </div>
    );
  }

  if (type === "flowchart" && "nodes" in content) {
    const nodes = content.nodes as Array<{ id: string; type: "start" | "process" | "decision" | "end"; text: string; note: string }>;
    return (
      <div className="share-artifact-flow">
        {nodes.map((node, index) => (
          <div key={node.id} className="share-flow-step">
            <div className={"share-flow-node type-" + node.type}>
              <span className="share-flow-badge">{FLOW_NODE_LABELS[node.type]}</span>
              <strong>{node.text || "（未命名步骤）"}</strong>
              {node.note ? <p>{node.note}</p> : null}
              {node.type === "decision" ? (
                <div className="share-flow-decision">
                  <span>是 / 通过</span>
                  <span>否 / 退回</span>
                </div>
              ) : null}
            </div>
            {index < nodes.length - 1 ? <div className="share-flow-arrow" aria-hidden="true">↓</div> : null}
          </div>
        ))}
      </div>
    );
  }

  if (type === "whiteboard" && "notes" in content) {
    const sorted = [...content.notes].sort((a, b) => {
      const bandA = Math.floor(a.y / 180);
      const bandB = Math.floor(b.y / 180);
      return bandA !== bandB ? bandA - bandB : a.x - b.x;
    });
    return (
      <div className="share-artifact-board">
        {sorted.length ? (
          <div className="share-board-grid">
            {sorted.map((note) => (
              <div key={note.id} className={"share-board-note color-" + Math.max(0, Math.min(5, note.color % 6))}>
                <p>{note.text || "（空白便签）"}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="share-artifact-empty">（白板暂时为空）</p>
        )}
      </div>
    );
  }

  return <p className="share-artifact-empty">（暂无可预览内容）</p>;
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

export default async function PublicSharePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string; page?: string }>;
}) {
  const { token } = await params;
  const { error, page: pageParam } = await searchParams;
  if (!SHARE_TOKEN_PATTERN.test(token)) notFound();
  const db = requireDb();
  const hash = await hashShareToken(token);
  const row = await db.prepare(
    "SELECT s.file_id AS fileId, s.expires_at AS expiresAt, s.created_at AS createdAt, s.password_hash AS passwordHash, s.workspace_id AS workspaceId, s.created_by AS createdBy, s.role AS role, s.invite_email AS inviteEmail, s.watermark AS watermark, s.allow_copy AS allowCopy, f.name, f.mime, f.object_key AS objectKey, f.trashed, w.name AS workspaceName, u.name AS creatorName FROM share_links s JOIN files f ON f.id = s.file_id JOIN workspaces w ON w.id = s.workspace_id JOIN users u ON u.id = s.created_by WHERE s.token_hash = ?"
  ).bind(hash).first<SharedFile>();
  if (!row || row.trashed || isShareLinkExpired(row.expiresAt)) notFound();
  row.tokenHash = hash;
  const kindLabel = shareKindLabel(row.mime);

  if (row.passwordHash) {
    const cookie = await shareAccessCookie(hash, row.passwordHash);
    const provided = (await cookies()).get(cookie.name)?.value;
    if (provided !== cookie.value) {
      return <main className="share-public">
        <header className="share-public-head"><a className="share-public-brand" href="/"><span>云合文档</span><small>只读分享</small></a></header>
        <section className="share-public-paper share-password-card">
          <h1>{row.name}</h1>
          <p className="share-password-tip">这份{kindLabel}需要访问密码。请输入分享者提供的密码后查看。</p>
          {error ? <p className="share-password-error" role="alert">密码不正确，请重试。</p> : null}
          <form className="share-password-form" action="/api/share-access" method="post">
            <input type="hidden" name="token" value={token} />
            <input type="password" name="password" aria-label="访问密码" placeholder="输入访问密码" required minLength={4} maxLength={64} autoFocus />
            <button type="submit">{kindLabel === "在线文档" ? "查看文档" : "查看" + kindLabel}</button>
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
    redirect(shareTargetPath(row.fileId, row.mime));
  }

  // 开放只读链接：记录访问（60 秒内同一访客去重）
  await recordShareAccess(db, viewer
    ? { workspaceId: row.workspaceId, actorId: viewer.id, action: "通过分享链接查看了文件", target: row.name + " · " + viewer.email }
    : { workspaceId: row.workspaceId, actorId: row.createdBy, action: "分享了链接，有访客查看了", target: row.name + " · 匿名访客" });

  let heading = row.name;
  let contentNode: ReactNode = null;
  let wide = false;
  const artifactType = artifactTypeFromMime(row.mime);

  if (row.mime === SHEET_MIME) {
    const sheet = await loadSharedSheet(db, row.fileId, pageParam);
    if (!sheet) notFound();
    wide = true;
    contentNode = (
      <div className="share-sheet-view">
        {sheet.pages.length > 1 ? (
          <nav className="share-sheet-tabs" aria-label="工作表切换">
            {sheet.pages.map((p) => (
              <a
                key={p.id}
                href={"/share/" + token + "?page=" + encodeURIComponent(p.id)}
                className={p.id === sheet.activePage.id ? "active" : ""}
              >
                {p.name}
              </a>
            ))}
          </nav>
        ) : null}
        <div className="share-sheet-wrap">
          <table className="share-sheet-table">
            <thead>
              <tr>
                <th className="share-sheet-corner" aria-label="行号" />
                {Array.from({ length: sheet.displayCols }, (_, col) => (
                  <th key={col}>{columnLabel(col + 1)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((sheetRow) => (
                <tr key={sheetRow.rowNumber}>
                  <th scope="row">{sheetRow.rowNumber}</th>
                  {sheetRow.cells.map((cell) => (
                    <td
                      key={cell.key}
                      colSpan={cell.colSpan}
                      rowSpan={cell.rowSpan}
                      style={cell.style}
                    >
                      {cell.text}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="share-sheet-note">
          当前工作表：{sheet.activePage.name} · 展示 {sheet.displayCols} 列 × {sheet.displayRows} 行（共 {sheet.activePage.cols} 列 × {sheet.activePage.rows} 行）
        </p>
      </div>
    );
  } else if (artifactType) {
    if (!row.objectKey) notFound();
    const bucket = requireObjectStore();
    const object = await bucket.get(row.objectKey);
    if (!object) notFound();
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
    } catch {
      notFound();
    }
    const content = normalizeArtifactContent(artifactType, parsed);
    heading = content.title || row.name;
    wide = artifactType === "mindmap" || artifactType === "whiteboard";
    contentNode = <SharedArtifactView type={artifactType} content={content} />;
  } else {
    const imageResolver = (src: string) => {
      const match = /^\/api\/documents\/([^/]+)\/images\/([0-9a-f-]{36})$/i.exec(src);
      return match && match[1] === row.fileId ? "/share/" + token + "/images/" + match[2] : null;
    };
    const rendered = await renderStoredDocumentHtml(db, row.fileId, imageResolver);
    if (!rendered.mime) notFound();
    heading = rendered.title || row.name;
    contentNode = (
      <div className="share-public-content" dangerouslySetInnerHTML={{ __html: rendered.html || "<p>（空白文档）</p>" }} />
    );
  }

  const expiresText = row.expiresAt ? new Date(row.expiresAt).toLocaleString("zh-CN") : "永久有效";
  const noCopy = Number(row.allowCopy) === 0;

  return <main className="share-public">
    {noCopy ? <ShareGuard /> : null}
    {row.watermark ? (
      <div className="share-watermark" aria-hidden="true">
        {Array.from({ length: 28 }, (_, index) => <span key={index}>{row.watermark}</span>)}
      </div>
    ) : null}
    <header className={"share-public-head" + (wide ? " wide" : "")}>
      <a className="share-public-brand" href="/"><span>云合文档</span><small>{kindLabel} · 只读分享</small></a>
      <span className="share-public-badge">{noCopy ? "只读 · 不可编辑 · 禁止复制导出" : "只读 · 不可编辑"}</span>
    </header>
    <article className={"share-public-paper" + (wide ? " wide" : "")}>
      <h1>{heading}</h1>
      <div className="share-public-meta">
        <span>{kindLabel}</span><i />
        <span>{row.workspaceName}</span><i />
        <span>由 {row.creatorName} 分享</span><i />
        <span>{expiresText}</span>
      </div>
      {contentNode}
    </article>
    <footer className={"share-public-foot" + (wide ? " wide" : "")}>
      <p>{noCopy ? "这是云合文档的受保护只读页面：仅限在线查看，禁止复制、下载、导出与打印。" : "这是云合文档的公开只读页面，获得链接的人都能查看，但不能编辑。"}</p>
      <a href="/login">登录云合</a>
      <a href="/">回到首页</a>
    </footer>
  </main>;
}
