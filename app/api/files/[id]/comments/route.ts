import { activity, api, body, context, getFile, HttpError, json, mutation, RouteParams, writable } from "@/app/server/store";
import { SHEET_MIME, validCell } from "@/app/server/sheets";
export const dynamic = "force-dynamic";

// 内联批注位置锚点：客户端用 Yjs RelativePosition 编码后以 Base64 字符串提交（起止成对出现）。
function validAnchorToken(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || value.length < 8 || value.length > 2048 || !/^[A-Za-z0-9+/=-]+$/.test(value)) {
    throw new HttpError(400, "批注位置锚点无效。");
  }
  return value;
}

export async function GET(_request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    await getFile(ctx, id);
    const result = await ctx.db.prepare("SELECT c.id, c.body, c.user_id AS userId, u.name AS authorName, c.parent_id AS parentId, c.resolved_at AS resolvedAt, c.anchor_text AS anchorText, c.anchor_start AS anchorStart, c.anchor_end AS anchorEnd, c.sheet_page_id AS sheetPageId, c.anchor_cell AS anchorCell, c.anchor_end_cell AS anchorEndCell, c.created_at AS createdAt FROM comments c JOIN users u ON u.id = c.user_id WHERE c.file_id = ? ORDER BY c.created_at ASC LIMIT 500").bind(id).all();
    return json({ comments: result.results });
  });
}
export async function POST(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    writable(ctx);
    const file = await getFile(ctx, id);
    const input = await body(request);
    if (typeof input.body !== "string" || !input.body.trim() || input.body.trim().length > 4000) throw new HttpError(400, "评论须为 1–4000 个字符。");
    const parentId = typeof input.parentId === "string" && input.parentId ? input.parentId : null;
    const parent = parentId
      ? await ctx.db.prepare("SELECT id, parent_id, resolved_at, user_id FROM comments WHERE id = ? AND file_id = ?").bind(parentId, id).first<{ id: string; parent_id: string | null; resolved_at: string | null; user_id: string }>()
      : null;
    if (parentId) {
      if (!parent) throw new HttpError(400, "要回复的讨论不存在。");
      if (parent.parent_id) throw new HttpError(400, "只能回复主评论，不能回复一条回复。");
      if (parent.resolved_at) throw new HttpError(400, "该讨论已解决，重新打开后再回复。");
    }
    const rawMentions = Array.isArray(input.mentions) ? input.mentions : [];
    const mentionIds = [...new Set(rawMentions.filter((value): value is string => typeof value === "string" && value.length > 0 && value.length < 64))].slice(0, 20);
    if (mentionIds.length) {
      const placeholders = mentionIds.map(() => "?").join(",");
      const rows = await ctx.db.prepare(`SELECT user_id FROM memberships WHERE workspace_id = ? AND user_id IN (${placeholders})`).bind(ctx.workspace.id, ...mentionIds).all<{ user_id: string }>();
      if (rows.results.length !== mentionIds.length) throw new HttpError(400, "提及的成员不在当前空间。");
    }
    const anchorText = typeof input.anchorText === "string" ? input.anchorText.trim().slice(0, 200) : null;
    const anchorStart = validAnchorToken(input.anchorStart);
    const anchorEnd = validAnchorToken(input.anchorEnd);
    if ((anchorStart && !anchorEnd) || (!anchorStart && anchorEnd)) throw new HttpError(400, "批注位置锚点不完整。");
    if (parentId && anchorStart) throw new HttpError(400, "回复不能附带位置锚点。");
    // 表格单元格/区域批注锚点：sheetPageId + cell + 可选 endCell
    let sheetPageId: string | null = null;
    let anchorCell: string | null = null;
    let anchorEndCell: string | null = null;
    const wantsSheetAnchor = input.sheetPageId !== undefined || input.cell !== undefined || input.endCell !== undefined;
    if (wantsSheetAnchor) {
      if (parentId) throw new HttpError(400, "回复不能附带位置锚点。");
      if (typeof input.sheetPageId !== "string" || !input.sheetPageId || typeof input.cell !== "string") throw new HttpError(400, "表格批注需要指定工作表和单元格。");
      if (file.mime !== SHEET_MIME) throw new HttpError(400, "只有在线表格可以使用单元格批注。");
      sheetPageId = input.sheetPageId.slice(0, 80);
      const pageRow = await ctx.db.prepare("SELECT id FROM sheet_pages WHERE id = ? AND file_id = ? LIMIT 1").bind(sheetPageId, id).first<{ id: string }>();
      if (!pageRow) throw new HttpError(400, "批注所在的工作表不存在。");
      anchorCell = validCell(input.cell);
      if (input.endCell !== undefined && input.endCell !== null && input.endCell !== "") anchorEndCell = validCell(input.endCell);
    }
    const commentId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const preview = input.body.trim().slice(0, 80);
    const statements = [ctx.db.prepare("INSERT INTO comments (id, file_id, user_id, body, parent_id, anchor_text, anchor_start, anchor_end, sheet_page_id, anchor_cell, anchor_end_cell, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(commentId, id, ctx.user.id, input.body.trim(), parentId, anchorText || null, anchorStart, anchorEnd, sheetPageId, anchorCell, anchorEndCell, createdAt)];
    if (!parentId) statements.push(activity(ctx, "评论了文件", file.name));
    const notify = (userId: string, kind: "mention" | "reply") => ctx.db.prepare("INSERT INTO notifications (id, user_id, workspace_id, file_id, comment_id, actor_id, kind, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(crypto.randomUUID(), userId, ctx.workspace.id, id, commentId, ctx.user.id, kind, preview, createdAt);
    for (const userId of mentionIds) {
      if (userId !== ctx.user.id) statements.push(notify(userId, "mention"));
    }
    if (parent && parent.user_id !== ctx.user.id && !mentionIds.includes(parent.user_id)) statements.push(notify(parent.user_id, "reply"));
    await ctx.db.batch(statements);
    return json({ id: commentId, body: input.body.trim(), userId: ctx.user.id, authorName: ctx.user.name, parentId, resolvedAt: null, anchorText: anchorText || null, anchorStart, anchorEnd, sheetPageId, anchorCell, anchorEndCell, mentions: mentionIds, createdAt }, 201);
  });
}
