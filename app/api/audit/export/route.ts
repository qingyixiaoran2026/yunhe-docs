import { api, context, optionalSpaceId, owner } from "@/app/server/store";
import { auditCsv, queryAuditLog } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 导出当前筛选条件下的审计日志为 CSV（带 UTF-8 BOM，Excel 可直接打开）。
export async function GET(request: Request) {
  return api(async () => {
    const url = new URL(request.url);
    const ctx = await context(
      undefined,
      optionalSpaceId(url.searchParams.get("spaceId"))
    );
    owner(ctx);
    const result = await queryAuditLog(ctx.db, ctx.workspace.id, {
      q: url.searchParams.get("q") || "",
      category: url.searchParams.get("category") || "",
      days: Number(url.searchParams.get("days") || 30),
      page: 1,
      pageSize: 1000,
    });
    const csv = auditCsv(result.items);
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="audit-${stamp}.csv"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
