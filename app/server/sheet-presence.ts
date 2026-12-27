import type { Context } from "./store";

export type SheetPresenceEntry = {
  userId: string;
  name: string;
  pageId: string;
  cell: string;
  endCell: string | null;
  editing: number;
  lastSeen: string;
  clientCount: number;
};

const PRESENCE_TTL_MS = 60_000;

// 每个成员只返回最近活跃的一个标签页位置，同时附带该成员的连接数。
export async function sheetPresence(ctx: Context, fileId: string): Promise<SheetPresenceEntry[]> {
  const cutoff = new Date(Date.now() - PRESENCE_TTL_MS).toISOString();
  const result = await ctx.db
    .prepare(
      "SELECT userId, name, pageId, cell, endCell, editing, lastSeen, clientCount FROM (" +
        "SELECT p.user_id AS userId, u.name AS name, p.page_id AS pageId, p.cell AS cell, p.end_cell AS endCell, p.editing AS editing, p.last_seen AS lastSeen, " +
        "COUNT(*) OVER (PARTITION BY p.user_id) AS clientCount, " +
        "ROW_NUMBER() OVER (PARTITION BY p.user_id ORDER BY p.last_seen DESC) AS rowNumber " +
        "FROM sheet_presence p JOIN users u ON u.id = p.user_id " +
        "LEFT JOIN memberships m ON m.user_id = p.user_id AND m.workspace_id = ? " +
        "WHERE p.file_id = ? AND p.last_seen > ? AND (m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM shared_file_access a WHERE a.file_id = p.file_id AND a.user_id = p.user_id AND (a.expires_at IS NULL OR a.expires_at > ?)))" +
        ") WHERE rowNumber = 1 ORDER BY lastSeen DESC LIMIT 30",
    )
    .bind(ctx.workspace.id, fileId, cutoff, cutoff)
    .all<SheetPresenceEntry>();
  return result.results;
}

export function presenceCutoff(): string {
  return new Date(Date.now() - PRESENCE_TTL_MS).toISOString();
}
