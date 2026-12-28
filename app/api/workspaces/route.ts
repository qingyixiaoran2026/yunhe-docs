import {
  activity,
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
  owner,
  personalWorkspaceId,
  validName,
} from "@/app/server/store";
import { avatarUrlFor, workspaceIconUrlFor } from "@/app/server/session";
export const dynamic = "force-dynamic";
export async function GET() {
  return api(async () => {
    const ctx = await context();
    const personalId = await personalWorkspaceId(ctx.user.id);
    const rows = await ctx.db
      .prepare(
        "SELECT w.id, w.name, w.description, w.color_style AS colorStyle, w.icon_key AS iconKey, w.created_at AS createdAt, m.role, m.joined_at AS joinedAt, (SELECT COUNT(*) FROM memberships mm WHERE mm.workspace_id = w.id) AS memberCount, (SELECT COUNT(*) FROM files f WHERE f.workspace_id = w.id AND f.trashed = 0) AS fileCount FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? AND w.id != ? ORDER BY m.joined_at"
      )
      .bind(ctx.user.id, personalId)
      .all<{
        id: string;
        name: string;
        description: string;
        colorStyle: string;
        iconKey: string | null;
        createdAt: string;
        role: string;
        joinedAt: string;
        memberCount: number;
        fileCount: number;
      }>();
    const ids = rows.results.map((row) => row.id);
    const memberships = ids.length
      ? await ctx.db
          .prepare(
            "SELECT m.workspace_id AS workspaceId, u.id, u.name, u.username, u.avatar_style AS avatarStyle, u.avatar_key AS avatarKey, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id IN (" +
              ids.map(() => "?").join(",") +
              ") ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.joined_at LIMIT 500"
          )
          .bind(...ids)
          .all<{
            workspaceId: string;
            id: string;
            name: string;
            username: string;
            avatarStyle: string;
            avatarKey: string | null;
            role: string;
          }>()
      : { results: [] };
    const byWorkspace = new Map<string, Array<Record<string, unknown>>>();
    for (const member of memberships.results) {
      const list = byWorkspace.get(member.workspaceId) || [];
      if (list.length < 5) {
        list.push({
          id: member.id,
          name: member.name,
          username: member.username,
          role: member.role,
          avatarStyle: member.avatarStyle,
          avatarUrl: avatarUrlFor({
            id: member.id,
            avatarKey: member.avatarKey,
          }),
        });
      }
      byWorkspace.set(member.workspaceId, list);
    }
    return json({
      spaces: rows.results.map((row) => ({
        ...row,
        iconUrl: workspaceIconUrlFor(row.id, row.iconKey),
        iconKey: undefined,
        memberCount: Number(row.memberCount || 0),
        fileCount: Number(row.fileCount || 0),
        members: byWorkspace.get(row.id) || [],
      })),
    });
  });
}
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const name = validName(input.name);
    if (name.length > 50)
      throw new HttpError(400, "空间名称不能超过 50 个字符。");
    const count = await ctx.db
      .prepare("SELECT COUNT(*) AS total FROM memberships WHERE user_id = ?")
      .bind(ctx.user.id)
      .first<{ total: number }>();
    if (Number(count?.total || 0) >= 30)
      throw new HttpError(409, "最多可以加入或创建 30 个工作空间。");
    const id = "ws_" + crypto.randomUUID().replaceAll("-", "");
    const now = new Date().toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)"
        )
        .bind(id, name, now),
      ctx.db
        .prepare(
          "INSERT INTO memberships (workspace_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)"
        )
        .bind(id, ctx.user.id, now),
    ]);
    return json({ workspace: { id, name, role: "owner" } }, 201);
  });
}
export async function PATCH(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    if (input.personal === true) {
      const id = await personalWorkspaceId(ctx.user.id);
      const membership = await ctx.db
        .prepare(
          "SELECT w.id, w.name, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ?"
        )
        .bind(id, ctx.user.id)
        .first();
      if (!membership) throw new HttpError(404, "个人空间不存在。");
      await ctx.db
        .prepare("UPDATE users SET active_workspace_id = ? WHERE id = ?")
        .bind(id, ctx.user.id)
        .run();
      return json({ ok: true, workspace: membership });
    }
    if (typeof input.id === "string") {
      const membership = await ctx.db
        .prepare(
          "SELECT w.id, w.name, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ?"
        )
        .bind(input.id, ctx.user.id)
        .first();
      if (!membership) throw new HttpError(403, "你不是此空间的成员。");
      await ctx.db
        .prepare("UPDATE users SET active_workspace_id = ? WHERE id = ?")
        .bind(input.id, ctx.user.id)
        .run();
      return json({ ok: true, workspace: membership });
    }
    owner(ctx);
    const name = validName(input.name);
    if (name.length > 50)
      throw new HttpError(400, "空间名称不能超过 50 个字符。");
    await ctx.db.batch([
      ctx.db
        .prepare("UPDATE workspaces SET name = ? WHERE id = ?")
        .bind(name, ctx.workspace.id),
      activity(ctx, "重命名了空间", name),
    ]);
    return json({ ok: true });
  });
}
