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
import {
  attachmentView,
  attachmentsForMessages,
  chatAttachmentKind,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_SIZE,
  MAX_CHAT_TOTAL_SIZE,
  sanitizeChatMime,
  validChatMediaMagic,
  type ChatAttachmentKind,
} from "@/app/server/messages";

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
    const preference = await ctx.db
      .prepare(
        "SELECT muted, cleared_before AS clearedBefore FROM message_preferences WHERE user_id = ? AND peer_id = ? LIMIT 1"
      )
      .bind(ctx.user.id, userId)
      .first<{ muted: number; clearedBefore: string | null }>();
    const clearedBefore = preference?.clearedBefore || null;
    await ctx.db
      .prepare(
        "UPDATE direct_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL"
      )
      .bind(now, userId, ctx.user.id)
      .run();
    const rows = await ctx.db
      .prepare(
        "SELECT id, sender_id AS senderId, receiver_id AS receiverId, body, created_at AS createdAt, read_at AS readAt, action_label AS actionLabel, action_url AS actionUrl FROM (SELECT rowid AS rid, * FROM direct_messages WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) AND (? IS NULL OR created_at > ?) ORDER BY created_at DESC, rowid DESC LIMIT 500) ORDER BY created_at ASC, rid ASC"
      )
      .bind(
        ctx.user.id,
        userId,
        userId,
        ctx.user.id,
        clearedBefore,
        clearedBefore
      )
      .all();
    const messageRows = rows.results as Array<{
      id: string;
      senderId: string;
      receiverId: string;
      body: string;
      createdAt: string;
      readAt: string | null;
      actionLabel?: string | null;
      actionUrl?: string | null;
    }>;
    const attachmentMap = await attachmentsForMessages(
      ctx.db,
      messageRows.map((row) => row.id)
    );
    return json({
      friend: {
        id: user.id,
        name: user.name,
        email: user.email,
        username: user.username,
        avatarStyle: user.avatarStyle || "blue",
        avatarUrl: avatarUrlFor({ id: user.id, avatarKey: user.avatarKey }),
      },
      messages: messageRows.map((row) => ({
        ...row,
        attachments: attachmentMap.get(row.id) || [],
      })),
      muted: Boolean(preference?.muted),
      clearedBefore,
    });
  });
}

export async function DELETE(_request: Request, route: MessageRoute) {
  return api(async () => {
    const { userId } = await route.params;
    const { ctx } = await friendContext(userId);
    const now = new Date().toISOString();
    await ctx.db
      .prepare(
        "INSERT INTO message_preferences (user_id, peer_id, muted, cleared_before, updated_at) VALUES (?, ?, 0, ?, ?) ON CONFLICT(user_id, peer_id) DO UPDATE SET cleared_before = excluded.cleared_before, updated_at = excluded.updated_at"
      )
      .bind(ctx.user.id, userId, now, now)
      .run();
    return json({ ok: true, clearedBefore: now });
  });
}

export async function POST(request: Request, route: MessageRoute) {
  return api(async () => {
    mutation(request);
    const { userId } = await route.params;
    const { ctx, isAssistant, isNotice } = await friendContext(userId);
    if (isNotice)
      throw new HttpError(403, "云合通知是只读系统消息，不能回复。");
    const contentType = request.headers.get("content-type") || "";
    let input: Record<string, unknown> = {};
    let uploadFiles: File[] = [];
    let sourceFileIds: string[] = [];
    if (contentType.startsWith("multipart/form-data")) {
      const form = await request.formData().catch(() => null);
      if (!form) throw new HttpError(400, "消息格式无效。");
      input.body = form.get("body");
      uploadFiles = form
        .getAll("files")
        .filter(
          (item): item is File => typeof item !== "string" && item.size > 0
        );
      const rawSources = form
        .getAll("sourceFileIds")
        .filter((item): item is string => typeof item === "string");
      sourceFileIds = rawSources.map((item) => item.trim()).filter(Boolean);
    } else {
      input = await body(request);
      uploadFiles = Array.isArray(input.files)
        ? input.files.filter((item): item is File => item instanceof File)
        : [];
      sourceFileIds = Array.isArray(input.sourceFileIds)
        ? input.sourceFileIds
            .filter((item): item is string => typeof item === "string")
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
    }
    sourceFileIds = [...new Set(sourceFileIds)];
    const text =
      typeof input.body === "string"
        ? input.body.replace(/\r\n?/g, "\n").trim()
        : "";
    if (text.length > 4000)
      throw new HttpError(400, "单条消息最多 4000 个字符。");
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text))
      throw new HttpError(400, "消息包含不支持的字符。");
    const attachmentCount = uploadFiles.length + sourceFileIds.length;
    if (attachmentCount > MAX_CHAT_ATTACHMENTS)
      throw new HttpError(
        400,
        `单条消息最多发送 ${MAX_CHAT_ATTACHMENTS} 个附件。`
      );
    if (isAssistant && attachmentCount > 0)
      throw new HttpError(
        400,
        "云合小助手目前只支持文字消息，图片和文件请发送给好友。"
      );
    if (!text && attachmentCount === 0)
      throw new HttpError(400, "消息内容不能为空。");
    if (attachmentCount > 0) {
      for (const file of uploadFiles) {
        if (file.size > MAX_CHAT_ATTACHMENT_SIZE)
          throw new HttpError(413, "单个附件不能超过 25 MB。");
      }
    }
    const message = {
      id: crypto.randomUUID(),
      senderId: ctx.user.id,
      receiverId: userId,
      body: text,
      createdAt: new Date().toISOString(),
      readAt: null as string | null,
      attachments: [] as ReturnType<typeof attachmentView>[],
    };
    type PreparedAttachment = {
      id: string;
      messageId: string;
      uploaderId: string;
      kind: ChatAttachmentKind;
      objectKey: string;
      name: string;
      mime: string;
      size: number;
      createdAt: string;
    };
    const prepared: PreparedAttachment[] = [];
    const writtenKeys: string[] = [];
    let totalSize = 0;
    const prepareKey = () =>
      "chat/" + ctx.user.id + "/" + message.id + "/" + crypto.randomUUID();
    try {
      for (const file of uploadFiles) {
        totalSize += file.size;
        if (totalSize > MAX_CHAT_TOTAL_SIZE)
          throw new HttpError(413, "单条消息的附件总大小不能超过 50 MB。");
        const bytes = new Uint8Array(await file.arrayBuffer());
        const declaredMime = sanitizeChatMime(file.type);
        let mime = declaredMime;
        let kind = chatAttachmentKind(declaredMime);
        if (kind !== "file" && !validChatMediaMagic(bytes, declaredMime)) {
          mime = "application/octet-stream";
          kind = "file";
        }
        const objectKey = prepareKey();
        await ctx.bucket.put(objectKey, bytes, {
          httpMetadata: { contentType: mime },
        });
        writtenKeys.push(objectKey);
        prepared.push({
          id: crypto.randomUUID(),
          messageId: message.id,
          uploaderId: ctx.user.id,
          kind,
          objectKey,
          name:
            (file.name || "未命名文件")
              .replace(/[\u0000-\u001f\u007f]/g, "")
              .slice(0, 180) || "未命名文件",
          mime,
          size: bytes.byteLength,
          createdAt: message.createdAt,
        });
      }
      if (sourceFileIds.length) {
        const placeholders = sourceFileIds.map(() => "?").join(",");
        const sources = await ctx.db
          .prepare(
            "SELECT f.id, f.name, f.mime, f.size, f.object_key AS objectKey FROM files f JOIN memberships m ON m.workspace_id = f.workspace_id AND m.user_id = ? WHERE f.id IN (" +
              placeholders +
              ") AND f.kind = 'file' AND f.trashed = 0 AND f.object_key IS NOT NULL AND f.mime NOT LIKE 'application/vnd.yunhe.%'"
          )
          .bind(ctx.user.id, ...sourceFileIds)
          .all<{
            id: string;
            name: string;
            mime: string;
            size: number;
            objectKey: string;
          }>();
        if (sources.results.length !== sourceFileIds.length)
          throw new HttpError(404, "部分文件不存在或你没有发送权限。");
        for (const source of sources.results) {
          const size = Number(source.size || 0);
          if (size > MAX_CHAT_ATTACHMENT_SIZE)
            throw new HttpError(413, "单个附件不能超过 25 MB。");
          totalSize += size;
          if (totalSize > MAX_CHAT_TOTAL_SIZE)
            throw new HttpError(413, "单条消息的附件总大小不能超过 50 MB。");
          const object = await ctx.bucket.get(source.objectKey);
          if (!object)
            throw new HttpError(404, "文件内容暂时不可用：" + source.name);
          const mime = sanitizeChatMime(source.mime);
          const objectKey = prepareKey();
          await ctx.bucket.put(objectKey, await object.arrayBuffer(), {
            httpMetadata: { contentType: mime },
          });
          writtenKeys.push(objectKey);
          prepared.push({
            id: crypto.randomUUID(),
            messageId: message.id,
            uploaderId: ctx.user.id,
            kind: chatAttachmentKind(mime),
            objectKey,
            name: source.name.slice(0, 180),
            mime,
            size,
            createdAt: message.createdAt,
          });
        }
      }
      const statements: D1PreparedStatement[] = [
        ctx.db
          .prepare(
            "INSERT INTO direct_messages (id, sender_id, receiver_id, body, created_at, read_at) VALUES (?, ?, ?, ?, ?, NULL)"
          )
          .bind(
            message.id,
            message.senderId,
            message.receiverId,
            message.body,
            message.createdAt
          ),
        ...prepared.map((item) =>
          ctx.db
            .prepare(
              "INSERT INTO message_attachments (id, message_id, uploader_id, kind, object_key, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            )
            .bind(
              item.id,
              item.messageId,
              item.uploaderId,
              item.kind,
              item.objectKey,
              item.name,
              item.mime,
              item.size,
              item.createdAt
            )
        ),
      ];
      await ctx.db.batch(statements);
    } catch (error) {
      for (const key of writtenKeys)
        await ctx.bucket.delete(key).catch(() => undefined);
      throw error;
    }
    message.attachments = prepared.map((item) => attachmentView({ ...item }));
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
