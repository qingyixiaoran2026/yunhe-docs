import {
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
} from "@/app/server/store";
import { avatarUrlFor } from "@/app/server/session";

export const dynamic = "force-dynamic";

type GroupRow = {
  id: string;
  name: string;
  ownerId: string;
  announcement: string;
  createdAt: string;
  updatedAt: string;
  lastReadAt: string | null;
  lastMessage: string;
  lastMessageAt: string;
  unread: number;
};
type MemberRow = {
  groupId: string;
  id: string;
  name: string;
  username: string;
  avatarStyle: string;
  avatarKey: string | null;
};
export async function GET() {
  return api(async () => {
    const ctx = await context();
    const me = ctx.user.id;
    const groups = await ctx.db
      .prepare(
        "SELECT g.id, g.name, g.owner_id AS ownerId, g.announcement, g.created_at AS createdAt, g.updated_at AS updatedAt, gm.last_read_at AS lastReadAt, COALESCE((SELECT m.body FROM chat_group_messages m WHERE m.group_id = g.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1), '') AS lastMessage, COALESCE((SELECT m.created_at FROM chat_group_messages m WHERE m.group_id = g.id ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1), g.updated_at) AS lastMessageAt, (SELECT COUNT(*) FROM chat_group_messages m WHERE m.group_id = g.id AND m.sender_id != ? AND (gm.last_read_at IS NULL OR m.created_at > gm.last_read_at)) AS unread FROM chat_groups g JOIN chat_group_members gm ON gm.group_id = g.id AND gm.user_id = ? ORDER BY g.updated_at DESC LIMIT 100"
      )
      .bind(me, me)
      .all<GroupRow>();
    const groupIds = groups.results.map((group) => group.id);
    if (!groupIds.length) return json({ groups: [] });
    const placeholders = groupIds.map(() => "?").join(",");
    const members = await ctx.db
      .prepare(
        "SELECT gm.group_id AS groupId, u.id, u.name, u.username, u.avatar_style AS avatarStyle, u.avatar_key AS avatarKey FROM chat_group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id IN (" +
          placeholders +
          ") ORDER BY gm.joined_at ASC"
      )
      .bind(...groupIds)
      .all<MemberRow>();
    const membersByGroup = new Map<string, MemberRow[]>();
    for (const member of members.results) {
      const list = membersByGroup.get(member.groupId) || [];
      list.push(member);
      membersByGroup.set(member.groupId, list);
    }
    return json({
      groups: groups.results.map((group) => ({
        id: group.id,
        name: group.name,
        ownerId: group.ownerId,
        announcement: group.announcement || "",
        createdAt: group.createdAt,
        updatedAt: group.updatedAt,
        lastMessage: group.lastMessage || "",
        lastMessageAt: group.lastMessageAt || group.updatedAt,
        unread: Number(group.unread || 0),
        members: (membersByGroup.get(group.id) || []).map((member) => ({
          id: member.id,
          name: member.name,
          username: member.username,
          avatarStyle: member.avatarStyle || "blue",
          avatarUrl: avatarUrlFor({
            id: member.id,
            avatarKey: member.avatarKey,
          }),
        })),
      })),
    });
  });
}

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const name =
      typeof input.name === "string"
        ? input.name
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 40)
        : "";
    if (!name) throw new HttpError(400, "请输入群聊名称。");
    const requested = Array.isArray(input.memberIds)
      ? [
          ...new Set(
            input.memberIds
              .filter((item): item is string => typeof item === "string")
              .map((item) => item.trim())
              .filter((item) => item && item !== ctx.user.id)
          ),
        ]
      : [];
    if (!requested.length)
      throw new HttpError(400, "请至少选择一位好友加入群聊。");
    if (requested.length > 30)
      throw new HttpError(400, "一个群聊最多邀请 30 位成员。");
    const membershipCount = await ctx.db
      .prepare(
        "SELECT COUNT(*) AS total FROM chat_group_members WHERE user_id = ?"
      )
      .bind(ctx.user.id)
      .first<{ total: number }>();
    if (Number(membershipCount?.total || 0) >= 30)
      throw new HttpError(409, "最多可以加入或创建 30 个群聊。");
    const friendRows = await ctx.db
      .prepare(
        "SELECT requester_id AS requesterId, addressee_id AS addresseeId FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)"
      )
      .bind(ctx.user.id, ctx.user.id)
      .all<{ requesterId: string; addresseeId: string }>();
    const friendIds = new Set(
      friendRows.results.map((row) =>
        row.requesterId === ctx.user.id ? row.addresseeId : row.requesterId
      )
    );
    if (requested.some((id) => !friendIds.has(id)))
      throw new HttpError(403, "只能邀请已经互为好友的账号加入群聊。");
    const now = new Date().toISOString();
    const groupId = crypto.randomUUID();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO chat_groups (id, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
        )
        .bind(groupId, name, ctx.user.id, now, now),
      ...[ctx.user.id, ...requested].map((userId) =>
        ctx.db
          .prepare(
            "INSERT INTO chat_group_members (group_id, user_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)"
          )
          .bind(groupId, userId, now, userId === ctx.user.id ? now : null)
      ),
    ]);
    return json({ group: { id: groupId, name, ownerId: ctx.user.id } }, 201);
  });
}
