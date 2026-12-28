import {
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
} from "@/app/server/store";
import { ASSISTANT_USER_ID, NOTICE_USER_ID } from "@/app/server/assistant";

export const dynamic = "force-dynamic";
type SettingsRoute = { params: Promise<{ userId: string }> };

export async function PATCH(request: Request, route: SettingsRoute) {
  return api(async () => {
    mutation(request);
    const { userId } = await route.params;
    const ctx = await context();
    const input = await body(request);
    if (typeof input.muted !== "boolean")
      throw new HttpError(400, "缺少免打扰设置。");
    const isSystem = userId === ASSISTANT_USER_ID || userId === NOTICE_USER_ID;
    const friendship = isSystem
      ? { id: "system" }
      : await ctx.db
          .prepare(
            "SELECT id FROM friendships WHERE status = 'accepted' AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)) LIMIT 1"
          )
          .bind(ctx.user.id, userId, userId, ctx.user.id)
          .first<{ id: string }>();
    if (!friendship) throw new HttpError(403, "只能设置好友会话的免打扰。");
    const now = new Date().toISOString();
    await ctx.db
      .prepare(
        "INSERT INTO message_preferences (user_id, peer_id, muted, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, peer_id) DO UPDATE SET muted = excluded.muted, updated_at = excluded.updated_at"
      )
      .bind(ctx.user.id, userId, input.muted ? 1 : 0, now)
      .run();
    return json({ ok: true, muted: input.muted });
  });
}
