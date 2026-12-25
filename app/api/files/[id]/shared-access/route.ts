import { api, context, getFile, json, RouteParams } from "@/app/server/store";
import { requireShareManager } from "@/app/server/share";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    await getFile(ctx, id);
    await requireShareManager(ctx);
    const rows = await ctx.db
      .prepare(
        "SELECT a.user_id AS userId, u.name, u.email, a.role, a.expires_at AS expiresAt, a.created_at AS createdAt, a.link_token_hash AS linkId FROM shared_file_access a JOIN users u ON u.id = a.user_id WHERE a.file_id = ? ORDER BY a.created_at DESC LIMIT 200",
      )
      .bind(id)
      .all();
    return json({ access: rows.results });
  });
}
