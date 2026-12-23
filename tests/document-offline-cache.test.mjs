import assert from "node:assert/strict";
import { readFile, writeFile, unlink } from "node:fs/promises";
import { setImmediate as nextTurn } from "node:timers/promises";
import ts from "typescript";
import * as Y from "yjs";

// 文档离线快照缓存：断网重开后从 IndexedDB 快照恢复正文并继续编辑，联网后按 Yjs 增量合并同步；
// 快照按账号绑定，换账号不会显示上一账号的缓存正文。
const temporaryModule = new URL(`./.tmp-offline-doc-${crypto.randomUUID()}.mjs`, import.meta.url);
const source = await readFile(new URL("../app/docs/document-sync.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
await writeFile(temporaryModule, compiled);

const encode = update => Buffer.from(update).toString("base64");
const decode = update => new Uint8Array(Buffer.from(update, "base64"));
let passed = 0;

class MemoryStorage {
  entries = new Map();
  get length() { return this.entries.size; }
  key(index) { return [...this.entries.keys()][index] ?? null; }
  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) { this.entries.set(String(key), String(value)); }
  removeItem(key) { this.entries.delete(key); }
}

class MemorySnapshots {
  records = new Map();
  available() { return true; }
  async load(id) { const record = this.records.get(id); return record ? { ...record } : null; }
  async save(id, snapshot) { this.records.set(id, { userId: snapshot.userId, role: snapshot.role, state: snapshot.state }); }
  async clear(id) { this.records.delete(id); }
}

class Clock {
  now = 0; nextId = 0; jobs = new Map();
  setTimeout = (callback, delay = 0) => { const id = ++this.nextId; this.jobs.set(id, { at: this.now + delay, callback }); return id; };
  clearTimeout = id => this.jobs.delete(id);
  async advance(milliseconds) {
    const end = this.now + milliseconds;
    while (true) {
      const next = [...this.jobs].filter(([, job]) => job.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, job] = next; this.jobs.delete(id); this.now = job.at;
      await job.callback(); await nextTurn();
    }
    this.now = end; await nextTurn();
  }
}

class Server {
  id = crypto.randomUUID(); userId = "test-editor"; role = "editor";
  readOnline = true; writeOnline = true; updates = []; doc = new Y.Doc();
  constructor() { this.doc.getText("body").insert(0, "开始"); this.append(encode(Y.encodeStateAsUpdate(this.doc))); }
  append(update, updateId = crypto.randomUUID()) {
    const previous = this.updates.find(row => row.updateId === updateId);
    if (previous) return previous;
    const row = { seq: this.updates.length + 1, updateId, update };
    this.updates.push(row); Y.applyUpdate(this.doc, decode(update));
    return row;
  }
  fetch = async (path, options = {}) => {
    const url = new URL(path, "http://127.0.0.1");
    const method = options.method || "GET";
    if (!this.readOnline) throw new TypeError("Network unavailable");
    if (method === "GET" && url.pathname === `/api/documents/${this.id}`) {
      const after = Number(url.searchParams.get("after"));
      const remaining = this.updates.filter(row => row.seq > after);
      const updates = remaining.slice(0, Number(url.searchParams.get("limit")) || 100);
      return Response.json({
        document: { id: this.id, name: "离线测试", version: 1, updatedAt: "2026-10-28T00:00:00.000Z" },
        user: { id: this.userId }, workspace: { name: "测试空间" }, role: this.role,
        updates, cursor: updates.at(-1)?.seq ?? after, hasMore: remaining.length > updates.length, presence: [],
      });
    }
    if (method === "POST" && url.pathname === `/api/documents/${this.id}/presence`) return Response.json({ ok: true });
    if (method === "POST" && url.pathname === `/api/documents/${this.id}/updates`) {
      if (!this.writeOnline) throw new TypeError("Network unavailable");
      const item = JSON.parse(options.body);
      const duplicate = this.updates.some(row => row.updateId === item.updateId);
      const row = this.append(item.update, item.updateId);
      return Response.json({ ok: true, seq: row.seq, duplicate });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  };
}

async function until(predicate, label) {
  for (let attempt = 0; attempt < 60; attempt++) { if (predicate()) return; await nextTurn(); }
  assert.ok(predicate(), label);
}

const globals = ["fetch", "window", "localStorage", "setTimeout", "clearTimeout"];
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const server = new Server(), storage = new MemoryStorage(), clock = new Clock(), snapshots = new MemorySnapshots(), engines = [];
const replace = (key, value) => Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
replace("fetch", server.fetch); replace("window", new EventTarget()); replace("localStorage", storage);
replace("setTimeout", clock.setTimeout); replace("clearTimeout", clock.clearTimeout);
try {
  const { DocumentSync } = await import(temporaryModule.href);
  const create = () => { const engine = new DocumentSync(server.id, () => {}, snapshots); engines.push(engine); return engine; };

  // 1. 在线编辑并同步后，快照落盘
  const first = create();
  await first.start();
  assert.ok(first.state.ready && first.state.connected);
  first.doc.getText("body").insert(2, "离线缓存内容");
  await clock.advance(250);
  await until(() => first.state.pending === 0, "首次编辑应同步完成");
  await clock.advance(700);
  assert.equal(server.doc.getText("body").toString(), "开始离线缓存内容");
  const saved = snapshots.records.get(server.id);
  assert.ok(saved && saved.userId === "test-editor", "在线同步后应写入按账号绑定的离线快照");
  first.stop();
  console.log(`PASS ${++passed}: 在线同步后把完整 Yjs 状态写入离线快照（含账号标识）`);

  // 2. 完全断网重开：从快照恢复正文并可继续编辑
  server.readOnline = false; server.writeOnline = false;
  const offline = create();
  await offline.start();
  assert.equal(offline.state.ready, true, "断网时应从快照恢复为可读状态");
  assert.equal(offline.state.connected, false);
  assert.equal(offline.doc.getText("body").toString(), "开始离线缓存内容", "断网重开应显示快照正文");
  offline.doc.getText("body").insert(offline.doc.getText("body").length, "；断网新改");
  assert.equal(offline.state.pending, 1);
  await clock.advance(250);
  assert.equal(offline.state.pending, 1, "离线期间的修改应保留待同步");
  await clock.advance(700);
  offline.stop();
  console.log(`PASS ${++passed}: 断网重开从快照恢复正文，离线编辑进入待同步队列并刷新快照`);

  // 3. 恢复联网：合并服务端增量并重放离线草稿
  server.readOnline = true; server.writeOnline = true;
  const online = create();
  await online.start();
  await until(() => online.state.pending === 0, "恢复联网后离线草稿应自动重放");
  assert.equal(online.state.connected, true);
  assert.equal(online.doc.getText("body").toString(), "开始离线缓存内容；断网新改");
  assert.equal(server.doc.getText("body").toString(), "开始离线缓存内容；断网新改");
  assert.equal([...storage.entries.keys()].filter(key => key.startsWith("yunhe-draft:")).length, 0, "草稿重放后本地待同步队列应清空");
  online.stop();
  console.log(`PASS ${++passed}: 恢复联网后自动拉取云端增量并重放离线草稿，前后端正文一致`);

  // 4. 快照按账号绑定：账号标识不一致时不恢复缓存正文
  server.readOnline = false; server.writeOnline = false;
  const bindingKey = `yunhe-snapshot-user:${server.id}`;
  storage.setItem(bindingKey, "another-account");
  const blocked = create();
  await blocked.start();
  assert.equal(blocked.state.ready, false);
  assert.equal(blocked.doc.getText("body").length, 0, "换账号后不得显示上一账号的缓存正文");
  blocked.stop();
  console.log(`PASS ${++passed}: 离线快照按账号绑定，账号标识不一致时拒绝恢复`);
} finally {
  for (const engine of engines) { try { engine.stop(); engine.doc.destroy(); } catch { /* already stopped */ } }
  server.doc.destroy();
  for (const key of globals) {
    const descriptor = previous.get(key);
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
  }
  await unlink(temporaryModule).catch(() => undefined);
}
console.log("\n" + passed + " 个文档离线快照场景通过。");
