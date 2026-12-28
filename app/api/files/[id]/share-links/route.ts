import { activity, api, body, context, getFile, HttpError, json, mutation, RouteParams } from "@/app/server/store";
import { DOCUMENT_MIME } from "@/app/server/documents";
import { SHEET_MIME } from "@/app/server/sheets";
import { artifactTypeFromMime } from "@/app/server/artifacts";
import { hashSharePassword, hashShareToken, randomShareToken } from "@/app/server/share";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    await getFile(ctx, id);
    const rows = await ctx.db.prepare("SELECT s.token_hash AS id, s.role AS role, s.expires_at AS expiresAt, s.created_at AS createdAt, s.invite_email AS inviteEmail, s.watermark AS watermark, s.allow_copy AS allowCopy, s.password_hash IS NOT NULL AS hasPassword, u.name AS creatorName FROM share_links s JOIN users u ON u.id = s.created_by WHERE s.file_id = ? ORDER BY s.created_at DESC LIMIT 100").bind(id).all<Record<string, unknown>>();
    return json({ links: rows.results.map((row) => ({ ...row, allowCopy: Boolean(row.allowCopy), hasPassword: Boolean(row.hasPassword) })) });
  });
}

export async function POST(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    // 仅空间级管理员或编辑者可公开发布外链，避免仅获单文档临时编辑权的查看者外泄私有文档。
    const membership = await ctx.db
      .prepare("SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ? LIMIT 1")
      .bind(ctx.workspace.id, ctx.user.id)
      .first<{ role: string }>();
    if (!membership || membership.role === "viewer") {
      throw new HttpError(403, "只有空间管理员或空间编辑者可以创建分享链接。");
    }
    const shareable =
      file.kind === "file" &&
      (file.mime === DOCUMENT_MIME ||
        file.mime === SHEET_MIME ||
        Boolean(artifactTypeFromMime(file.mime)));
    if (!shareable) {
      throw new HttpError(400, "只有在线文档、表格或在线内容可以创建分享链接。");
    }
    const input = await body(request);
    const role = input.role === undefined || input.role === null ? "viewer" : input.role;
    if (role !== "viewer" && role !== "editor") throw new HttpError(400, "分享角色只能是只读（viewer）或可编辑（editor）。");
    let inviteEmail: string | null = null;
    if (input.inviteEmail !== undefined && input.inviteEmail !== null && input.inviteEmail !== "") {
      if (typeof input.inviteEmail !== "string") throw new HttpError(400, "指定邮箱格式无效。");
      const email = input.inviteEmail.trim().toLowerCase();
      if (!email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "指定邮箱格式无效。");
      inviteEmail = email;
    }
    let watermark: string | null = null;
    if (input.watermark === true) watermark = "云合文档 · 禁止外传";
    else if (typeof input.watermark === "string" && input.watermark.trim()) watermark = input.watermark.trim().slice(0, 60);
    const allowCopy = input.allowCopy !== false;
    let expiresDays: number | null = null;
    if (input.expiresDays !== undefined && input.expiresDays !== null) {
      const value = Number(input.expiresDays);
      if (!Number.isInteger(value) || value < 1 || value > 90) throw new HttpError(400, "有效期须为 1–90 天，或留空表示永久。");
      expiresDays = value;
    }
    let passwordHash: string | null = null;
    if (input.password !== undefined && input.password !== null && input.password !== "") {
      if (typeof input.password !== "string" || input.password.length < 6 || input.password.length > 64) throw new HttpError(400, "访问密码须为 6–64 个字符。");
      passwordHash = await hashSharePassword(input.password);
    }
    const token = randomShareToken();
    const tokenHash = await hashShareToken(token);
    const createdAt = new Date().toISOString();
    const expiresAt = expiresDays ? new Date(Date.now() + expiresDays * 86400_000).toISOString() : null;
    const statements: D1PreparedStatement[] = [
      ctx.db.prepare("INSERT INTO share_links (token_hash, file_id, workspace_id, role, invite_email, watermark, allow_copy, created_by, expires_at, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(tokenHash, id, ctx.workspace.id, role, inviteEmail, watermark, allowCopy ? 1 : 0, ctx.user.id, expiresAt, passwordHash, createdAt),
    ];
    // 指定邮箱且该邮箱已注册云合账号时，给对方发一条站内通知（带分享链接，点击即可打开并兑换访问权）
    if (inviteEmail) {
      const invitee = await ctx.db.prepare("SELECT id FROM users WHERE lower(email) = ? LIMIT 1").bind(inviteEmail).first<{ id: string }>();
      if (invitee && invitee.id !== ctx.user.id) {
        statements.push(ctx.db.prepare("INSERT INTO notifications (id, user_id, workspace_id, file_id, comment_id, actor_id, kind, preview, link, created_at) VALUES (?, ?, ?, ?, '', ?, 'share', ?, ?, ?)")
          .bind(crypto.randomUUID(), invitee.id, ctx.workspace.id, id, ctx.user.id, file.name.slice(0, 80), "/share/" + token, createdAt));
      }
    }
    statements.push(activity(ctx, "创建了分享链接", file.name + (inviteEmail ? " · 指定 " + inviteEmail : "") + (role === "editor" ? " · 可编辑" : " · 只读")));
    await ctx.db.batch(statements);
    return json({
      link: {
        id: tokenHash,
        url: "/share/" + token,
        role,
        expiresAt,
        createdAt,
        inviteEmail,
        watermark,
        allowCopy,
        hasPassword: Boolean(passwordHash),
        creatorName: ctx.user.name,
      },
    }, 201);
  });
}
