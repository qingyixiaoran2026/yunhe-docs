import { api, context, json, personalWorkspaceId } from "@/app/server/store";
import { searchWorkspaceContent } from "@/app/server/search";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return api(async () => {
    const ctx = await context();
    const params = new URL(request.url).searchParams;
    const query = (params.get("q") || "").trim().slice(0, 80);
    if (!query) return json({ results: [], query });
    if (params.get("scope") === "all") {
      const personalId = await personalWorkspaceId(ctx.user.id);
      const spaces = await ctx.db
        .prepare(
          "SELECT w.id, w.name FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY CASE WHEN w.id = ? THEN 0 ELSE 1 END, m.joined_at LIMIT 20"
        )
        .bind(ctx.user.id, personalId)
        .all<{ id: string; name: string }>();
      const groups = await Promise.all(
        spaces.results.map(async (space) => {
          const hits = await searchWorkspaceContent(ctx.db, space.id, query);
          const label = space.id === personalId ? "我的空间" : space.name;
          return hits.map((hit) => {
            const href =
              hit.href?.startsWith("/?file=") && space.id !== personalId
                ? "/spaces/" + encodeURIComponent(space.id) + hit.href.slice(1)
                : hit.href;
            return {
              ...hit,
              href,
              workspaceId: space.id,
              workspaceName: label,
              location: label + (hit.location ? " · " + hit.location : ""),
            };
          });
        })
      );
      return json({ results: groups.flat().slice(0, 80), query, scope: "all" });
    }
    const results = await searchWorkspaceContent(
      ctx.db,
      ctx.workspace.id,
      query
    );
    return json({ results, query });
  });
}
