import { api, context, json, optionalSpaceId, owner } from "@/app/server/store";

export const dynamic = "force-dynamic";

// AI 用量统计（仅空间管理员可见）：最近 N 天的调用次数、成功/失败、字符数、耗时、按任务/用户/日期分布与最近记录。
export async function GET(request: Request) {
  return api(async () => {
    const url = new URL(request.url);
    const ctx = await context(
      undefined,
      optionalSpaceId(url.searchParams.get("spaceId"))
    );
    owner(ctx);
    const rawDays = Number(url.searchParams.get("days") || "7");
    const days = Number.isFinite(rawDays)
      ? Math.min(90, Math.max(1, Math.floor(rawDays)))
      : 7;
    const since = new Date(
      Date.now() - days * 24 * 60 * 60 * 1000
    ).toISOString();
    const workspaceId = ctx.workspace.id;
    const [totals, byTask, byDay, byUser, recent] = await Promise.all([
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS calls, COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS success, COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failed, COALESCE(SUM(chars), 0) AS chars, COALESCE(SUM(duration_ms), 0) AS durationMs FROM ai_usage WHERE workspace_id = ? AND created_at >= ?"
        )
        .bind(workspaceId, since)
        .first<{
          calls: number;
          success: number;
          failed: number;
          chars: number;
          durationMs: number;
        }>(),
      ctx.db
        .prepare(
          "SELECT task, COUNT(*) AS count, COALESCE(SUM(chars), 0) AS chars FROM ai_usage WHERE workspace_id = ? AND created_at >= ? GROUP BY task ORDER BY count DESC"
        )
        .bind(workspaceId, since)
        .all<{ task: string; count: number; chars: number }>(),
      ctx.db
        .prepare(
          "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count, COALESCE(SUM(chars), 0) AS chars FROM ai_usage WHERE workspace_id = ? AND created_at >= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC"
        )
        .bind(workspaceId, since)
        .all<{ day: string; count: number; chars: number }>(),
      ctx.db
        .prepare(
          "SELECT us.name AS name, COUNT(*) AS count, COALESCE(SUM(u.chars), 0) AS chars FROM ai_usage u JOIN users us ON us.id = u.user_id WHERE u.workspace_id = ? AND u.created_at >= ? GROUP BY u.user_id ORDER BY count DESC LIMIT 10"
        )
        .bind(workspaceId, since)
        .all<{ name: string; count: number; chars: number }>(),
      ctx.db
        .prepare(
          "SELECT u.id, u.created_at AS createdAt, us.name AS userName, u.task, u.model, u.chars, u.ok, u.error_code AS errorCode, u.duration_ms AS durationMs, u.file_id AS fileId, f.name AS fileName FROM ai_usage u JOIN users us ON us.id = u.user_id LEFT JOIN files f ON f.id = u.file_id WHERE u.workspace_id = ? ORDER BY u.created_at DESC LIMIT 20"
        )
        .bind(workspaceId)
        .all<Record<string, unknown>>(),
    ]);
    return json({
      days,
      totals: totals ?? {
        calls: 0,
        success: 0,
        failed: 0,
        chars: 0,
        durationMs: 0,
      },
      byTask: byTask.results,
      byDay: byDay.results,
      byUser: byUser.results,
      recent: recent.results.map((row) => ({ ...row, ok: Boolean(row.ok) })),
    });
  });
}
