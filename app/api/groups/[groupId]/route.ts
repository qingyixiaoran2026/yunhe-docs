import {
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
} from "@/app/server/store";
import { avatarUrlFor } from "@/app/server/session";
import { NOTICE_USER_ID, sendSystemNotice } from "@/app/server/assistant";

export const dynamic = "force-dynamic";
type GroupRoute = { params: Promise<{ groupId: string }> };

async function groupMembership(groupId: string, requireOwner = false) {
  const ctx = await context();
  const group = await ctx.db
    .prepare(
      "SELECT g.id, g.name, g.owner_id AS ownerId, g.announcement, gm.last_read_at AS lastReadAt FROM chat_groups g JOIN chat_group_members gm ON gm.group_id = g.id AND gm.user_id = ? WHERE g.id = ? LIMIT 1"
    )
    .bind(ctx.user.id, groupId)
    .first<{
      id: string;
      name: string;
      ownerId: string;
      announcement: string;
      lastReadAt: string | null;
    }>();
  if (!group) throw new HttpError(404, "群聊不存在或你已不在群聊中。");
  if (requireOwner && group.ownerId !== ctx.user.id)
    throw new HttpError(403, "只有群主可以管理群聊。");
  return { ctx, group };
}

export async function GET(_request: Request, route: GroupRoute) {
  return api(async () => {
    const { groupId } = await route.params;
    const { ctx, group } = await groupMembership(groupId);
    const now = new Date().toISOString();
    await ctx.db
      .prepare(
        "UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?"
      )
      .bind(now, groupId, ctx.user.id)
      .run();
    const [members, messages] = await Promise.all([
      ctx.db
        .prepare(
          "SELECT u.id, u.name, u.username, u.avatar_style AS avatarStyle, u.avatar_key AS avatarKey FROM chat_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? ORDER BY gm.joined_at ASC"
        )
        .bind(groupId)
        .all<{
          id: string;
          name: string;
          username: string;
          avatarStyle: string;
          avatarKey: string | null;
        }>(),
      ctx.db
        .prepare(
          "SELECT id, group_id AS groupId, sender_id AS senderId, body, created_at AS createdAt FROM (SELECT rowid AS rid, * FROM chat_group_messages WHERE group_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 500) ORDER BY created_at ASC, rid ASC"
        )
        .bind(groupId)
        .all(),
    ]);
    return json({
      group: {
        id: group.id,
        name: group.name,
        ownerId: group.ownerId,
        announcement: group.announcement || "",
        members: members.results.map((member) => ({
          id: member.id,
          name: member.name,
          username: member.username,
          avatarStyle: member.avatarStyle || "blue",
          avatarUrl: avatarUrlFor({
            id: member.id,
            avatarKey: member.avatarKey,
          }),
        })),
      },
      messages: messages.results,
    });
  });
}

export async function POST(request: Request, route: GroupRoute) {
  return api(async () => {
    mutation(request);
    const { groupId } = await route.params;
    const { ctx, group } = await groupMembership(groupId);
    const input = await body(request);
    const text =
      typeof input.body === "string"
        ? input.body.replace(/\r\n?/g, "\n").trim()
        : "";
    if (!text) throw new HttpError(400, "消息内容不能为空。");
    if (text.length > 4000)
      throw new HttpError(400, "单条群消息最多 4000 个字符。");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
      throw new HttpError(400, "消息包含不支持的字符。");
    const now = new Date().toISOString();
    const message = {
      id: crypto.randomUUID(),
      groupId,
      senderId: ctx.user.id,
      body: text,
      createdAt: now,
    };
    const mentionNotices: D1PreparedStatement[] = [];
    if (text.includes("@")) {
      const handles: string[] = [];
      const pattern = /@([a-zA-Z][a-zA-Z0-9_]{2,19})/g;
      let match: RegExpExecArray | null = null;
      while ((match = pattern.exec(text)) && handles.length < 20) {
        const handle = match[1].toLowerCase();
        if (!handles.includes(handle)) handles.push(handle);
      }
      if (handles.length) {
        const mentioned = await ctx.db
          .prepare(
            "SELECT u.id FROM chat_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ? AND u.id != ? AND lower(u.username) IN (" +
              handles.map(() => "?").join(",") +
              ")"
          )
          .bind(groupId, ctx.user.id, ...handles)
          .all<{ id: string }>();
        const preview = text.length > 180 ? text.slice(0, 180) + "…" : text;
        for (const member of mentioned.results)
          mentionNotices.push(
            ctx.db
              .prepare(
                "INSERT INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at, action_label, action_url) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)"
              )
              .bind(
                crypto.randomUUID(),
                NOTICE_USER_ID,
                member.id,
                `${ctx.user.name} 在群聊「${group.name}」中提到了你：\n${preview}`,
                now,
                "打开联系人",
                "/?messenger=1"
              )
          );
      }
    }
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO chat_group_messages (id, group_id, sender_id, body, created_at) VALUES (?, ?, ?, ?, ?)"
        )
        .bind(
          message.id,
          message.groupId,
          message.senderId,
          message.body,
          message.createdAt
        ),
      ctx.db
        .prepare("UPDATE chat_groups SET updated_at = ? WHERE id = ?")
        .bind(now, groupId),
      ctx.db
        .prepare(
          "UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?"
        )
        .bind(now, groupId, ctx.user.id),
      ...mentionNotices,
    ]);
    return json({ message }, 201);
  });
}

export async function PATCH(request: Request, route: GroupRoute) {
  return api(async () => {
    mutation(request);
    const { groupId } = await route.params;
    const { ctx, group } = await groupMembership(groupId, true);
    const input = await body(request);
    let name = group.name;
    let announcement = group.announcement || "";
    let ownerId = group.ownerId;
    const changes: string[] = [];
    if (typeof input.name === "string") {
      const next = input.name
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 40);
      if (!next) throw new HttpError(400, "群聊名称不能为空。");
      if (next !== name) {
        name = next;
        changes.push(`群名称改为「${next}」`);
      }
    }
    if (typeof input.announcement === "string") {
      const next = input.announcement
        .replace(/\r\n?/g, "\n")
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
        .trim()
        .slice(0, 300);
      if (next !== announcement) {
        announcement = next;
        changes.push(next ? "群公告已更新" : "群公告已清空");
      }
    }
    if (
      typeof input.ownerId === "string" &&
      input.ownerId &&
      input.ownerId !== ownerId
    ) {
      const nextOwner = await ctx.db
        .prepare(
          "SELECT user_id AS userId FROM chat_group_members WHERE group_id = ? AND user_id = ? LIMIT 1"
        )
        .bind(groupId, input.ownerId)
        .first<{ userId: string }>();
      if (!nextOwner) throw new HttpError(400, "新群主必须是当前群成员。");
      ownerId = nextOwner.userId;
      changes.push("群主已完成转让");
    }
    if (!changes.length) throw new HttpError(400, "没有需要保存的修改。");
    const now = new Date().toISOString();
    await ctx.db
      .prepare(
        "UPDATE chat_groups SET name = ?, announcement = ?, owner_id = ?, updated_at = ? WHERE id = ?"
      )
      .bind(name, announcement, ownerId, now, groupId)
      .run();
    const members = await ctx.db
      .prepare(
        "SELECT user_id AS userId FROM chat_group_members WHERE group_id = ? AND user_id != ?"
      )
      .bind(groupId, ctx.user.id)
      .all<{ userId: string }>();
    const notice = `群聊「${name}」已更新：${changes.join("；")}。`;
    await Promise.all(
      members.results.map((member) =>
        sendSystemNotice(ctx.db, member.userId, notice).catch((error) =>
          console.error("group update notice failed", error)
        )
      )
    );
    return json({
      ok: true,
      group: { id: groupId, name, announcement, ownerId },
    });
  });
}

export async function DELETE(_request: Request, route: GroupRoute) {
  return api(async () => {
    const { groupId } = await route.params;
    const { ctx, group } = await groupMembership(groupId);
    const members = await ctx.db
      .prepare(
        "SELECT user_id AS userId FROM chat_group_members WHERE group_id = ? AND user_id != ?"
      )
      .bind(groupId, ctx.user.id)
      .all<{ userId: string }>();
    const disbanded = group.ownerId === ctx.user.id;
    if (disbanded)
      await ctx.db
        .prepare("DELETE FROM chat_groups WHERE id = ?")
        .bind(groupId)
        .run();
    else
      await ctx.db
        .prepare(
          "DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?"
        )
        .bind(groupId, ctx.user.id)
        .run();
    const notice = disbanded
      ? `群主 ${ctx.user.name} 已解散群聊「${group.name}」。`
      : `${ctx.user.name} 已退出群聊「${group.name}」。`;
    await Promise.all(
      members.results.map((member) =>
        sendSystemNotice(ctx.db, member.userId, notice).catch((error) =>
          console.error("group notice failed", error)
        )
      )
    );
    return json({ ok: true, disbanded });
  });
}
