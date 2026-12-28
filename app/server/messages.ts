export const MAX_CHAT_ATTACHMENTS = 5;
export const MAX_CHAT_ATTACHMENT_SIZE = 25 * 1024 * 1024;
export const MAX_CHAT_TOTAL_SIZE = 50 * 1024 * 1024;

const SAFE_MIME =
  /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/i;
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
]);
const VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/ogg"]);

export type ChatAttachmentKind = "image" | "video" | "file";

export type ChatAttachmentRow = {
  id: string;
  messageId: string;
  kind: ChatAttachmentKind;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
};

export function sanitizeChatMime(raw: string | null | undefined): string {
  const normalized = (raw || "")
    .split(";")[0]
    .trim()
    .toLowerCase()
    .slice(0, 127);
  if (
    !normalized ||
    normalized.startsWith("application/vnd.yunhe.") ||
    !SAFE_MIME.test(normalized)
  )
    return "application/octet-stream";
  return normalized;
}

export function validChatMediaMagic(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 12) return false;
  if (mime === "image/png")
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  if (mime === "image/jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/gif")
    return (
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    );
  if (mime === "image/webp")
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  if (mime === "image/avif")
    return (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  if (mime === "video/mp4")
    return (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    );
  if (mime === "video/webm")
    return (
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    );
  if (mime === "video/ogg")
    return (
      bytes[0] === 0x4f &&
      bytes[1] === 0x67 &&
      bytes[2] === 0x67 &&
      bytes[3] === 0x53
    );
  return false;
}

export function chatAttachmentKind(mime: string): ChatAttachmentKind {
  if (IMAGE_TYPES.has(mime)) return "image";
  if (VIDEO_TYPES.has(mime)) return "video";
  return "file";
}

export function attachmentPreviewText(
  kind: ChatAttachmentKind,
  name: string
): string {
  if (kind === "image") return "[图片]";
  if (kind === "video") return "[视频]";
  return "[文件] " + name;
}

export function attachmentView(row: ChatAttachmentRow) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    mime: row.mime,
    size: Number(row.size || 0),
    createdAt: row.createdAt,
    url: "/api/messages/attachments/" + row.id,
    inlineUrl:
      row.kind === "image" || row.kind === "video"
        ? "/api/messages/attachments/" + row.id + "?inline=1"
        : null,
  };
}

export async function attachmentsForMessages(
  db: D1Database,
  messageIds: string[]
) {
  const grouped = new Map<string, ReturnType<typeof attachmentView>[]>();
  if (!messageIds.length) return grouped;
  for (const chunk of chunkArray(messageIds, 50)) {
    const rows = await db
      .prepare(
        "SELECT id, message_id AS messageId, kind, name, mime, size, created_at AS createdAt FROM message_attachments WHERE message_id IN (" +
          chunk.map(() => "?").join(",") +
          ") ORDER BY created_at ASC, rowid ASC"
      )
      .bind(...chunk)
      .all<ChatAttachmentRow>();
    for (const row of rows.results) {
      const list = grouped.get(row.messageId) || [];
      list.push(attachmentView(row));
      grouped.set(row.messageId, list);
    }
  }
  return grouped;
}
import { chunkArray } from "./sql-chunks";
