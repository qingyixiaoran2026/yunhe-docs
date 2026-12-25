"use client";
import { useState } from "react";
import { CheckCircle2, LoaderCircle, MessageSquare, Send, Trash2, X } from "lucide-react";
import "./sheet-comments.css";

export type SheetComment = {
  id: string;
  body: string;
  userId: string;
  authorName: string;
  parentId?: string | null;
  resolvedAt?: string | null;
  sheetPageId?: string | null;
  anchorCell?: string | null;
  anchorEndCell?: string | null;
  createdAt: string;
};

type Props = {
  id: string;
  pageId: string;
  pageName: string;
  anchorLabel: string;
  anchorCell: string;
  anchorEndCell: string | null;
  canEdit: boolean;
  currentUserId: string;
  comments: SheetComment[];
  onReload: () => Promise<void> | void;
  onJump: (cell: string, endCell?: string | null) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
};

function formatTime(iso: string) {
  try { return new Date(iso).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
  catch { return ""; }
}

export default function SheetCommentsPanel({ id, pageId, pageName, anchorLabel, anchorCell, anchorEndCell, canEdit, currentUserId, comments, onReload, onJump, onClose, onNotice }: Props) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [sendingReply, setSendingReply] = useState(false);
  const [showResolved, setShowResolved] = useState(false);

  const pageComments = comments.filter((item) => item.sheetPageId === pageId);
  const roots = pageComments.filter((item) => !item.parentId);
  const repliesOf = (threadId: string) => pageComments.filter((item) => item.parentId === threadId);
  const resolvedCount = roots.filter((item) => item.resolvedAt).length;
  const visibleRoots = roots.filter((item) => showResolved || !item.resolvedAt);

  async function sendRoot(event: React.FormEvent) {
    event.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      const response = await fetch("/api/files/" + id + "/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: body.trim(), sheetPageId: pageId, cell: anchorCell, endCell: anchorEndCell }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error || "批注发送失败。");
      setBody("");
      await onReload();
      onNotice("已为 " + anchorLabel + " 添加批注。");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "批注发送失败。");
    } finally {
      setSending(false);
    }
  }

  async function sendReply(parentId: string) {
    if (!replyBody.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      const response = await fetch("/api/files/" + id + "/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: replyBody.trim(), parentId }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error || "回复失败。");
      setReplyBody("");
      setReplyTo("");
      await onReload();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "回复失败。");
    } finally {
      setSendingReply(false);
    }
  }

  async function toggleResolved(comment: SheetComment) {
    try {
      const response = await fetch("/api/files/" + id + "/comments/" + comment.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolved: !comment.resolvedAt }),
      });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error || "操作失败。");
      await onReload();
      onNotice(comment.resolvedAt ? "已重新打开批注。" : "批注已标记为解决。");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "操作失败。");
    }
  }

  async function removeComment(commentId: string, isRoot: boolean) {
    if (typeof window !== "undefined" && !window.confirm(isRoot ? "删除这条批注及其回复？" : "删除这条回复？")) return;
    try {
      const response = await fetch("/api/files/" + id + "/comments/" + commentId, { method: "DELETE" });
      const data = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(data.error || "删除失败。");
      await onReload();
      onNotice("批注已删除。");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "删除失败。");
    }
  }

  function anchorText(cell?: string | null, endCell?: string | null) {
    if (!cell) return "";
    return endCell && endCell !== cell ? cell + ":" + endCell : cell;
  }

  return <div className="sheet-comments-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="sheet-comments-panel" role="dialog" aria-modal="true" aria-label="单元格批注">
      <header>
        <div>
          <h2><MessageSquare size={17} />单元格批注 <span>{pageName}</span></h2>
          <p>批注锚定在单元格或选区上，点击批注定位可跳转并选中对应单元格。</p>
        </div>
        <div className="sheet-comments-head-actions">
          {resolvedCount > 0 && <button type="button" className={showResolved ? "active" : ""} onClick={() => setShowResolved((value) => !value)}>{showResolved ? "隐藏已解决" : "已解决 " + resolvedCount}</button>}
          <button type="button" aria-label="关闭单元格批注" onClick={onClose}><X size={18} /></button>
        </div>
      </header>
      <div className="sheet-comments-list">
        {visibleRoots.length ? visibleRoots.map((comment) => {
          const replies = repliesOf(comment.id);
          const anchor = anchorText(comment.anchorCell, comment.anchorEndCell);
          return <article key={comment.id} className={comment.resolvedAt ? "resolved" : ""}>
            <div className="sheet-comment-head">
              <span className="sheet-comment-avatar">{comment.authorName.slice(0, 1)}</span>
              <strong>{comment.authorName}</strong>
              <time>{formatTime(comment.createdAt)}</time>
              {comment.resolvedAt && <em className="sheet-comment-resolved">已解决</em>}
            </div>
            {anchor && <button type="button" className="sheet-comment-anchor" onClick={() => onJump(comment.anchorCell || "", comment.anchorEndCell)} title="选中该单元格区域">{anchor}</button>}
            <p>{comment.body}</p>
            <div className="sheet-comment-actions">
              {canEdit && <button type="button" onClick={() => { setReplyTo(replyTo === comment.id ? "" : comment.id); setReplyBody(""); }}>{replyTo === comment.id ? "取消回复" : replies.length ? "回复（" + replies.length + "）" : "回复"}</button>}
              {canEdit && <button type="button" onClick={() => void toggleResolved(comment)}><CheckCircle2 size={13} />{comment.resolvedAt ? "重新打开" : "解决"}</button>}
              {(comment.userId === currentUserId || canEdit) && <button type="button" className="danger" onClick={() => void removeComment(comment.id, true)}><Trash2 size={13} />删除</button>}
            </div>
            {replies.length > 0 && <div className="sheet-comment-replies">{replies.map((reply) => <article key={reply.id} className="sheet-comment-reply">
              <div className="sheet-comment-head">
                <span className="sheet-comment-avatar small">{reply.authorName.slice(0, 1)}</span>
                <strong>{reply.authorName}</strong>
                <time>{formatTime(reply.createdAt)}</time>
              </div>
              <p>{reply.body}</p>
              {(reply.userId === currentUserId || canEdit) && <div className="sheet-comment-actions"><button type="button" className="danger" onClick={() => void removeComment(reply.id, false)}><Trash2 size={13} />删除</button></div>}
            </article>)}</div>}
            {canEdit && replyTo === comment.id && <form className="sheet-comment-reply-form" onSubmit={(event) => { event.preventDefault(); void sendReply(comment.id); }}>
              <input aria-label="回复这条批注" placeholder="回复这条批注…" value={replyBody} maxLength={1000} onChange={(event) => setReplyBody(event.target.value)} />
              <button type="submit" disabled={sendingReply || !replyBody.trim()}>{sendingReply ? <LoaderCircle className="spin" size={13} /> : <Send size={13} />}发送</button>
            </form>}
          </article>;
        }) : <div className="sheet-comments-empty"><MessageSquare size={24} /><p>{resolvedCount ? "当前工作表没有未解决的批注" : "还没有批注，在下方为当前选区添加第一条吧"}</p></div>}
      </div>
      {canEdit ? <form className="sheet-comment-composer" onSubmit={sendRoot}>
        <div className="sheet-comment-quote">锚定单元格：<button type="button" onClick={() => onJump(anchorCell, anchorEndCell)}>{anchorLabel}</button></div>
        <textarea aria-label="添加单元格批注" placeholder={"为 " + anchorLabel + " 添加批注…"} value={body} maxLength={2000} onChange={(event) => setBody(event.target.value)} />
        <div className="sheet-comment-composer-actions">
          <span>先在表格中框选目标区域，再发送</span>
          <button type="submit" disabled={sending || !body.trim()}>{sending ? <LoaderCircle className="spin" size={14} /> : <Send size={14} />}发送批注</button>
        </div>
      </form> : <p className="sheet-comments-readonly">你有只读权限，可以查看批注但不能发送。</p>}
    </section>
  </div>;
}
