import "./_ts-loader.mjs";
import assert from "node:assert/strict";

const { loadSheetQueue, saveSheetQueue, enqueueSheetWrite, removeSheetWrite, queuedValuesForPage } = await import("../app/sheets/offline-queue.ts");
let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

class MemoryStorage {
  entries = new Map();
  failWrites = false;
  key(index) { return [...this.entries.keys()][index] ?? null; }
  getItem(key) { return this.entries.get(key) ?? null; }
  setItem(key, value) { if (this.failWrites) throw new Error("QuotaExceeded"); this.entries.set(String(key), String(value)); }
  removeItem(key) { this.entries.delete(key); }
  get length() { return this.entries.size; }
}

const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const storage = new MemoryStorage();
Object.defineProperty(globalThis, "localStorage", { value: storage, writable: true, configurable: true });
try {
  const sheetId = "sheet_test_" + Date.now();
  const pageId = "page-1";

  await check("入队/落盘/回读：同格合并保留最早 baseRev，不同格按顺序保留", () => {
    assert.deepEqual(loadSheetQueue(sheetId), [], "初始队列为空");
    let queue = [];
    queue = enqueueSheetWrite(queue, { pageId, cell: "A1", value: "10", baseRev: 3 });
    queue = enqueueSheetWrite(queue, { pageId, cell: "B1", value: "20", baseRev: 4 });
    queue = enqueueSheetWrite(queue, { pageId, cell: "A1", value: "11", baseRev: 9 });
    assert.equal(queue.length, 2, "同一单元格的第二次离线写入应合并");
    const a1 = queue.find((item) => item.cell === "A1");
    assert.equal(a1.value, "11");
    assert.equal(a1.baseRev, 3, "合并保留最早 baseRev，便于服务端发现并发冲突");
    assert.ok(saveSheetQueue(sheetId, queue));
    const loaded = loadSheetQueue(sheetId);
    assert.equal(loaded.length, 2);
    assert.deepEqual(loaded.map((item) => [item.cell, item.value, item.baseRev]), [["A1", "11", 3], ["B1", "20", 4]]);
  });

  await check("按工作表覆盖：queuedValuesForPage 只取当前页且后写覆盖先写", () => {
    let queue = [];
    queue = enqueueSheetWrite(queue, { pageId: "p1", cell: "A1", value: "1", baseRev: 0 });
    queue = enqueueSheetWrite(queue, { pageId: "p2", cell: "A1", value: "2", baseRev: 0 });
    queue = enqueueSheetWrite(queue, { pageId: "p1", cell: "A1", value: "3", baseRev: 1 });
    assert.deepEqual(queuedValuesForPage(queue, "p1"), { A1: { value: "3", baseRev: 0 } });
    assert.deepEqual(queuedValuesForPage(queue, "p2"), { A1: { value: "2", baseRev: 0 } });
    assert.deepEqual(queuedValuesForPage(queue, "p3"), {});
  });

  await check("坏数据与非法单元格被过滤，容量超限与配额异常安全降级", () => {
    storage.setItem("yunhe:sheet-offline:" + sheetId, JSON.stringify([
      { id: "ok", pageId, cell: "C3", value: "7", baseRev: 2, queuedAt: 1 },
      { id: "bad-cell", pageId, cell: "ZZ999", value: "x", baseRev: 0 },
      { id: "missing", cell: "A1" },
      null,
      "oops",
    ]));
    const loaded = loadSheetQueue(sheetId);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].cell, "C3");
    assert.equal(loadSheetQueue("not-json").length, 0);
    storage.setItem("yunhe:sheet-offline:not-json", "{broken");
    assert.deepEqual(loadSheetQueue("not-json"), []);
    storage.failWrites = true;
    assert.equal(saveSheetQueue(sheetId, loaded), false, "存储写满时返回 false 而不是抛出");
    storage.failWrites = false;
    assert.equal(saveSheetQueue(sheetId, []), true);
    assert.equal(storage.getItem("yunhe:sheet-offline:" + sheetId), null, "清空队列时删除存储键");
  });

  await check("removeSheetWrite 只移除已确认的条目", () => {
    let queue = [];
    queue = enqueueSheetWrite(queue, { pageId, cell: "A1", value: "1", baseRev: 0 });
    queue = enqueueSheetWrite(queue, { pageId, cell: "B2", value: "2", baseRev: 0 });
    const remaining = removeSheetWrite(queue, queue[0].id);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].cell, "B2");
  });
} finally {
  if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
  else delete globalThis.localStorage;
}
console.log("\n表格离线队列测试全部通过：" + passed + " 组");
