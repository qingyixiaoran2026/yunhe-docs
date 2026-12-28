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
  personalWorkspaceId,
  validName,
} from "@/app/server/store";
import { sendSystemNotice } from "@/app/server/assistant";
import { FILE_DELETE_CHILD_TABLES } from "@/app/server/file-cleanup";
import { chunkArray } from "@/app/server/sql-chunks";
import { kickRealtimeUser } from "@/worker/realtime";
import { workspaceIconUrlFor } from "@/app/server/session";

export const dynamic = "force-dynamic";

const SPACE_COLORS = new Set([
  "blue",
  "green",
  "orange",
  "violet",
  "rose",
  "slate",
]);

function cleanDescription(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, "空间说明格式无效。");
  const description = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (description.length > 300)
    throw new HttpError(400, "空间说明最多 300 个字符。");
  return description;
}

async function workspaceDetails(ctx: Awaited<ReturnType<typeof context>>) {
  const personalId = await personalWorkspaceId(ctx.user.id);
  const [members, files] = await Promise.all([
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS total FROM memberships WHERE workspace_id = ?"
      )
      .bind(ctx.workspace.id)
      .first<{ total: number }>(),
    ctx.db
      .prepare(
        "SELECT COUNT(*) AS total FROM files WHERE workspace_id = ? AND trashed = 0"
      )
      .bind(ctx.workspace.id)
      .first<{ total: number }>(),
  ]);
  return {
    ...ctx.workspace,
    iconUrl: workspaceIconUrlFor(ctx.workspace.id, ctx.workspace.iconKey),
    iconKey: undefined,
    personal: ctx.workspace.id === personalId,
    memberCount: Number(members?.total || 0),
    fileCount: Number(files?.total || 0),
  };
}

export async function GET(request: Request) {
  return api(async () => {
    const spaceId = optionalSpaceId(
      new URL(request.url).searchParams.get("spaceId")
    );
    const ctx = await context(undefined, spaceId);
    return json({ workspace: await workspaceDetails(ctx) });
  });
}

export async function PATCH(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    const name = validName(input.name);
    if (name.length > 50)
      throw new HttpError(400, "空间名称不能超过 50 个字符。");
    const description = cleanDescription(input.description);
    const colorStyle =
      input.colorStyle === undefined
        ? ctx.workspace.colorStyle
        : String(input.colorStyle);
    if (!SPACE_COLORS.has(colorStyle))
      throw new HttpError(400, "空间主题颜色无效。");
    await ctx.db.batch([
      ctx.db
        .prepare(
          "UPDATE workspaces SET name = ?, description = ?, color_style = ? WHERE id = ?"
        )
        .bind(name, description, colorStyle, ctx.workspace.id),
      activity(ctx, "更新了空间设置", name),
    ]);
    const changed =
      ctx.workspace.name !== name ||
      (ctx.workspace.description || "") !== description ||
      (ctx.workspace.colorStyle || "blue") !== colorStyle;
    const personalId = await personalWorkspaceId(ctx.user.id);
    if (changed && ctx.workspace.id !== personalId) {
      const members = await ctx.db
        .prepare(
          "SELECT user_id AS userId FROM memberships WHERE workspace_id = ? AND user_id != ?"
        )
        .bind(ctx.workspace.id, ctx.user.id)
        .all<{ userId: string }>();
      for (const member of members.results) {
        await sendSystemNotice(
          ctx.db,
          member.userId,
          ctx.user.name + " 更新了共享空间「" + name + "」的资料。",
          "打开空间",
          "/spaces/" + encodeURIComponent(ctx.workspace.id)
        ).catch((error) =>
          console.error(
            "space update notice failed",
            error instanceof Error ? error.message : "unknown"
          )
        );
      }
    }
    return json({
      workspace: await workspaceDetails({
        ...ctx,
        workspace: { ...ctx.workspace, name, description, colorStyle },
      }),
    });
  });
}

async function kickWorkspaceMembers(
  workspaceId: string,
  members: string[],
  fileIds: string[]
) {
  if (!env.REALTIME || !members.length || !fileIds.length) return;
  await Promise.all(
    members.flatMap((userId) =>
      fileIds.map((fileId) =>
        kickRealtimeUser(env.REALTIME, fileId, userId, false)
      )
    )
  );
}

async function dissolveWorkspace(ctx: Awaited<ReturnType<typeof context>>) {
  const workspaceId = ctx.workspace.id;
  const members = await ctx.db
    .prepare("SELECT user_id AS userId FROM memberships WHERE workspace_id = ?")
    .bind(workspaceId)
    .all<{ userId: string }>();
  const files = await ctx.db
    .prepare(
      "SELECT id, object_key AS objectKey FROM files WHERE workspace_id = ?"
    )
    .bind(workspaceId)
    .all<{ id: string; objectKey: string | null }>();
  const imageKeys = await ctx.db
    .prepare(
      "SELECT object_key AS objectKey FROM document_images WHERE workspace_id = ?"
    )
    .bind(workspaceId)
    .all<{ objectKey: string }>();
  const pdfKeys = await ctx.db
    .prepare(
      "SELECT r2_key AS r2Key FROM pdf_jobs WHERE workspace_id = ? AND r2_key IS NOT NULL"
    )
    .bind(workspaceId)
    .all<{ r2Key: string }>();
  const fileIds = files.results.map((file) => file.id);
  const otherMembers = members.results
    .map((member) => member.userId)
    .filter((userId) => userId !== ctx.user.id);
  await kickWorkspaceMembers(workspaceId, otherMembers, fileIds);
  for (const memberId of otherMembers) {
    await sendSystemNotice(
      ctx.db,
      memberId,
      "共享空间「" +
        ctx.workspace.name +
        "」已被队长解散。空间内的文件、成员和权限已全部移除。"
    ).catch((error) =>
      console.error(
        "dissolve notice failed",
        error instanceof Error ? error.message : "unknown"
      )
    );
  }
  for (const table of FILE_DELETE_CHILD_TABLES) {
    for (const chunk of chunkArray(fileIds, 50)) {
      await ctx.db
        .prepare(
          "DELETE FROM " +
            table +
            " WHERE file_id IN (" +
            chunk.map(() => "?").join(",") +
            ")"
        )
        .bind(...chunk)
        .run();
    }
  }
  await ctx.db.batch([
    ctx.db
      .prepare("DELETE FROM files WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM notifications WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM share_links WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM pdf_jobs WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM ai_usage WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM ai_settings WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM sso_states WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM sso_config WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM invites WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM activities WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare("DELETE FROM memberships WHERE workspace_id = ?")
      .bind(workspaceId),
    ctx.db
      .prepare(
        "UPDATE users SET active_workspace_id = NULL WHERE active_workspace_id = ?"
      )
      .bind(workspaceId),
    ctx.db.prepare("DELETE FROM workspaces WHERE id = ?").bind(workspaceId),
  ]);
  const keys = [
    ...files.results.flatMap((file) =>
      file.objectKey ? [file.objectKey] : []
    ),
    ...imageKeys.results.map((row) => row.objectKey),
    ...pdfKeys.results.map((row) => row.r2Key),
  ];
  for (const chunk of chunkArray(keys, 100)) {
    try {
      await ctx.bucket.delete(chunk);
    } catch {
      console.error("Could not remove dissolved workspace objects");
    }
  }
}

export async function DELETE(request: Request) {
  return api(async () => {
    mutation(request);
    const spaceId = optionalSpaceId(
      new URL(request.url).searchParams.get("spaceId")
    );
    if (!spaceId) throw new HttpError(400, "必须指定共享空间。");
    const ctx = await context(undefined, spaceId);
    const personalId = await personalWorkspaceId(ctx.user.id);
    if (ctx.workspace.id === personalId)
      throw new HttpError(400, "个人空间不能删除或退出。");
    if (ctx.workspace.role === "owner") {
      await dissolveWorkspace(ctx);
      return json({ ok: true, action: "dissolved" });
    }
    const owners = await ctx.db
      .prepare(
        "SELECT user_id AS userId FROM memberships WHERE workspace_id = ? AND role = 'owner'"
      )
      .bind(ctx.workspace.id)
      .all<{ userId: string }>();
    const activeFiles = await ctx.db
      .prepare(
        "SELECT id FROM files WHERE workspace_id = ? AND kind = 'file' AND trashed = 0 ORDER BY updated_at DESC LIMIT 60"
      )
      .bind(ctx.workspace.id)
      .all<{ id: string }>();
    await kickWorkspaceMembers(
      ctx.workspace.id,
      [ctx.user.id],
      activeFiles.results.map((file) => file.id)
    );
    await ctx.db.batch([
      activity(ctx, "退出了共享空间", ctx.workspace.name),
      ctx.db
        .prepare(
          "DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?"
        )
        .bind(ctx.workspace.id, ctx.user.id),
      ctx.db
        .prepare(
          "DELETE FROM file_grants WHERE user_id = ? AND file_id IN (SELECT id FROM files WHERE workspace_id = ?)"
        )
        .bind(ctx.user.id, ctx.workspace.id),
      ctx.db
        .prepare(
          "DELETE FROM stars WHERE user_id = ? AND file_id IN (SELECT id FROM files WHERE workspace_id = ?)"
        )
        .bind(ctx.user.id, ctx.workspace.id),
      ctx.db
        .prepare(
          "DELETE FROM notifications WHERE workspace_id = ? AND user_id = ?"
        )
        .bind(ctx.workspace.id, ctx.user.id),
    ]);
    await sendSystemNotice(
      ctx.db,
      ctx.user.id,
      "你已退出共享空间「" +
        ctx.workspace.name +
        "」，之后不能再访问其中的文件。",
      "查看我的团队空间",
      "/spaces"
    ).catch(() => undefined);
    for (const ownerRow of owners.results) {
      await sendSystemNotice(
        ctx.db,
        ownerRow.userId,
        ctx.user.name + " 退出了共享空间「" + ctx.workspace.name + "」。",
        "查看空间成员",
        "/spaces/" + encodeURIComponent(ctx.workspace.id)
      ).catch(() => undefined);
    }
    return json({ ok: true, action: "left" });
  });
}
