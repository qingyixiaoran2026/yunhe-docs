import "./_ts-loader.mjs";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";

const { requirePage, outOfBoundsMergeKeys } = await import("../app/server/sheet-pages.ts");
const { conditionalMatches } = await import("../app/sheets/sheet-rules.ts");
const { computePivotRows } = await import("../app/sheets/sheet-pivot.ts");
const { createDocumentHtml } = await import("../app/docs/document-export.ts");

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  const prepare = (sql) => {
    const makeBound = (args = []) => ({
      sql,
      args,
      bind(...nextArgs) {
        return makeBound(nextArgs);
      },
      async first() {
        return sqlite.prepare(sql).get(...args) ?? null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...args) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...args);
        return { meta: { changes: Number(info.changes ?? 0) } };
      },
    });
    return makeBound();
  };
  return { sqlite, prepare };
}

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

await check("多工作表写操作遇到已删除的 pageId 时返回 404，防止静默覆写 Sheet1", () => {
  const pages = [
    { id: "sh1", name: "Sheet1", cols: 12, rows: 30 },
    { id: "page_2", name: "Sheet2", cols: 12, rows: 30 },
  ];
  assert.equal(requirePage(pages, null).id, "sh1");
  assert.equal(requirePage(pages, "page_2").id, "page_2");
  assert.throws(
    () => requirePage(pages, "deleted_page_id"),
    (err) => err?.status === 404 && /工作表/.test(err.message),
  );
});

await check("缩减表格行列时自动识别越界的合并单元格键名", () => {
  const merges = [
    { start_cell: "A1", end_cell: "B2" },
    { start_cell: "D1", end_cell: "F3" },
    { start_cell: "p2!A1", end_cell: "p2!E2" },
  ];
  assert.deepEqual(outOfBoundsMergeKeys(merges, "sh1", "sh1", 4, 10), ["D1"]);
  assert.deepEqual(outOfBoundsMergeKeys(merges, "sh1", "p2", 3, 10), ["p2!A1"]);
});

await check("条件格式不会把空白单元格或文本表头误判为数字 0，且支持货币符号解析", () => {
  const lt60 = { id: "r1", range: "A1:B10", operator: "lt", value1: "60", style: { background: "#ffcccc" } };
  assert.equal(conditionalMatches("", lt60), false, "空白单元格不应命中 <60");
  assert.equal(conditionalMatches("考试分数", lt60), false, "表头文字不应命中 <60");
  assert.equal(conditionalMatches("45", lt60), true);
  assert.equal(conditionalMatches("¥45.50", lt60), true);
  assert.equal(conditionalMatches("¥88.00", lt60), false);
});

await check("数据透视表 COUNT 保留非数字文本列分组，且 SUM/AVERAGE 正确解析货币格式", () => {
  const rows = [
    ["研发部", "张三", "¥1,200.00"],
    ["研发部", "李四", "¥1,800.00"],
    ["设计部", "王五", "¥2,000.00"],
  ];
  const countByDeptOnTextCol = computePivotRows(rows, 0, 1, "count");
  assert.deepEqual(countByDeptOnTextCol, [
    { label: "研发部", value: 2 },
    { label: "设计部", value: 1 },
  ]);

  const sumCurrency = computePivotRows(rows, 0, 2, "sum");
  assert.deepEqual(sumCurrency, [
    { label: "研发部", value: 3000 },
    { label: "设计部", value: 2000 },
  ]);
});

await check("全文搜索可检索尚未生成历史版本的新建/导入 Yjs 文档，并将多工作表单元格映射为工作表名称与跳转链接", async () => {
  const { searchWorkspaceContent } = await import("../app/server/search.ts");
  const d1 = createSqliteD1();
  d1.sqlite.exec(`
    CREATE TABLE files (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL,
      kind TEXT NOT NULL, mime TEXT NOT NULL, trashed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
      extracted_text TEXT
    );
    CREATE TABLE document_versions (
      id TEXT PRIMARY KEY, file_id TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE document_updates (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL, payload TEXT NOT NULL
    );
    CREATE TABLE sheet_pages (
      id TEXT PRIMARY KEY, file_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE sheet_cells (
      file_id TEXT NOT NULL, cell TEXT NOT NULL, value TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();
  d1.sqlite
    .prepare("INSERT INTO files (id, workspace_id, name, kind, mime, trashed, updated_at) VALUES ('doc_new','ws1','新导入方案','file','application/vnd.yunhe.document',0,?)")
    .run(now);
  const ydoc = new Y.Doc();
  const p = new Y.XmlElement("paragraph");
  const t = new Y.XmlText();
  t.insert(0, "包含核心关键词：量子协同引擎架构说明");
  p.insert(0, [t]);
  ydoc.getXmlFragment("default").insert(0, [p]);
  const payload = Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString("base64");
  ydoc.destroy();
  d1.sqlite.prepare("INSERT INTO document_updates (file_id, payload) VALUES ('doc_new', ?)").run(payload);

  d1.sqlite
    .prepare("INSERT INTO files (id, workspace_id, name, kind, mime, trashed, updated_at) VALUES ('sheet_1','ws1','年度排期表','file','application/vnd.yunhe.sheet',0,?)")
    .run(now);
  d1.sqlite.prepare("INSERT INTO sheet_pages VALUES ('sheet_1','sheet_1','Sheet1',0)").run();
  d1.sqlite.prepare("INSERT INTO sheet_pages VALUES ('uuid_p2','sheet_1','二季度预算',1)").run();
  d1.sqlite.prepare("INSERT INTO sheet_cells VALUES ('sheet_1','uuid_p2!C5','量子协同专项经费')").run();

  const results = await searchWorkspaceContent(d1, "ws1", "量子协同");
  assert.equal(results.length, 2);
  const docHit = results.find((r) => r.id === "doc_new");
  assert.ok(docHit, "未保存版本快照的 Yjs 文档也应被全文搜索命中");
  assert.match(docHit.snippet, /量子协同引擎/);

  const sheetHit = results.find((r) => r.id === "sheet_1");
  assert.ok(sheetHit);
  assert.doesNotMatch(sheetHit.snippet, /uuid_p2!/, "不应暴露内部工作表 UUID");
  assert.equal(sheetHit.location, "二季度预算 · C5");
  assert.equal(sheetHit.href, "/sheets/sheet_1?page=uuid_p2");
});

await check("通知跳转链接按文件 MIME 区分在线文档、在线表格与普通文件，且导出 HTML 保留行距与表格边框样式", async () => {
  const { notificationTargetHref } = await import("../app/notification-link.ts");
  assert.equal(notificationTargetHref({ fileId: "d1", fileMime: "application/vnd.yunhe.document" }), "/docs/d1?comments=1");
  assert.equal(notificationTargetHref({ fileId: "s1", fileMime: "application/vnd.yunhe.sheet" }), "/sheets/s1");
  assert.equal(notificationTargetHref({ fileId: "f1", fileMime: "application/pdf" }), "/?file=f1");

  const html = createDocumentHtml("导出测试", {
    type: "doc",
    content: [
      { type: "paragraph", attrs: { lineHeight: "1.8", textAlign: "center" }, content: [{ type: "text", text: "居中宽行距" }] },
      { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "格" }] }] }] }] },
    ],
  });
  assert.match(html, /line-height:1\.8/);
  assert.match(html, /text-align:center/);
  assert.match(html, /th,td\{[^}]*border:/);
});

console.log("\n在线表格、全文搜索与通知导出修复测试全部通过：" + passed + " 组");
