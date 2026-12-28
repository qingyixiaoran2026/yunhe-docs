import { api, context, json } from "@/app/server/store";

export const dynamic = "force-dynamic";

export async function GET() {
  return api(async () => {
    const ctx = await context();
    const rows = await ctx.db
      .prepare(
        "SELECT f.id, f.name, f.mime, f.size, f.updated_at AS updatedAt, w.name AS workspaceName FROM files f JOIN memberships m ON m.workspace_id = f.workspace_id AND m.user_id = ? JOIN workspaces w ON w.id = f.workspace_id WHERE f.kind = 'file' AND f.trashed = 0 AND f.object_key IS NOT NULL AND f.mime NOT LIKE 'application/vnd.yunhe.%' ORDER BY f.updated_at DESC LIMIT 200"
      )
      .bind(ctx.user.id)
      .all<{
        id: string;
        name: string;
        mime: string;
        size: number;
        updatedAt: string;
        workspaceName: string;
      }>();
    return json({
      files: rows.results.map((row) => ({
        ...row,
        size: Number(row.size || 0),
      })),
    });
  });
}
