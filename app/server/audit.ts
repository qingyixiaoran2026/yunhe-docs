import { clientIp } from "./rate-limit";

export type SecurityEventInput = {
  userId?: string | null;
  email?: string | null;
  action: string;
  detail?: string;
  ip?: string;
};

export async function recordSecurityEvent(db: D1Database, input: SecurityEventInput): Promise<void> {
  try {
    await db
      .prepare("INSERT INTO security_events (id, user_id, email, action, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(
        crypto.randomUUID(),
        input.userId ?? null,
        String(input.email || "").trim().toLowerCase().slice(0, 254),
        input.action.slice(0, 80),
        String(input.detail || "").slice(0, 300),
        String(input.ip || "").slice(0, 80),
        new Date().toISOString(),
      )
      .run();
  } catch (error) {
    console.error("record security event failed", error instanceof Error ? error.message : "unknown");
  }
}

export function securityEventFromRequest(request: Request, input: Omit<SecurityEventInput, "ip">): SecurityEventInput {
  return { ...input, ip: clientIp(request) };
}

export type AuditItem = {
  id: string;
  source: "activity" | "security";
  category: "file" | "member" | "auth" | "ai" | "share";
  actor: string;
  email: string;
  action: string;
  target: string;
  ip: string;
  createdAt: string;
};

export type AuditQuery = {
  q?: string;
  category?: string;
  days?: number;
  page?: number;
  pageSize?: number;
};

export function auditCategory(action: string): AuditItem["category"] {
  if (/登录|登出|密码|两步|2FA|验证码|SSO|会话|注册|二次验证/.test(action)) return "auth";
  if (/成员|邀请|权限|空间/.test(action)) return "member";
  if (/AI/.test(action)) return "ai";
  if (/分享|链接|外部/.test(action)) return "share";
  return "file";
}

export async function queryAuditLog(db: D1Database, workspaceId: string, raw: AuditQuery = {}) {
  const days = Number.isFinite(Number(raw.days)) ? Math.min(365, Math.max(1, Math.floor(Number(raw.days)))) : 30;
  const pageSize = Number.isFinite(Number(raw.pageSize)) ? Math.min(1000, Math.max(10, Math.floor(Number(raw.pageSize)))) : 50;
  const page = Number.isFinite(Number(raw.page)) ? Math.max(1, Math.floor(Number(raw.page))) : 1;
  const q = String(raw.q || "").trim().toLowerCase().slice(0, 80);
  const category = ["file", "member", "auth", "ai", "share"].includes(String(raw.category)) ? String(raw.category) : "";
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const [activityRows, securityRows] = await Promise.all([
    db
      .prepare(
        "SELECT a.id, u.name AS actor, u.email AS email, a.action, a.target, '' AS ip, a.created_at AS createdAt FROM activities a JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? AND a.created_at >= ? ORDER BY a.created_at DESC LIMIT 1000",
      )
      .bind(workspaceId, since)
      .all<{ id: string; actor: string; email: string; action: string; target: string; ip: string; createdAt: string }>(),
    db
      .prepare(
        `SELECT se.id, COALESCE(u.name, se.email) AS actor, COALESCE(u.email, se.email) AS email, se.action, se.detail AS target, se.ip, se.created_at AS createdAt
         FROM security_events se
         LEFT JOIN users u ON u.id = se.user_id OR (se.user_id IS NULL AND lower(u.email) = lower(se.email))
         WHERE se.created_at >= ? AND (
           se.user_id IN (SELECT user_id FROM memberships WHERE workspace_id = ?)
           OR lower(se.email) IN (SELECT lower(us.email) FROM users us JOIN memberships m ON m.user_id = us.id WHERE m.workspace_id = ?)
         )
         ORDER BY se.created_at DESC LIMIT 1000`,
      )
      .bind(since, workspaceId, workspaceId)
      .all<{ id: string; actor: string; email: string; action: string; target: string; ip: string; createdAt: string }>(),
  ]);

  const items: AuditItem[] = [];
  for (const row of activityRows.results) {
    items.push({
      id: row.id,
      source: "activity",
      category: auditCategory(row.action),
      actor: row.actor || "未知成员",
      email: row.email || "",
      action: row.action,
      target: row.target || "",
      ip: row.ip || "",
      createdAt: row.createdAt,
    });
  }
  for (const row of securityRows.results) {
    items.push({
      id: row.id,
      source: "security",
      category: auditCategory(row.action),
      actor: row.actor || row.email || "未知账号",
      email: row.email || "",
      action: row.action,
      target: row.target || "",
      ip: row.ip || "",
      createdAt: row.createdAt,
    });
  }
  const filtered = items
    .filter((item) => (!category || item.category === category))
    .filter((item) => !q || [item.actor, item.email, item.action, item.target, item.ip].some((field) => field.toLowerCase().includes(q)))
    .sort((left, right) => (left.createdAt === right.createdAt ? right.id.localeCompare(left.id) : right.createdAt.localeCompare(left.createdAt)));

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const byCategory: Record<string, number> = { file: 0, member: 0, auth: 0, ai: 0, share: 0 };
  const actors = new Set<string>();
  let today = 0;
  let securityCount = 0;
  for (const item of filtered) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
    if (item.actor) actors.add(item.actor);
    if (item.createdAt >= todayStart.toISOString()) today += 1;
    if (item.source === "security") securityCount += 1;
  }
  const total = filtered.length;
  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    days,
    stats: { total, today, securityCount, activityCount: total - securityCount, actors: actors.size, byCategory },
  };
}

function csvCell(value: string): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

export function auditCsv(items: AuditItem[]): string {
  const header = ["时间", "成员", "邮箱", "来源", "分类", "动作", "对象", "IP"];
  const categoryLabel: Record<string, string> = { file: "文件", member: "成员与权限", auth: "登录与账号安全", ai: "AI 助手", share: "分享" };
  const lines = [header.map(csvCell).join(",")];
  for (const item of items) {
    lines.push(
      [
        item.createdAt,
        item.actor,
        item.email,
        item.source === "security" ? "安全事件" : "协作动态",
        categoryLabel[item.category] || item.category,
        item.action,
        item.target,
        item.ip,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
