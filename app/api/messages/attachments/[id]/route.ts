import { api, context, HttpError, RouteParams } from "@/app/server/store";
import { sanitizeChatMime } from "@/app/server/messages";

export const dynamic = "force-dynamic";

export async function GET(request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context();
    const row = await ctx.db
      .prepare(
        "SELECT a.object_key AS objectKey, a.name, a.mime, a.kind, m.sender_id AS senderId, m.receiver_id AS receiverId FROM message_attachments a JOIN direct_messages m ON m.id = a.message_id WHERE a.id = ? LIMIT 1"
      )
      .bind(id)
      .first<{
        objectKey: string;
        name: string;
        mime: string;
        kind: string;
        senderId: string;
        receiverId: string;
      }>();
    if (!row) throw new HttpError(404, "附件不存在。");
    const userId = (ctx.user as { id?: string }).id || "";
    if (row.senderId !== userId && row.receiverId !== userId)
      throw new HttpError(404, "附件不存在。");
    const object = await ctx.bucket.get(row.objectKey);
    if (!object) throw new HttpError(404, "附件内容暂时不可用。");
    const mime = sanitizeChatMime(row.mime);
    const inline =
      new URL(request.url).searchParams.get("inline") === "1" &&
      (row.kind === "image" || row.kind === "video");
    const asciiName = row.name
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\]/g, "_");
    const unicodeName = encodeURIComponent(row.name).replace(
      /['()*]/g,
      (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()
    );
    return new Response(object.body, {
      headers: {
        "Content-Type": inline ? mime : "application/octet-stream",
        "Content-Length": String(object.size),
        "Content-Disposition": inline
          ? "inline"
          : `attachment; filename="${asciiName}"; filename*=UTF-8''${unicodeName}`,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  });
}
