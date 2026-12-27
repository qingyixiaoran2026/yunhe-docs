import { api, context, json, optionalSpaceId, owner } from "@/app/server/store";
import { queryAuditLog } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 工作空间审计日志（仅空间管理员）：合并协作动态与安全事件，支持关键词、分类、天数与分页。
export async function GET(request: Request) {
  return api(async () => {
    const url = new URL(request.url);
    const ctx = await context(
      undefined,
      optionalSpaceId(url.searchParams.get("spaceId"))
    );
    owner(ctx);
    const pageSize = Math.min(
      100,
      Math.max(10, Number(url.searchParams.get("pageSize") || 50) || 50)
    );
    const result = await queryAuditLog(ctx.db, ctx.workspace.id, {
      q: url.searchParams.get("q") || "",
      category: url.searchParams.get("category") || "",
      days: Number(url.searchParams.get("days") || 30),
      page: Number(url.searchParams.get("page") || 1),
      pageSize,
    });
    return json({ ...result, workspaceName: ctx.workspace.name });
  });
}
