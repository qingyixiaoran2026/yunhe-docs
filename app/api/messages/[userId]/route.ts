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
import { callAi, decryptAiKey, type AiSettingsRow } from "@/app/server/ai";
import { enforceRateLimit } from "@/app/server/rate-limit";

export const dynamic = "force-dynamic";
type MessageRoute = { params: Promise<{ userId: string }> };

async function friendContext(userId: string) {
  const ctx = await context();
  const friendship = await ctx.db
    .prepare(
      "SELECT id FROM friendships WHERE status = 'accepted' AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)) LIMIT 1"
    )
    .bind(ctx.user.id, userId, userId, ctx.user.id)
    .first<{ id: string }>();
  const isAssistant = userId === ASSISTANT_USER_ID;
  const isNotice = userId === NOTICE_USER_ID;
  if (!friendship && !isAssistant && !isNotice)
    throw new HttpError(403, "只有互为好友后才能发送私信。");
  const user = await ctx.db
    .prepare(
      "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE id = ? LIMIT 1"
    )
    .bind(userId)
    .first<{
      id: string;
      name: string;
      email: string;
      username: string;
      avatarStyle: string;
      avatarKey: string | null;
    }>();
  if (!user) throw new HttpError(404, "好友账号不存在。");
  return { ctx, user, isAssistant, isNotice };
}

export async function GET(_request: Request, route: MessageRoute) {
  return api(async () => {
    const { userId } = await route.params;
    const { ctx, user } = await friendContext(userId);
    const now = new Date().toISOString();
    await ctx.db
      .prepare(
        "UPDATE direct_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL"
      )
      .bind(now, userId, ctx.user.id)
      .run();
    const rows = await ctx.db
      .prepare(
        "SELECT id, sender_id AS senderId, receiver_id AS receiverId, body, created_at AS createdAt, read_at AS readAt, action_label AS actionLabel, action_url AS actionUrl FROM (SELECT rowid AS rid, * FROM direct_messages WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?) ORDER BY created_at DESC, rowid DESC LIMIT 500) ORDER BY created_at ASC, rid ASC"
      )
      .bind(ctx.user.id, userId, userId, ctx.user.id)
      .all();
    return json({
      friend: {
        id: user.id,
        name: user.name,
        email: user.email,
        username: user.username,
        avatarStyle: user.avatarStyle || "blue",
        avatarUrl: avatarUrlFor({ id: user.id, avatarKey: user.avatarKey }),
      },
      messages: rows.results,
    });
  });
}

export async function POST(request: Request, route: MessageRoute) {
  return api(async () => {
    mutation(request);
    const { userId } = await route.params;
    const { ctx, isAssistant, isNotice } = await friendContext(userId);
    if (isNotice) throw new HttpError(403, "云合通知是只读系统消息，不能回复。");
    const input = await body(request);
    const text =
      typeof input.body === "string"
        ? input.body.replace(/\r\n?/g, "\n").trim()
        : "";
    if (!text) throw new HttpError(400, "消息内容不能为空。");
    if (text.length > 4000)
      throw new HttpError(400, "单条消息最多 4000 个字符。");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
      throw new HttpError(400, "消息包含不支持的字符。");
    const message = {
      id: crypto.randomUUID(),
      senderId: ctx.user.id,
      receiverId: userId,
      body: text,
      createdAt: new Date().toISOString(),
      readAt: null as string | null,
    };
    await ctx.db
      .prepare(
        "INSERT INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at) VALUES (?, ?, ?, ?, ?, NULL)"
      )
      .bind(
        message.id,
        message.senderId,
        message.receiverId,
        message.body,
        message.createdAt
      )
      .run();
    let reply: {
      id: string;
      senderId: string;
      receiverId: string;
      body: string;
      createdAt: string;
      readAt: string | null;
      actionLabel: string | null;
      actionUrl: string | null;
    } | null = null;
    if (isAssistant) {
      let replyBody =
        "当前协作空间还没有配置 AI 模型，所以我暂时只能提供基础指引：\n\n" +
        "• 新建：点击首页右上角「新建」，可创建文档、表格、收集表、导图、流程图和白板。\n" +
        "• 团队空间：创建或加入共享空间，再邀请队友一起协作。\n" +
        "• 联系人：输入 @账号 添加好友，好友之间可以发送私信并查看已读状态。\n\n" +
        "空间队长可以在「AI 设置」中配置 OpenAI、DeepSeek 或通义千问兼容接口。";
      let actionLabel: string | null = "打开使用指南";
      let actionUrl: string | null = "/guide";
      let configured = false;
      try {
        const stored = await ctx.db
          .prepare(
            "SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_settings WHERE workspace_id = ?"
          )
          .bind(ctx.workspace.id)
          .first<AiSettingsRow>();
        if (stored) {
          configured = true;
          await enforceRateLimit(ctx.db, "ai:user:" + ctx.user.id, {
            limit: 30,
            windowMs: 5 * 60_000,
            message: "AI 请求过于频繁，请稍后再试。",
          });
          const settings: AiSettingsRow = {
            ...stored,
            apiKey: await decryptAiKey(ctx.db, stored.apiKey),
          };
          replyBody = (await callAi(settings, "chat", text)).slice(0, 4000);
          actionLabel = null;
          actionUrl = null;
        }
      } catch (error) {
        console.error(
          "assistant reply failed",
          error instanceof Error ? error.message : "unknown"
        );
        if (configured) {
          replyBody =
            "小助手暂时没有成功连接到当前空间的 AI 模型，请稍后再试，或请空间队长检查 AI 设置。";
          actionLabel = "打开使用指南";
          actionUrl = "/guide";
        }
      }
      const replyCreatedAt = new Date().toISOString();
      reply = {
        id: crypto.randomUUID(),
        senderId: ASSISTANT_USER_ID,
        receiverId: ctx.user.id,
        body: replyBody,
        createdAt: replyCreatedAt,
        readAt: null,
        actionLabel,
        actionUrl,
      };
      message.readAt = replyCreatedAt;
      await ctx.db.batch([
        ctx.db
          .prepare("UPDATE direct_messages SET read_at = ? WHERE id = ?")
          .bind(replyCreatedAt, message.id),
        ctx.db
          .prepare(
            "INSERT INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at, action_label, action_url) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)"
          )
          .bind(
            reply.id,
            reply.senderId,
            reply.receiverId,
            reply.body,
            reply.createdAt,
            reply.actionLabel,
            reply.actionUrl
          ),
      ]);
    }
    return json({ message, reply }, 201);
  });
}
