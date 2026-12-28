import {
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
} from "@/app/server/store";
import { avatarUrlFor } from "@/app/server/session";
import { ASSISTANT_USER_ID, NOTICE_USER_ID } from "@/app/server/assistant";

export const dynamic = "force-dynamic";

type FriendUserRow = {
  id: string;
  name: string;
  email: string;
  username: string;
  avatarStyle: string;
  avatarKey: string | null;
  allowFriendRequests?: number;
};

type FriendshipRow = {
  id: string;
  requesterId: string;
  addresseeId: string;
  status: "pending" | "accepted";
  createdAt: string;
  acceptedAt: string | null;
};

function publicUser(row: FriendUserRow, revealEmail = true) {
  return {
    id: row.id,
    name: row.name,
    username: row.username,
    email: revealEmail ? row.email : null,
    avatarStyle: row.avatarStyle || "blue",
    avatarUrl: avatarUrlFor({ id: row.id, avatarKey: row.avatarKey }),
  };
}

export async function GET(request: Request) {
  return api(async () => {
    const ctx = await context();
    const query = (new URL(request.url).searchParams.get("q") || "")
      .trim()
      .slice(0, 80);
    const me = ctx.user.id;
    const [friendshipsResult, usersResult, messagesResult, preferencesResult] =
      await Promise.all([
        ctx.db
          .prepare(
            "SELECT id, requester_id AS requesterId, addressee_id AS addresseeId, status, created_at AS createdAt, accepted_at AS acceptedAt FROM friendships WHERE requester_id = ? OR addressee_id = ? ORDER BY created_at DESC LIMIT 1000"
          )
          .bind(me, me)
          .all<FriendshipRow>(),
        ctx.db
          .prepare(
            "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE id != ? LIMIT 1000"
          )
          .bind(me)
          .all<FriendUserRow>(),
        ctx.db
          .prepare(
            "SELECT dm.sender_id AS senderId, dm.receiver_id AS receiverId, COALESCE(NULLIF(dm.body, ''), (SELECT CASE a.kind WHEN 'image' THEN '[图片]' WHEN 'video' THEN '[视频]' ELSE '[文件] ' || a.name END FROM message_attachments a WHERE a.message_id = dm.id ORDER BY a.created_at LIMIT 1), '') AS body, dm.created_at AS createdAt, dm.read_at AS readAt FROM direct_messages dm WHERE dm.sender_id = ? OR dm.receiver_id = ? ORDER BY dm.created_at DESC, dm.rowid DESC LIMIT 5000"
          )
          .bind(me, me)
          .all<{
            senderId: string;
            receiverId: string;
            body: string;
            createdAt: string;
            readAt: string | null;
          }>(),
        ctx.db
          .prepare(
            "SELECT peer_id AS peerId, muted, cleared_before AS clearedBefore FROM message_preferences WHERE user_id = ?"
          )
          .bind(me)
          .all<{
            peerId: string;
            muted: number;
            clearedBefore: string | null;
          }>(),
      ]);
    const users = new Map(usersResult.results.map((user) => [user.id, user]));
    const preferences = new Map(
      preferencesResult.results.map((item) => [item.peerId, item])
    );
    const friendships = friendshipsResult.results;
    const accepted = new Map<string, FriendshipRow>();
    const incoming = new Map<string, FriendshipRow>();
    const outgoing = new Map<string, FriendshipRow>();
    for (const friendship of friendships) {
      if (friendship.status === "accepted") {
        accepted.set(
          friendship.requesterId === me
            ? friendship.addresseeId
            : friendship.requesterId,
          friendship
        );
      } else if (friendship.addresseeId === me)
        incoming.set(friendship.requesterId, friendship);
      else outgoing.set(friendship.addresseeId, friendship);
    }

    const conversation = new Map<
      string,
      { lastMessage: string; lastMessageAt: string; unread: number }
    >();
    for (const message of messagesResult.results) {
      const otherId =
        message.senderId === me ? message.receiverId : message.senderId;
      const clearedBefore = preferences.get(otherId)?.clearedBefore;
      if (clearedBefore && message.createdAt <= clearedBefore) continue;
      const current = conversation.get(otherId) || {
        lastMessage: "",
        lastMessageAt: "",
        unread: 0,
      };
      if (!current.lastMessage) {
        current.lastMessage = message.body;
        current.lastMessageAt = message.createdAt;
      }
      if (message.receiverId === me && !message.readAt) current.unread += 1;
      conversation.set(otherId, current);
    }
    const assistantRow = users.get(ASSISTANT_USER_ID);
    const assistantStats = conversation.get(ASSISTANT_USER_ID);
    const assistantMuted = Boolean(preferences.get(ASSISTANT_USER_ID)?.muted);
    const assistant = assistantRow
      ? {
          ...publicUser(assistantRow, false),
          since: assistantRow.allowFriendRequests ? "" : "system",
          lastMessage: assistantStats?.lastMessage || "",
          lastMessageAt: assistantStats?.lastMessageAt || "",
          unread: assistantStats?.unread || 0,
          muted: assistantMuted,
        }
      : null;
    const noticeRow = users.get(NOTICE_USER_ID);
    const noticeStats = conversation.get(NOTICE_USER_ID);
    const noticeMuted = Boolean(preferences.get(NOTICE_USER_ID)?.muted);
    const notice = noticeRow
      ? {
          ...publicUser(noticeRow, false),
          since: "system",
          lastMessage: noticeStats?.lastMessage || "",
          lastMessageAt: noticeStats?.lastMessageAt || "",
          unread: noticeStats?.unread || 0,
          muted: noticeMuted,
        }
      : null;

    const friends = [...accepted.entries()]
      .map(([userId, friendship]) => {
        const user = users.get(userId);
        if (!user) return null;
        const stats = conversation.get(userId);
        const muted = Boolean(preferences.get(userId)?.muted);
        return {
          ...publicUser(user),
          since: friendship.acceptedAt || friendship.createdAt,
          lastMessage: stats?.lastMessage || "",
          lastMessageAt: stats?.lastMessageAt || "",
          unread: stats?.unread || 0,
          muted,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort(
        (a, b) =>
          new Date(b.lastMessageAt || b.since).getTime() -
          new Date(a.lastMessageAt || a.since).getTime()
      );

    const incomingRequests = [...incoming.entries()]
      .map(([userId, friendship]) => {
        const user = users.get(userId);
        return user
          ? { ...publicUser(user), requestedAt: friendship.createdAt }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    const outgoingRequests = [...outgoing.entries()]
      .map(([userId, friendship]) => {
        const user = users.get(userId);
        return user
          ? { ...publicUser(user), requestedAt: friendship.createdAt }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    let search: Array<
      ReturnType<typeof publicUser> & {
        relation: "none" | "friend" | "incoming" | "outgoing";
      }
    > = [];
    if (query.length >= 2) {
      let results: FriendUserRow[] = [];
      let revealEmail = false;
      if (query.includes("@") && !query.startsWith("@")) {
        const email = query.toLowerCase();
        const rows = await ctx.db
          .prepare(
            "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE id != ? AND lower(email) = ? AND searchable_by_email = 1 ORDER BY created_at LIMIT 20"
          )
          .bind(me, email)
          .all<FriendUserRow>();
        results = rows.results;
        revealEmail = true;
      } else {
        const handle = query.replace(/^@+/, "").toLowerCase();
        const escaped = handle.replace(/[\\%_]/g, "\\$&");
        const rows = await ctx.db
          .prepare(
            "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE id != ? AND ((lower(username) = ? AND searchable_by_username = 1) OR (lower(name) LIKE ? ESCAPE '\\' AND searchable_by_name = 1)) ORDER BY CASE WHEN lower(username) = ? THEN 0 ELSE 1 END, name LIMIT 20"
          )
          .bind(me, handle, "%" + escaped.toLowerCase() + "%", handle)
          .all<FriendUserRow>();
        results = rows.results;
      }
      search = results.map((user) => ({
        ...publicUser(user, revealEmail),
        relation: accepted.has(user.id)
          ? "friend"
          : incoming.has(user.id)
          ? "incoming"
          : outgoing.has(user.id)
          ? "outgoing"
          : "none",
      }));
    }

    return json({
      friends,
      assistant,
      notice,
      incoming: incomingRequests,
      outgoing: outgoingRequests,
      search,
      unread:
        friends.reduce(
          (sum, friend) => sum + (friend.muted ? 0 : friend.unread),
          0
        ) +
        (assistant && !assistant.muted ? assistant.unread : 0) +
        (notice && !notice.muted ? notice.unread : 0),
      pending: incomingRequests.length,
    });
  });
}

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const me = ctx.user.id;
    const email =
      typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const userId = typeof input.userId === "string" ? input.userId.trim() : "";
    if (!userId && !email) throw new HttpError(400, "请选择要添加的好友。");
    let target: FriendUserRow | null = null;
    if (userId) {
      target = await ctx.db
        .prepare(
          "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey, allow_friend_requests AS allowFriendRequests FROM users WHERE id = ? LIMIT 1"
        )
        .bind(userId)
        .first<FriendUserRow>();
    } else {
      const matches = await ctx.db
        .prepare(
          "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey, allow_friend_requests AS allowFriendRequests FROM users WHERE lower(email) = ? ORDER BY created_at LIMIT 10"
        )
        .bind(email)
        .all<FriendUserRow>();
      if (matches.results.length > 1)
        throw new HttpError(
          409,
          "这个邮箱下有多个云合账号，请先搜索并选择具体账号。"
        );
      target = matches.results[0] || null;
    }
    if (!target)
      throw new HttpError(404, "没有找到这个云合账号，请确认对方已完成注册。");
    if (target.id === me) throw new HttpError(409, "不能添加自己为好友。");
    const existing = await ctx.db
      .prepare(
        "SELECT id, requester_id AS requesterId, addressee_id AS addresseeId, status, created_at AS createdAt, accepted_at AS acceptedAt FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?) ORDER BY created_at LIMIT 1"
      )
      .bind(me, target.id, target.id, me)
      .first<FriendshipRow>();
    const now = new Date().toISOString();
    if (existing?.status === "accepted")
      throw new HttpError(409, "你们已经是好友了。");
    if (existing) {
      if (existing.requesterId === me)
        throw new HttpError(409, "好友申请已经发送，等待对方确认。");
      await ctx.db
        .prepare(
          "UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE id = ?"
        )
        .bind(now, existing.id)
        .run();
      return json({
        status: "accepted",
        autoAccepted: true,
        user: publicUser(target),
      });
    }
    if (!target.allowFriendRequests)
      throw new HttpError(403, "对方已关闭陌生好友申请，暂时无法添加。");
    const id = crypto.randomUUID();
    await ctx.db
      .prepare(
        "INSERT INTO friendships (id, requester_id, addressee_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)"
      )
      .bind(id, me, target.id, now)
      .run();
    return json({ status: "pending", user: publicUser(target) }, 201);
  });
}

export async function PATCH(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const userId = typeof input.userId === "string" ? input.userId : "";
    const action = input.action;
    if (!userId || (action !== "accept" && action !== "reject"))
      throw new HttpError(400, "处理好友申请的操作无效。");
    const row = await ctx.db
      .prepare(
        "SELECT id FROM friendships WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'"
      )
      .bind(userId, ctx.user.id)
      .first<{ id: string }>();
    if (!row) throw new HttpError(404, "这条好友申请不存在或已经处理。");
    if (action === "accept") {
      await ctx.db
        .prepare(
          "UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE id = ?"
        )
        .bind(new Date().toISOString(), row.id)
        .run();
      return json({ status: "accepted" });
    }
    await ctx.db
      .prepare("DELETE FROM friendships WHERE id = ?")
      .bind(row.id)
      .run();
    return json({ status: "rejected" });
  });
}

export async function DELETE(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    const input = await body(request);
    const userId = typeof input.userId === "string" ? input.userId : "";
    if (!userId) throw new HttpError(400, "请选择要删除的好友。");
    const result = await ctx.db
      .prepare(
        "DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)"
      )
      .bind(ctx.user.id, userId, userId, ctx.user.id)
      .run();
    if (!result.meta.changes)
      throw new HttpError(404, "好友关系不存在或已经解除。");
    return json({ ok: true });
  });
}
