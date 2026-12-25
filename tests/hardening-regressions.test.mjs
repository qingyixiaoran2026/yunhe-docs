import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { renderDocumentXmlNode } from "../app/server/document-html.ts";
import { isAllowedPdfSubresourceUrl } from "../app/server/pdf.ts";
import { toPublicPdfJob } from "../app/server/pdf-jobs.ts";
import { chunkArray } from "../app/server/sql-chunks.ts";
import { enforceRateLimit, clearRateLimit } from "../app/server/rate-limit.ts";
import { displayValue } from "../app/sheets/formula.ts";
import { searchWorkspaceContent } from "../app/server/search.ts";
import { parseCsvMatrix } from "../app/sheets/sheet-io.ts";

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  let updatesQueries = 0;
  const prepare = (sql) => {
    const makeBound = (args = []) => ({
      sql,
      args,
      bind(...nextArgs) {
        return makeBound(nextArgs);
      },
      async first() {
        if (sql.includes("document_updates")) updatesQueries += 1;
        return sqlite.prepare(sql).get(...args) ?? null;
      },
      async all() {
        if (sql.includes("document_updates")) updatesQueries += 1;
        return { results: sqlite.prepare(sql).all(...args) };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...args);
        return { meta: { changes: Number(info.changes ?? 0) } };
      },
    });
    return makeBound();
  };
  return { sqlite, prepare, getUpdatesQueries: () => updatesQueries };
}

await check("document-html 拦截 textAlign CSS 注入、正确解析 { href } 链接对象并阻断深度递归", () => {
  const ydoc = new Y.Doc();
  const frag = ydoc.getXmlFragment("default");

  const p = new Y.XmlElement("paragraph");
  p.setAttribute("textAlign", "left;background:url(https://evil.example)");
  const safeText = new Y.XmlText();
  safeText.insert(0, "点此访问", { link: { href: "https://docs.yunhe.workers.dev" } });
  const evilText = new Y.XmlText();
  evilText.insert(0, "恶意脚本", { link: { href: "javascript:alert(1)" } });
  p.insert(0, [safeText, evilText]);

  const p2 = new Y.XmlElement("paragraph");
  p2.setAttribute("textAlign", "center");
  const t2 = new Y.XmlText();
  t2.insert(0, "正常居中");
  p2.insert(0, [t2]);

  frag.insert(0, [p, p2]);
  const html = frag.toArray().map((child) => renderDocumentXmlNode(child)).join("");
  assert.doesNotMatch(html, /evil\.example/i, "CSS 注入载荷必须被丢弃");
  assert.match(html, /href="https:\/\/docs\.yunhe\.workers\.dev\/?"/, "对象形式 { href } 链接必须正常渲染");
  assert.doesNotMatch(html, /javascript:/i, "javascript: 伪协议链接必须被过滤");
  assert.match(html, /text-align:center/, "合法对齐值应被保留");

  // 深度超过 64 层的嵌套节点应安全截断而不是栈溢出
  let root = new Y.XmlElement("blockquote");
  let cursor = root;
  for (let i = 0; i < 80; i += 1) {
    const child = new Y.XmlElement("blockquote");
    cursor.insert(0, [child]);
    cursor = child;
  }
  const deepDoc = new Y.Doc();
  deepDoc.getXmlFragment("default").insert(0, [root]);
  const deepHtml = renderDocumentXmlNode(deepDoc.getXmlFragment("default").get(0), undefined, 0);
  assert.equal(typeof deepHtml, "string");
  ydoc.destroy();
  deepDoc.destroy();
});

await check("PDF 子资源白名单仅放行 data:/about:，彻底拦截外网与内网元数据 SSRF URL", () => {
  assert.equal(isAllowedPdfSubresourceUrl("data:image/png;base64,AAAA"), true);
  assert.equal(isAllowedPdfSubresourceUrl("about:blank"), true);
  assert.equal(isAllowedPdfSubresourceUrl("http://169.254.169.254/latest/meta-data/"), false);
  assert.equal(isAllowedPdfSubresourceUrl("https://attacker.example/pixel.png"), false);
  assert.equal(isAllowedPdfSubresourceUrl("file:///etc/passwd"), false);
});

await check("公式引擎支持整表求值缓存（菱形 DAG 快速完成）、循环 MAX/MIN、预算上限与除零/循环保护", () => {
  const cells = { A1: "1" };
  for (let row = 2; row <= 22; row += 1) {
    cells["A" + row] = `=SUM(A${row - 1},A${row - 1})`;
  }
  const lookup = (ref) => cells[ref];
  const cache = new Map();
  const started = Date.now();
  const val = displayValue("A22", cells.A22, lookup, cache);
  const elapsed = Date.now() - started;
  assert.equal(val, String(2 ** 21));
  assert.ok(elapsed < 100, `菱形公式求值应命中缓存并在 100ms 内完成，实际 ${elapsed}ms`);

  const big = {};
  for (let i = 1; i <= 200; i += 1) big["A" + i] = String(i);
  assert.equal(displayValue("B1", "=MAX(A1:A200)", (c) => big[c], new Map()), "200");
  assert.equal(displayValue("B2", "=MIN(A1:A200)", (c) => big[c], new Map()), "1");
  assert.equal(displayValue("B3", "=AVERAGE(Z1)", () => "", new Map()), "#DIV/0!");
  // 超出 5,000 单元格预算的超大区域安全回退原公式，防止 DoS
  assert.equal(displayValue("B4", "=SUM(A1:Z200)", () => "1", new Map()), "=SUM(A1:Z200)");

  const cyclic = { A1: "=SUM(B1)", B1: "=SUM(A1)" };
  assert.equal(displayValue("A1", cyclic.A1, (c) => cyclic[c], new Map()), "0");
});

await check("sql-chunks 与 toPublicPdfJob 正确分片且隐藏内部对象存储键 r2_key", () => {
  const items = Array.from({ length: 125 }, (_, i) => i);
  const chunks = chunkArray(items, 50);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [50, 50, 25],
  );

  const pubQueued = toPublicPdfJob({
    id: "job_1",
    user_id: "u1",
    workspace_id: "ws1",
    file_id: "f1",
    kind: "document",
    page_id: null,
    status: "queued",
    attempts: 0,
    error: null,
    r2_key: "pdf-jobs/ws1/job_1.pdf",
    not_before: "2026-01-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    expires_at: "2026-01-02T00:00:00Z",
  });
  assert.ok(!("r2_key" in pubQueued), "公开响应不得泄露内部 r2_key");
  assert.equal(pubQueued.downloadUrl, null);

  const pubDone = toPublicPdfJob({
    id: "job_1",
    user_id: "u1",
    workspace_id: "ws1",
    file_id: "f1",
    kind: "document",
    page_id: null,
    status: "done",
    attempts: 1,
    error: null,
    r2_key: "pdf-jobs/ws1/job_1.pdf",
    not_before: "2026-01-01T00:00:00Z",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    expires_at: "2026-01-02T00:00:00Z",
  });
  assert.equal(pubDone.downloadUrl, "/api/pdf/jobs/job_1/download");
});

await check("D1 限流模块在窗口内超限时抛出 429，且 clearRateLimit 可重置计数", async () => {
  const d1 = createSqliteD1();
  d1.sqlite.exec("CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);");
  await enforceRateLimit(d1, "login:test@example.com", { limit: 2, windowMs: 60_000 });
  await enforceRateLimit(d1, "login:test@example.com", { limit: 2, windowMs: 60_000 });
  await assert.rejects(
    () => enforceRateLimit(d1, "login:test@example.com", { limit: 2, windowMs: 60_000 }),
    (err) => err?.status === 429,
  );
  await clearRateLimit(d1, "login:test@example.com");
  await enforceRateLimit(d1, "login:test@example.com", { limit: 2, windowMs: 60_000 });
  d1.sqlite.close();
});

await check("全文搜索在版本快照新鲜时不触发多余的 document_updates Yjs 回放查询", async () => {
  const d1 = createSqliteD1();
  d1.sqlite.exec(`
    CREATE TABLE files (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, trashed INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, extracted_text TEXT);
    CREATE TABLE document_versions (id TEXT PRIMARY KEY, file_id TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE document_updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE sheet_pages (id TEXT PRIMARY KEY, file_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE sheet_cells (file_id TEXT NOT NULL, cell TEXT NOT NULL, value TEXT NOT NULL);
  `);
  d1.sqlite.prepare("INSERT INTO files (id, workspace_id, name, kind, mime, trashed, updated_at) VALUES ('d_fresh','ws1','新鲜快照文档','file','application/vnd.yunhe.document',0,'2026-05-01T10:00:00.000Z')").run();
  d1.sqlite.prepare("INSERT INTO document_versions VALUES ('v1','d_fresh',?,'2026-05-01T10:00:05.000Z')").run(
    JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "普通内容" }] }] }),
  );
  const results = await searchWorkspaceContent(d1, "ws1", "根本不存在的词");
  assert.equal(results.length, 0);
  assert.equal(d1.getUpdatesQueries(), 0, "最新快照未命中时不应回放 document_updates");
  d1.sqlite.close();
});

await check("纯 JS CSV 解析支持 UTF-8 BOM、引号内逗号、转义双引号与 CRLF 换行", () => {
  const matrix = parseCsvMatrix('\ufeff姓名,备注,金额\r\n"张三","含,逗号和""引号""",1200\r\n李四,普通,800');
  assert.deepEqual(matrix, [
    ["姓名", "备注", "金额"],
    ["张三", '含,逗号和"引号"', "1200"],
    ["李四", "普通", "800"],
  ]);
});

console.log("\n安全加固与稳定性回归单元测试全部通过：" + passed + " 组");
