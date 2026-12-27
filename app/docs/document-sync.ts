import * as Y from "yjs";

export type DocumentInfo = {
  id: string;
  name: string;
  updatedAt: string;
  version: number;
};
export type Presence = {
  userId: string;
  name: string;
  lastSeen: string;
  clientCount: number;
  selectionFrom?: number | null;
  selectionTo?: number | null;
};
export type SyncState = {
  ready: boolean;
  connected: boolean;
  pending: number;
  error: string;
  role: string;
  userId: string;
  document: DocumentInfo | null;
  workspaceId: string;
  workspaceName: string;
  presence: Presence[];
  savedAt: number | null;
};
type Reply = {
  document: DocumentInfo;
  user: { id: string };
  workspace: { id: string; name: string };
  role: string;
  updates: { seq: number; update: string; updateId: string }[];
  cursor: number;
  hasMore: boolean;
  presence: Presence[];
};
type Pending = { updateId: string; update: string; sealed?: boolean };
const MAX_UPDATE_BYTES = 128 * 1024;
// 离线快照缓存：优先写入 IndexedDB（容量远大于 localStorage 的 5 MB 上限），
// 用于断网时重新打开文档仍能显示并继续编辑上一份已同步/未同步的正文；联网后按 Yjs 增量合并。
export type DocumentSnapshot = { userId: string; role?: string; state: string };
export type DocumentSnapshotStore = {
  available(): boolean;
  load(id: string): Promise<DocumentSnapshot | null>;
  save(id: string, snapshot: DocumentSnapshot): Promise<void>;
  clear(id: string): Promise<void>;
};
const SNAPSHOT_DB = "yunhe-offline";
const SNAPSHOT_STORE = "documents";
const SNAPSHOT_LIMIT = 8_000_000;
let snapshotDbPromise: Promise<IDBDatabase> | null = null;
function openSnapshotDb(): Promise<IDBDatabase> {
  if (!snapshotDbPromise) {
    snapshotDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(SNAPSHOT_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE))
          db.createObjectStore(SNAPSHOT_STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        snapshotDbPromise = null;
        reject(request.error ?? new Error("indexedDB unavailable"));
      };
    });
  }
  return snapshotDbPromise;
}
export function createIndexedDbSnapshotStore(): DocumentSnapshotStore {
  const available = () => typeof indexedDB !== "undefined";
  return {
    available,
    async load(id) {
      if (!available()) return null;
      try {
        const db = await openSnapshotDb();
        return await new Promise<DocumentSnapshot | null>((resolve) => {
          const request = db
            .transaction(SNAPSHOT_STORE, "readonly")
            .objectStore(SNAPSHOT_STORE)
            .get(id);
          request.onsuccess = () => {
            const record = request.result as
              | { userId?: unknown; role?: unknown; state?: unknown }
              | undefined;
            resolve(
              record &&
                typeof record.userId === "string" &&
                typeof record.state === "string"
                ? {
                    userId: record.userId,
                    role:
                      typeof record.role === "string" ? record.role : "viewer",
                    state: record.state,
                  }
                : null
            );
          };
          request.onerror = () => resolve(null);
        });
      } catch {
        return null;
      }
    },
    async save(id, snapshot) {
      if (!available()) return;
      try {
        const db = await openSnapshotDb();
        await new Promise<void>((resolve) => {
          const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
          tx.objectStore(SNAPSHOT_STORE).put({
            id,
            userId: snapshot.userId,
            role: snapshot.role ?? "viewer",
            state: snapshot.state,
            savedAt: Date.now(),
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        });
      } catch {
        // 本地离线缓存写入失败不影响正常同步
      }
    },
    async clear(id) {
      if (!available()) return;
      try {
        const db = await openSnapshotDb();
        await new Promise<void>((resolve) => {
          const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
          tx.objectStore(SNAPSHOT_STORE).delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
          tx.onabort = () => resolve();
        });
      } catch {
        // ignore
      }
    },
  };
}
export function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
function toBase64(bytes: Uint8Array) {
  let result = "";
  for (const byte of bytes) result += String.fromCharCode(byte);
  return btoa(result);
}
export class SyncError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}
export async function apiRequest<T>(
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    if (!response.ok)
      throw new SyncError(data.error || "操作未完成，请重试", response.status);
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}
export class DocumentSync {
  readonly doc = new Y.Doc();
  state: SyncState = {
    ready: false,
    connected: false,
    pending: 0,
    error: "",
    role: "viewer",
    userId: "",
    document: null,
    workspaceId: "",
    workspaceName: "",
    presence: [],
    savedAt: null,
  };
  private pending = new Map<string, Pending>();
  private cursor = 0;
  private active = false;
  private sending = false;
  private reading = false;
  private prefix = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeat = 0;
  private clientId = "";
  private storageWarning = "";
  private selection: { from: number; to: number } | null = null;
  private lastPresenceSent = 0;
  private sendingPresence = false;
  private realtimeOpen = false;
  private draftRecovered = false;
  private snapshotRestored = false;
  private snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  private snapshotSaving = false;
  private snapshotPending = false;
  constructor(
    readonly id: string,
    private emit: (state: SyncState) => void,
    private snapshots: DocumentSnapshotStore = createIndexedDbSnapshotStore()
  ) {}
  setRealtimeOpen(open: boolean) {
    this.realtimeOpen = open;
  }
  private publish(patch: Partial<SyncState> = {}) {
    this.state = { ...this.state, ...patch, pending: this.pending.size };
    if (this.state.ready && this.state.role === "viewer" && this.pending.size) {
      this.state.error =
        "当前文档为只读，仍有修改尚未同步。草稿已保留在本机，请先导出文本，或联系管理员恢复编辑权限。";
    }
    if (this.active) this.emit(this.state);
  }
  async start() {
    this.active = true;
    this.clientId = crypto.randomUUID();
    this.doc.on("update", this.changed);
    window.addEventListener("beforeunload", this.beforeUnload);
    window.addEventListener("online", this.online);
    window.addEventListener("offline", this.offline);
    if (typeof document !== "undefined")
      document.addEventListener("visibilitychange", this.visibility);
    await this.restoreSnapshot();
    await this.tick();
  }
  stop() {
    clearTimeout(this.snapshotTimer);
    if (this.state.ready && this.state.userId && this.snapshots.available()) {
      try {
        const state = toBase64(Y.encodeStateAsUpdate(this.doc));
        if (state.length <= SNAPSHOT_LIMIT)
          void this.snapshots.save(this.id, {
            userId: this.state.userId,
            role: this.state.role,
            state,
          });
      } catch {
        /* ignore */
      }
    }
    this.active = false;
    clearTimeout(this.timer);
    clearTimeout(this.flushTimer);
    this.doc.off("update", this.changed);
    window.removeEventListener("beforeunload", this.beforeUnload);
    window.removeEventListener("online", this.online);
    window.removeEventListener("offline", this.offline);
    if (typeof document !== "undefined")
      document.removeEventListener("visibilitychange", this.visibility);
    this.doc.destroy();
  }
  private snapshotUserKey() {
    return `yunhe-snapshot-user:${this.id}`;
  }
  private async restoreSnapshot() {
    if (this.snapshotRestored) return;
    this.snapshotRestored = true;
    if (!this.snapshots.available()) return;
    try {
      const expected =
        typeof localStorage !== "undefined"
          ? localStorage.getItem(this.snapshotUserKey())
          : null;
      if (!expected) return;
      const cached = await this.snapshots.load(this.id);
      if (
        !this.active ||
        !cached ||
        cached.userId !== expected ||
        !cached.state ||
        cached.state.length > SNAPSHOT_LIMIT
      )
        return;
      Y.applyUpdate(this.doc, fromBase64(cached.state), "remote");
      this.prefix = `yunhe-draft:${encodeURIComponent(cached.userId)}:${
        this.id
      }:`;
      this.recover();
      this.draftRecovered = true;
      if (!this.state.ready)
        this.publish({
          ready: true,
          connected: false,
          userId: cached.userId,
          role: cached.role === "editor" ? "editor" : "viewer",
          error: "已从本机离线缓存恢复文档，正在连接云端并自动同步…",
        });
    } catch {
      /* 离线缓存不可用时按正常联网流程加载 */
    }
  }
  private scheduleSnapshot() {
    if (
      !this.active ||
      !this.state.ready ||
      !this.state.userId ||
      !this.snapshots.available()
    )
      return;
    clearTimeout(this.snapshotTimer);
    this.snapshotTimer = setTimeout(() => {
      void this.persistSnapshot();
    }, 600);
  }
  private async persistSnapshot() {
    if (!this.state.ready || !this.state.userId) return;
    if (this.snapshotSaving) {
      this.snapshotPending = true;
      return;
    }
    this.snapshotSaving = true;
    try {
      const state = toBase64(Y.encodeStateAsUpdate(this.doc));
      if (state.length <= SNAPSHOT_LIMIT)
        await this.snapshots.save(this.id, {
          userId: this.state.userId,
          role: this.state.role,
          state,
        });
    } catch {
      /* 本地离线缓存写入失败不影响同步 */
    } finally {
      this.snapshotSaving = false;
      if (this.snapshotPending) {
        this.snapshotPending = false;
        this.scheduleSnapshot();
      }
    }
  }
  retry = () => {
    clearTimeout(this.timer);
    void this.tick();
  };
  setSelection(from: number, to: number) {
    if (!this.active || !this.state.ready) return;
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < from ||
      to > 1_000_000
    )
      return;
    if (
      this.selection &&
      this.selection.from === from &&
      this.selection.to === to
    )
      return;
    this.selection = { from, to };
    if (Date.now() - this.lastPresenceSent > 1500) void this.sendPresence();
  }
  private async sendPresence() {
    if (!this.active || this.sendingPresence) return;
    this.sendingPresence = true;
    try {
      await apiRequest(`/api/documents/${this.id}/presence`, {
        method: "POST",
        body: JSON.stringify({
          clientId: this.clientId,
          selection: this.selection,
        }),
      });
      this.lastPresenceSent = Date.now();
      this.heartbeat = Date.now();
    } catch {
      /* 下一轮心跳会重试 */
    } finally {
      this.sendingPresence = false;
    }
  }
  private online = () => this.retry();
  private offline = () => {
    if (this.active)
      this.publish({
        connected: false,
        error: "当前网络已断开，未同步的修改会保留在本机；恢复联网后自动同步。",
        presence: [],
      });
  };
  private visibility = () => {
    if (this.active && typeof document !== "undefined" && !document.hidden)
      this.retry();
  };
  private beforeUnload = (event: BeforeUnloadEvent) => {
    if (this.pending.size) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  private key(id: string) {
    return this.prefix + id;
  }
  private remember(item: Pending) {
    try {
      localStorage.setItem(this.key(item.updateId), JSON.stringify(item));
      return true;
    } catch {
      this.storageWarning =
        "浏览器本地草稿空间不足，请保持页面打开，等待同步或导出文档。";
      return false;
    }
  }
  private recover() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(this.prefix)) continue;
        try {
          const item = JSON.parse(localStorage.getItem(key) || "") as Pending;
          if (
            !/^[0-9a-f-]{36}$/i.test(item.updateId) ||
            typeof item.update !== "string" ||
            item.update.length > 174764
          )
            continue;
          Y.applyUpdate(this.doc, fromBase64(item.update), "remote");
          this.pending.set(item.updateId, {
            ...item,
            sealed: item.sealed === true,
          });
        } catch {
          /* Keep an unreadable draft for recovery; never delete it silently. */
        }
      }
    } catch {
      this.storageWarning =
        "浏览器限制本地草稿保存，请保持页面打开直到更改同步。";
    }
  }
  private changed = (update: Uint8Array, origin: unknown) => {
    if (
      origin === "remote" ||
      !this.state.ready ||
      this.state.role === "viewer" ||
      !this.active
    )
      return;
    const item = { updateId: crypto.randomUUID(), update: toBase64(update) };
    this.pending.set(item.updateId, item);
    this.remember(item);
    this.publish({ error: this.storageWarning });
    clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => void this.flush(), 250);
    this.scheduleSnapshot();
  };
  private fail(error: unknown) {
    if (!this.active) return;
    const blocked =
      error instanceof SyncError && [401, 403, 404].includes(error.status);
    this.publish({
      connected: false,
      ...(blocked ? { role: "viewer" } : {}),
      error:
        error instanceof SyncError
          ? error.message
          : "连接暂时中断，未同步的修改会保留在本机；恢复连接后自动重试。",
      presence: [],
    });
  }
  private async pull() {
    if (this.reading) return;
    this.reading = true;
    try {
      let more = true;
      while (more && this.active) {
        const reply = await apiRequest<Reply>(
          `/api/documents/${this.id}?after=${this.cursor}&limit=100`
        );
        if (!this.active) return;
        if (this.state.userId && reply.user.id !== this.state.userId)
          throw new SyncError("登录账号已变化，请刷新页面后继续。", 401);
        if (this.snapshots.available()) {
          try {
            localStorage.setItem(this.snapshotUserKey(), reply.user.id);
          } catch {
            /* 存储不可用时离线能力自动降级 */
          }
        }
        for (const row of reply.updates) {
          Y.applyUpdate(this.doc, fromBase64(row.update), "remote");
        }
        this.cursor = reply.cursor;
        more = reply.hasMore;
        this.publish({
          document: reply.document,
          role: reply.role,
          userId: reply.user.id,
          workspaceId: reply.workspace.id,
          workspaceName: reply.workspace.name,
          presence: reply.presence,
        });
      }
      if (!this.active) return;
      if (!this.draftRecovered) {
        this.prefix = `yunhe-draft:${encodeURIComponent(this.state.userId)}:${
          this.id
        }:`;
        this.recover();
        this.draftRecovered = true;
      }
      this.publish({
        ready: true,
        connected: true,
        error: this.storageWarning,
      });
      this.scheduleSnapshot();
    } finally {
      this.reading = false;
    }
  }
  private async flush() {
    if (
      this.sending ||
      !this.active ||
      !this.state.ready ||
      this.state.role === "viewer" ||
      !this.pending.size
    )
      return;
    this.sending = true;
    try {
      while (this.pending.size) {
        if (!this.active || this.state.role === "viewer") break;
        const item = this.nextBatch();
        // Once a request might have reached the server, keep its ID and payload
        // unchanged across retries, including after a browser refresh.
        if (!item.sealed) {
          item.sealed = true;
          this.remember(item);
        }
        await apiRequest(`/api/documents/${this.id}/updates`, {
          method: "POST",
          body: JSON.stringify({
            updateId: item.updateId,
            update: item.update,
          }),
        });
        // POST acknowledgements never advance the read cursor: other users' updates may precede this write.
        this.pending.delete(item.updateId);
        try {
          localStorage.removeItem(this.key(item.updateId));
        } catch {}
        this.publish({
          connected: true,
          error: this.storageWarning,
          savedAt: Date.now(),
        });
        try {
          if (
            typeof window !== "undefined" &&
            typeof window.dispatchEvent === "function"
          )
            window.dispatchEvent(new Event("yunhe:document-saved"));
        } catch {}
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.sending = false;
      this.publish();
    }
  }
  private nextBatch(): Pending {
    const entries = [...this.pending.values()],
      first = entries[0];
    if (first.sealed || entries.length < 2) return first;
    const group = [first];
    let bytes: Uint8Array = fromBase64(first.update);
    // Keep merging work bounded. A long offline draft drains as several batches.
    for (const item of entries.slice(1, 100)) {
      if (item.sealed) break;
      const merged = Y.mergeUpdates([bytes, fromBase64(item.update)]);
      if (merged.byteLength > MAX_UPDATE_BYTES) break;
      bytes = merged;
      group.push(item);
    }
    if (group.length < 2) return first;
    const batch: Pending = {
      updateId: crypto.randomUUID(),
      update: toBase64(bytes),
      sealed: true,
    };
    // Persist the replacement before touching source drafts. If storage is full,
    // retain every original and safely fall back to individual requests. A crash
    // between these steps can leave duplicates, which Yjs applies idempotently.
    if (!this.remember(batch)) return first;
    const replaced = new Set(group.map((item) => item.updateId));
    this.pending = new Map([
      [batch.updateId, batch],
      ...entries
        .filter((item) => !replaced.has(item.updateId))
        .map((item) => [item.updateId, item] as const),
    ]);
    for (const item of group) {
      try {
        localStorage.removeItem(this.key(item.updateId));
      } catch {}
    }
    this.publish();
    return batch;
  }
  private async tick() {
    if (!this.active || this.reading) return;
    clearTimeout(this.timer);
    try {
      await this.pull();
      await this.flush();
      if (this.active && Date.now() - this.heartbeat > 5000) {
        await this.sendPresence();
      }
    } catch (error) {
      this.fail(error);
    }
    if (this.active) {
      const hidden = typeof document !== "undefined" && document.hidden;
      const delay = hidden
        ? 15_000
        : !this.state.connected
        ? 4_000
        : this.realtimeOpen
        ? 8_000
        : 1_500;
      this.timer = setTimeout(() => void this.tick(), delay);
    }
  }
}
