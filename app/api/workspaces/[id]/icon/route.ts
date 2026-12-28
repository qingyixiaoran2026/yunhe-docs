import { api, context, HttpError, RouteParams } from "@/app/server/store";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(undefined, id);
    const row = await ctx.db
      .prepare(
        "SELECT icon_key AS iconKey, icon_mime AS iconMime FROM workspaces WHERE id = ? LIMIT 1"
      )
      .bind(ctx.workspace.id)
      .first<{ iconKey: string | null; iconMime: string | null }>();
    if (!row?.iconKey) throw new HttpError(404, "空间图标不存在。");
    const object = await ctx.bucket.get(row.iconKey);
    if (!object) throw new HttpError(404, "空间图标不存在。");
    return new Response(object.body, {
      headers: {
        "Content-Type": row.iconMime || "application/octet-stream",
        "Content-Length": String(object.size),
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
