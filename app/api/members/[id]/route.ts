import { env } from "cloudflare:workers";
import {
  activity,
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
  RouteParams,
} from "@/app/server/store";
import { kickRealtimeUser } from "@/worker/realtime";
import { sendSystemNotice } from "@/app/server/assistant";

export const dynamic = "force-dynamic";

async function kickWorkspaceRealtime(
  db: D1Database,
  workspaceId: string,
  userId: string,
  downgradeOnly: boolean
) {
  if (!env.REALTIME) return;
  const activeFiles = await db
    .prepare(
      "SELECT id FROM files WHERE workspace_id = ? AND kind = 'file' AND trashed = 0 ORDER BY updated_at DESC LIMIT 60"
    )
    .bind(workspaceId)
    .all<{ id: string }>();
  await Promise.all(
    activeFiles.results.map((file) =>
      kickRealtimeUser(env.REALTIME, file.id, userId, downgradeOnly)
    )
  );
}

export async function PATCH(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    if (input.role !== "editor" && input.role !== "viewer")
      throw new HttpError(400, "成员权限只能设为编辑者或查看者。");
    const member = await ctx.db
      .prepare(
        "SELECT u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.user_id = ?"
      )
      .bind(ctx.workspace.id, id)
      .first<{ name: string; role: string }>();
    if (!member) throw new HttpError(404, "该成员不在此空间。");
    if (member.role === "owner")
      throw new HttpError(403, "不能修改空间管理员的权限。");
    const statements: D1PreparedStatement[] = [
      ctx.db
        .prepare(
          "UPDATE memberships SET role = ? WHERE workspace_id = ? AND user_id = ? AND role != 'owner'"
        )
        .bind(input.role, ctx.workspace.id, id),
    ];
    if (input.role === "viewer") {
      statements.push(
        ctx.db
          .prepare(
            "DELETE FROM file_grants WHERE user_id = ? AND file_id IN (SELECT id FROM files WHERE workspace_id = ?)"
          )
          .bind(id, ctx.workspace.id)
      );
    }
    statements.push(
      activity(
        ctx,
        "更新了成员权限",
        `${member.name} · ${input.role === "editor" ? "编辑者" : "查看者"}`
      )
    );
    await ctx.db.batch(statements);
    await sendSystemNotice(
      ctx.db,
      id,
      "你在共享空间「" +
        ctx.workspace.name +
        "」中的身份已调整为" +
        (input.role === "editor" ? "成员 · 可编辑" : "成员 · 只读") +
        "。",
      "进入共享空间",
      "/spaces/" + encodeURIComponent(ctx.workspace.id),
    ).catch(() => undefined);
    if (input.role === "viewer") {
      await kickWorkspaceRealtime(ctx.db, ctx.workspace.id, id, true);
    }
    return json({ ok: true });
  });
}

export async function DELETE(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const ctx = await context(
      undefined,
      optionalSpaceId(new URL(request.url).searchParams.get("spaceId"))
    );
    owner(ctx);
    const { id } = await route.params;
    const member = await ctx.db
      .prepare(
        "SELECT u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.user_id = ?"
      )
      .bind(ctx.workspace.id, id)
      .first<{ name: string; role: string }>();
    if (!member) throw new HttpError(404, "该成员不在此空间。");
    if (member.role === "owner")
      throw new HttpError(403, "不能移除空间管理员。");
    const jobs = await ctx.db
      .prepare(
        "SELECT r2_key FROM pdf_jobs WHERE workspace_id = ? AND user_id = ? AND r2_key IS NOT NULL"
      )
      .bind(ctx.workspace.id, id)
      .all<{ r2_key: string }>();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "DELETE FROM memberships WHERE workspace_id = ? AND user_id = ? AND role != 'owner'"
        )
        .bind(ctx.workspace.id, id),
      ctx.db
        .prepare("DELETE FROM invites WHERE workspace_id = ?")
        .bind(ctx.workspace.id),
      ctx.db
        .prepare(
          "DELETE FROM file_grants WHERE user_id = ? AND file_id IN (SELECT id FROM files WHERE workspace_id = ?)"
        )
        .bind(id, ctx.workspace.id),
      ctx.db
        .prepare(
          "DELETE FROM notifications WHERE workspace_id = ? AND user_id = ?"
        )
        .bind(ctx.workspace.id, id),
      ctx.db
        .prepare("DELETE FROM pdf_jobs WHERE workspace_id = ? AND user_id = ?")
        .bind(ctx.workspace.id, id),
      activity(ctx, "移除了成员", member.name),
    ]);
    await Promise.all(
      jobs.results.map((job) =>
        ctx.bucket.delete(job.r2_key).catch(() => undefined)
      )
    );
    await sendSystemNotice(
      ctx.db,
      id,
      "你已被移出共享空间「" +
        ctx.workspace.name +
        "」，之后不能再访问其中的文件。",
      "查看我的团队空间",
      "/spaces",
    ).catch(() => undefined);
    await kickWorkspaceRealtime(ctx.db, ctx.workspace.id, id, false);
    return json({ ok: true, invitesRevoked: true });
  });
}
