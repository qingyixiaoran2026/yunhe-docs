// 表格离线草稿队列：断网时把尚未同步的单元格写入保存在 localStorage，
// 恢复联网后按原 baseRev 重放（服务端仍按单元格 last-writer-wins 合并），刷新页面后队列仍在。
export type QueuedCellWrite = {
  id: string;
  pageId: string;
  cell: string;
  value: string;
  baseRev: number;
  queuedAt: number;
};

const STORAGE_PREFIX = "yunhe:sheet-offline:";
const MAX_QUEUE = 2000;
const MAX_VALUE = 4000;
const CELL_PATTERN = /^([A-Z]{1,2})([1-9]|[1-9][0-9]|1[0-9]{2}|200)$/;

function storageKey(sheetId: string) {
  return STORAGE_PREFIX + sheetId;
}

export function loadSheetQueue(sheetId: string): QueuedCellWrite[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(storageKey(sheetId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: QueuedCellWrite[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.id !== "string" || typeof item.pageId !== "string" || typeof item.cell !== "string" || typeof item.value !== "string") continue;
      if (!CELL_PATTERN.test(item.cell)) continue;
      const baseRev = Number.isInteger(item.baseRev) && Number(item.baseRev) >= 0 ? Number(item.baseRev) : 0;
      const queuedAt = Number.isFinite(item.queuedAt) ? Number(item.queuedAt) : Date.now();
      items.push({ id: item.id.slice(0, 80), pageId: item.pageId.slice(0, 80), cell: item.cell, value: item.value.slice(0, MAX_VALUE), baseRev, queuedAt });
    }
    return items.slice(-MAX_QUEUE);
  } catch {
    return [];
  }
}

export function saveSheetQueue(sheetId: string, items: QueuedCellWrite[]): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    if (!items.length) {
      localStorage.removeItem(storageKey(sheetId));
      return true;
    }
    localStorage.setItem(storageKey(sheetId), JSON.stringify(items.slice(-MAX_QUEUE)));
    return true;
  } catch {
    return false;
  }
}

// 同一工作表同一单元格只保留最后一次离线写入，并沿用最早的 baseRev，便于服务端识别并发冲突。
export function enqueueSheetWrite(queue: QueuedCellWrite[], entry: Omit<QueuedCellWrite, "id" | "queuedAt">): QueuedCellWrite[] {
  const index = queue.findIndex((item) => item.pageId === entry.pageId && item.cell === entry.cell);
  if (index >= 0) {
    const next = [...queue];
    next[index] = { ...next[index], value: entry.value.slice(0, MAX_VALUE), queuedAt: Date.now() };
    return next;
  }
  const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(16).slice(2, 10);
  return [...queue, { ...entry, value: entry.value.slice(0, MAX_VALUE), id, queuedAt: Date.now() }].slice(-MAX_QUEUE);
}

export function removeSheetWrite(queue: QueuedCellWrite[], id: string): QueuedCellWrite[] {
  return queue.filter((item) => item.id !== id);
}

// 供加载快照时把未同步的离线值覆盖到单元格上（按入队顺序后者覆盖前者）。
export function queuedValuesForPage(queue: QueuedCellWrite[], pageId: string): Record<string, { value: string; baseRev: number }> {
  const values: Record<string, { value: string; baseRev: number }> = {};
  for (const item of queue) {
    if (item.pageId !== pageId) continue;
    values[item.cell] = { value: item.value, baseRev: item.baseRev };
  }
  return values;
}
