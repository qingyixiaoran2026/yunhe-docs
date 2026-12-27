import {
  activity,
  api,
  body,
  context,
  hash,
  HttpError,
  json,
  mutation,
  type Role,
} from "@/app/server/store";
import { sendSystemNotice } from "@/app/server/assistant";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    if (typeof input.token !== "string" || !/^[a-f0-9]{64}$/i.test(input.token)) {
      throw new HttpError(400, "邀请链接无效。");
    }
    const tokenHash = await hash(input.token.toLowerCase());
    const invite = await ctx.db
      .prepare(
        "SELECT i.workspace_id, i.role, w.name FROM invites i JOIN workspaces w ON w.id = i.workspace_id JOIN memberships creator ON creator.workspace_id = i.workspace_id AND creator.user_id = i.created_by AND creator.role = 'owner' WHERE i.token_hash = ? AND i.expires_at > ?",
      )
      .bind(tokenHash, new Date().toISOString())
      .first<{ workspace_id: string; role: Role; name: string }>();
    if (!invite) throw new HttpError(410, "邀请链接已失效，请联系管理员获取新链接。");
    const existing = await ctx.db
      .prepare("SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?")
      .bind(invite.workspace_id, ctx.user.id)
      .first<{ role: Role }>();
    const role = existing?.role || invite.role;
    const targetWorkspace = {
      ...ctx.workspace,
      id: invite.workspace_id,
      name: invite.name,
      role,
    };
    const statements: D1PreparedStatement[] = [
      ctx.db
        .prepare(
          "INSERT OR IGNORE INTO memberships (workspace_id, user_id, role, joined_at) SELECT i.workspace_id, ?, i.role, ? FROM invites i JOIN memberships creator ON creator.workspace_id = i.workspace_id AND creator.user_id = i.created_by AND creator.role = 'owner' WHERE i.token_hash = ? AND i.expires_at > ?",
        )
        .bind(ctx.user.id, new Date().toISOString(), tokenHash, new Date().toISOString()),
    ];
    if (!existing) statements.push(activity({ ...ctx, workspace: targetWorkspace }, "加入了协作空间", invite.name));
    await ctx.db.batch(statements);
    const current = await ctx.db
      .prepare("SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?")
      .bind(invite.workspace_id, ctx.user.id)
      .first<{ role: Role }>();
    if (!current) throw new HttpError(410, "邀请链接已失效，请联系管理员获取新链接。");
    if (!existing) {
      await sendSystemNotice(
        ctx.db,
        ctx.user.id,
        "你已加入共享空间「" + invite.name + "」，身份是" + (current.role === "editor" ? "成员 · 可编辑" : "成员 · 只读") + "。",
        "进入共享空间",
        "/spaces/" + encodeURIComponent(invite.workspace_id),
      ).catch(() => undefined);
      const owners = await ctx.db
        .prepare("SELECT user_id AS userId FROM memberships WHERE workspace_id = ? AND role = 'owner'")
        .bind(invite.workspace_id)
        .all<{ userId: string }>();
      for (const ownerRow of owners.results) {
        await sendSystemNotice(
          ctx.db,
          ownerRow.userId,
          ctx.user.name + " 通过邀请加入了共享空间「" + invite.name + "」。",
          "查看空间成员",
          "/spaces/" + encodeURIComponent(invite.workspace_id),
        ).catch(() => undefined);
      }
    }
    return json({ ok: true, workspace: { ...invite, id: invite.workspace_id, role: current.role } });
  });
}
