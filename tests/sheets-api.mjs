import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// 在线表格 API：针对本地开发/生产服务运行。
// 用法：node tests/sheets-api.mjs http://127.0.0.1:5173
// 可选：设置 SHEETS_TEST_DB 指向本地 D1 文件，额外直连校验删除后的 sheets 行清理。
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:5173").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "sheet_qa_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(path, { method = "GET", cookie, data } = {}, attempt = 1) {
  const headers = { origin: base };
  if (cookie) headers.cookie = cookie;
  let body;
  if (data !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(data); }
  let response;
  try {
    response = await fetch(base + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(10000) });
  } catch (error) {
    const retryable = error && (error.name === "TimeoutError" || error.name === "AbortError" || error.code === "ECONNRESET" || /fetch failed/i.test(error.message || ""));
    if (retryable && attempt < 4) {
      await sleep(350 * attempt);
      return call(path, { method, cookie, data }, attempt + 1);
    }
    throw error;
  }
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch {}
  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const result = { status: response.status, body: parsed, cookie: setCookies.map((value) => value.split(";")[0]).find((value) => value.startsWith("yunhe_session=")) || "" };
  // 本地 D1 偶发 SQLITE_CANTOPEN 返回 500，或 wrangler dev 热重载偶发返回 503 worker restarted；可安全重试，
  // 创建类请求由调用方处理 409 后回查文件列表。
  if (
    attempt < 4 &&
    ((result.status === 500 && String((parsed && parsed.error) || "").includes("服务暂时不可用")) ||
      (result.status === 503 && /worker restarted/i.test(text)))
  ) {
    await sleep(350 * attempt);
    return call(path, { method, cookie, data }, attempt + 1);
  }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(result.body && (result.body.error || result.body)).slice(0, 200));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  let result = await call("/api/auth/register", { method: "POST", data: { name: "表格验收-" + tag, email, password: "sheet-pass-123" } });
  if (result.status === 409) {
    result = await call("/api/auth/login", { method: "POST", data: { email, password: "sheet-pass-123" } });
    expect(result, 200, "登录 " + tag);
    return { email, cookie: result.cookie };
  }
  expect(result, 201, "注册 " + tag);
  return { email, cookie: result.cookie };
}
async function createSheet(cookie, name = "预算表 " + run) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await call("/api/sheets", { method: "POST", cookie, data: { name } });
    if (result.status === 201) return result.body;
    if (result.status === 409) {
      const state = await call("/api/state", { cookie });
      const existing = state.body.files.find((file) => !file.trashed && file.name === name && file.mime === "application/vnd.yunhe.sheet");
      if (existing) return { id: existing.id, name: existing.name, mime: existing.mime, cols: 12, rows: 30 };
    }
    await sleep(400 * attempt);
  }
  throw new Error("创建表格失败: " + name);
}
async function createDocument(cookie, name) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await call("/api/documents", { method: "POST", cookie, data: { name, template: "blank" } });
    if (result.status === 201) return result.body.id;
    if (result.status === 409) {
      const state = await call("/api/state", { cookie });
      const existing = state.body.files.find((file) => !file.trashed && file.name === name && file.mime === "application/vnd.yunhe.document");
      if (existing) return existing.id;
    }
    await sleep(400 * attempt);
  }
  throw new Error("创建文档失败: " + name);
}
const putCell = (cookie, id, cell, value) => call("/api/sheets/" + id + "/cells/" + cell, { method: "PUT", cookie, data: { value } });
const readSheet = (cookie, id) => call("/api/sheets/" + id, { cookie });
async function removeFile(cookie, id) {
  const trashed = await call("/api/files/" + id, { method: "PATCH", cookie, data: { trashed: true } });
  if (trashed.status !== 200 && trashed.status !== 404) throw new Error("移入回收站失败: " + trashed.status);
  const result = await call("/api/files/" + id, { method: "DELETE", cookie });
  if (result.status !== 200 && result.status !== 404) throw new Error("永久删除文件失败: " + result.status);
}

const owner = await register("owner");
const created = await createSheet(owner.cookie);
const id = created.id;
assert.equal(created.mime, "application/vnd.yunhe.sheet");
assert.equal(created.cols, 12);
assert.equal(created.rows, 30);
const list = await call("/api/state", { cookie: owner.cookie });
const fileRow = list.body.files.find((file) => file.id === id);
assert.ok(fileRow, "表格应出现在文件列表中");
assert.equal(fileRow.mime, "application/vnd.yunhe.sheet");
assert.equal(fileRow.kind, "file");
assert.equal(fileRow.size, 0);
assert.ok(list.body.activities.some((item) => item.action === "新建了在线表格" && item.target === created.name), "应记录新建表格动态");
pass("创建在线表格：返回默认 12×30，并出现在文件列表与协作动态中");

let snapshot = await readSheet(owner.cookie, id);
expect(snapshot, 200, "读取表格");
assert.equal(snapshot.body.sheet.id, id);
assert.equal(snapshot.body.sheet.name, created.name);
assert.equal(snapshot.body.sheet.cols, 12);
assert.equal(snapshot.body.sheet.rows, 30);
assert.equal(snapshot.body.sheet.role, "owner");
assert.match(snapshot.body.sheet.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.deepEqual(snapshot.body.cells, []);
pass("所有者读取表格元数据，初始单元格为空");

const beforeWrite = snapshot.body.sheet.updatedAt;
await sleep(15);
let written = await putCell(owner.cookie, id, "A1", "10");
expect(written, 200, "写入 A1");
assert.deepEqual({ cell: written.body.cell, value: written.body.value }, { cell: "A1", value: "10" });
assert.match(written.body.updatedAt, /^\d{4}-\d{2}-\d{2}T/);
expect(await putCell(owner.cookie, id, "A2", "20"), 200, "写入 A2");
expect(await putCell(owner.cookie, id, "A3", "30"), 200, "写入 A3");
const updated = await putCell(owner.cookie, id, "A1", "15");
assert.equal(updated.body.value, "15");
snapshot = await readSheet(owner.cookie, id);
assert.equal(snapshot.body.cells.length, 3);
assert.equal(snapshot.body.cells.find((cell) => cell.cell === "A1").value, "15");
assert.notEqual(snapshot.body.sheet.updatedAt, beforeWrite, "写入后 sheets.updated_at 应更新");
pass("单元格写入与覆盖更新，表格元数据时间戳同步前进");

expect(await putCell(owner.cookie, id, "B1", "=SUM(A1:A3)"), 200, "公式 SUM");
expect(await putCell(owner.cookie, id, "B2", "=AVERAGE(A1:A3)"), 200, "公式 AVERAGE");
expect(await putCell(owner.cookie, id, "B3", "=MAX(A1:A3)"), 200, "公式 MAX");
expect(await putCell(owner.cookie, id, "B4", "=MIN(A1:A3)"), 200, "公式 MIN");
expect(await putCell(owner.cookie, id, "B5", "=COUNT(A1:A3)"), 200, "公式 COUNT");
expect(await putCell(owner.cookie, id, "C1", "=SUM(A1:A3"), 200, "非法公式也按文本保存");
snapshot = await readSheet(owner.cookie, id);
for (const [cell, value] of [["B1", "=SUM(A1:A3)"], ["B2", "=AVERAGE(A1:A3)"], ["B3", "=MAX(A1:A3)"], ["B4", "=MIN(A1:A3)"], ["B5", "=COUNT(A1:A3)"], ["C1", "=SUM(A1:A3"]]) {
  assert.equal(snapshot.body.cells.find((item) => item.cell === cell)?.value, value, cell + " 应原样保存公式");
}
pass("公式按原始文本存储，由展示层计算（含非法公式原样保留）");

for (const cell of ["1A", "A0", "A201", "AAA1", "A 1", "A-1"]) {
  expect(await putCell(owner.cookie, id, cell, "x"), 400, "非法单元格编号 " + cell);
}
expect(await putCell(owner.cookie, id, "A4", 123), 400, "非文本内容");
expect(await putCell(owner.cookie, id, "A4", "a".repeat(4001)), 400, "超过 4000 字符");
expect(await putCell(owner.cookie, id, "A4", "a".repeat(4000)), 200, "4000 字符上限");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: {} }), 400, "空 PATCH");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { color: "green" } }), 400, "未知字段");
for (const [label, data] of [["cols=3", { cols: 3 }], ["cols=53", { cols: 53 }], ["cols=6.5", { cols: 6.5 }], ["rows=4", { rows: 4 }], ["rows=1001", { rows: 1001 }]]) {
  expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data }), 400, "尺寸校验 " + label);
}
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { name: "/" } }), 400, "非法名称");
pass("单元格编号、内容长度与列行数边界校验生效");

const resized = await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { cols: 8, rows: 12 } });
expect(resized, 200, "调整尺寸");
assert.equal(resized.body.sheet.cols, 8);
assert.equal(resized.body.sheet.rows, 12);
snapshot = await readSheet(owner.cookie, id);
assert.equal(snapshot.body.sheet.cols, 8);
assert.equal(snapshot.body.sheet.rows, 12);
expect(await putCell(owner.cookie, id, "M1", "越界列"), 400, "超出 8 列");
expect(await putCell(owner.cookie, id, "A13", "越界行"), 400, "超出 12 行");
const grown = await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { cols: 13, rows: 13 } });
expect(grown, 200, "扩展尺寸");
expect(await putCell(owner.cookie, id, "M1", "第十三列"), 200, "扩展后写入 M1");
expect(await putCell(owner.cookie, id, "A13", "第十三行"), 200, "扩展后写入 A13");
pass("加列加行后行列数生效，越界单元格被拒绝");

const viewer = await register("viewer");
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(invite, 201, "生成邀请");
const joined = await call("/api/join", { method: "POST", cookie: viewer.cookie, data: { token: invite.body.token } });
expect(joined, 200, "查看者加入空间");
const viewerSnapshot = await readSheet(viewer.cookie, id);
expect(viewerSnapshot, 200, "查看者读取表格");
assert.equal(viewerSnapshot.body.sheet.role, "viewer");
assert.ok(viewerSnapshot.body.cells.length > 0, "查看者可以读取全部单元格");
expect(await putCell(viewer.cookie, id, "D1", "只读"), 403, "查看者写单元格");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: viewer.cookie, data: { name: "只读改名" } }), 403, "查看者改名");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: viewer.cookie, data: { cols: 6 } }), 403, "查看者调整尺寸");
expect(await call("/api/sheets", { method: "POST", cookie: viewer.cookie, data: { name: "只读新建" } }), 403, "查看者新建表格");
pass("只读成员可以读取元数据与单元格，但不能写入、改名或调整尺寸");

const outsider = await register("outsider");
expect(await readSheet(outsider.cookie, id), 404, "外部空间读取");
expect(await putCell(outsider.cookie, id, "A1", "越权"), 404, "外部空间写入");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: outsider.cookie, data: { name: "越权" } }), 404, "外部空间改名");
expect(await readSheet("", id), 401, "未登录读取");
expect(await putCell("", id, "A1", "未登录"), 401, "未登录写入");
pass("未登录与外部空间无法访问表格");

const documentId = await createDocument(owner.cookie, "普通文档 " + run);
expect(await readSheet(owner.cookie, documentId), 404, "文档不是表格");
expect(await putCell(owner.cookie, documentId, "A1", "x"), 404, "文档不能写单元格");
expect(await call("/api/sheets/" + documentId, { method: "PATCH", cookie: owner.cookie, data: { rows: 10 } }), 404, "文档不能改表格尺寸");
expect(await readSheet(owner.cookie, randomUUID()), 404, "不存在的表格");
pass("普通文档与不存在的 id 均返回 404，不能按表格访问");

const renamed = "季度预算（已改名） " + run;
const rename = await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { name: "  " + renamed + "  " } });
expect(rename, 200, "表格改名");
assert.equal(rename.body.sheet.name, renamed);
snapshot = await readSheet(owner.cookie, id);
assert.equal(snapshot.body.sheet.name, renamed);
const second = await createSheet(owner.cookie, "同名表格基准 " + run);
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { name: second.name } }), 409, "同名冲突");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { name: "a/b" } }), 400, "非法字符");
const renamedList = await call("/api/state", { cookie: owner.cookie });
assert.equal(renamedList.body.files.find((file) => file.id === id).name, renamed);
assert.ok(renamedList.body.activities.some((item) => item.action === "重命名了表格" && item.target.includes(renamed)), "应记录改名动态");
pass("表格改名会去除首尾空格并检查同名冲突");

const cellsBeforeDelete = snapshot.body.cells.length;
await removeFile(owner.cookie, id);
expect(await readSheet(owner.cookie, id), 404, "删除后读取表格");
assert.ok(!(await call("/api/state", { cookie: owner.cookie })).body.files.some((file) => file.id === id), "删除后不再出现在文件列表");
const recreated = await createSheet(owner.cookie, renamed);
assert.notEqual(recreated.id, id);
if (process.env.SHEETS_TEST_DB) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(process.env.SHEETS_TEST_DB, { readOnly: true });
  const sheetRows = db.prepare("SELECT count(*) AS n FROM sheets WHERE file_id = ?").get(id).n;
  const cellRows = db.prepare("SELECT count(*) AS n FROM sheet_cells WHERE file_id = ?").get(id).n;
  db.close();
  assert.equal(sheetRows, 0, "删除后 sheets 行应级联清理");
  assert.equal(cellRows, 0, "删除后 sheet_cells 行应级联清理");
  console.log("  （已直连本地 D1 校验：" + cellsBeforeDelete + " 个单元格随文件级联清理）");
}
pass("删除表格后接口返回 404，名称释放且 sheets 数据清理");

await removeFile(owner.cookie, second.id);
await removeFile(owner.cookie, recreated.id);
await removeFile(owner.cookie, documentId);
console.log("\n在线表格 API 验收全部通过（" + checks + " 组）");