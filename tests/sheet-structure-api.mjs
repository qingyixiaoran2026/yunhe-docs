import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// 表格结构操作：插入/删除行列（单元格与公式引用自动平移）、行数/列数上限（52 列 × 1000 行）、权限。
// 用法：node tests/sheet-structure-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "sheet_struct_" + Date.now() + "_" + randomUUID().slice(0, 8);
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
    response = await fetch(base + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(15000) });
  } catch (error) {
    if (attempt < 4 && error && (error.name === "TimeoutError" || error.name === "AbortError" || error.code === "ECONNRESET")) { await sleep(350 * attempt); return call(path, { method, cookie, data }, attempt + 1); }
    throw error;
  }
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch {}
  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const result = { status: response.status, body: parsed, text, cookie: setCookies.map((value) => value.split(";")[0]).find((value) => value.startsWith("yunhe_session=")) || "" };
  if (attempt < 4 && (result.status === 503 && /worker restarted/i.test(text))) { await sleep(350 * attempt); return call(path, { method, cookie, data }, attempt + 1); }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(typeof result.body === "string" ? result.body : JSON.stringify(result.body)).slice(0, 220));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "结构验收-" + tag, email, password: "sheet-pass-123" } });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
}
const readSheet = (cookie, id) => call("/api/sheets/" + id, { cookie });
const valuesByCell = (snapshot) => Object.fromEntries(snapshot.body.cells.map((cell) => [cell.cell, cell.value]));
const structure = (cookie, id, pageId, action, index) => call("/api/sheets/" + id + "/structure", { method: "POST", cookie, data: { pageId, action, index } });

const owner = await register("owner");
const viewer = await register("viewer");
const outsider = await register("outsider");
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(invite, 201, "生成邀请");
expect(await call("/api/join", { method: "POST", cookie: viewer.cookie, data: { token: invite.body.token } }), 200, "查看者加入");
const created = await call("/api/sheets", { method: "POST", cookie: owner.cookie, data: { name: "结构测试" } });
expect(created, 201, "创建表格");
const id = created.body.id;

let snapshot = await readSheet(owner.cookie, id);
expect(snapshot, 200, "读取表格");
const pageId = snapshot.body.sheet.pageId;
expect(await call("/api/sheets/" + id + "/cells" + "?page=" + encodeURIComponent(pageId), {
  method: "PATCH",
  cookie: owner.cookie,
  data: {
    cells: [
      { cell: "A1", value: "1" },
      { cell: "A2", value: "2" },
      { cell: "B1", value: "=SUM(A1:A2)" },
      { cell: "C1", value: "=$A$1+A2" },
      { cell: "D1", value: '="A1 文本"&A1' },
      { cell: "E1", value: "=Sheet2!A1" },
    ],
  },
}), 200, "写入初始单元格");
expect(await call("/api/sheets/" + id + "/merges?page=" + encodeURIComponent(pageId), { method: "POST", cookie: owner.cookie, data: { start: "A5", end: "B6", merge: true } }), 200, "创建合并单元格");

// ---- 插入行 ----
let res = await structure(owner.cookie, id, pageId, "insertRow", 1);
expect(res, 200, "在第 1 行上方插入行");
assert.equal(res.body.rows, 31);
assert.equal(res.body.cols, 12);
snapshot = await readSheet(owner.cookie, id);
assert.equal(snapshot.body.sheet.rows, 31);
let values = valuesByCell(snapshot);
assert.equal(values.A2, "1");
assert.equal(values.A3, "2");
assert.equal(values.B2, "=SUM(A2:A3)", "区域引用随行插入整体下移");
assert.equal(values.C2, "=$A$2+A3", "绝对引用 $A$1 插入行后同样跟随移动到 $A$2");
assert.equal(values.D2, '="A1 文本"&A2', "字符串里的 A1 不被改写，引用 A1 被平移");
assert.equal(values.E2, "=Sheet2!A1", "跨工作表引用不随本表插行移动");
assert.deepEqual(snapshot.body.merges[0], { start: "A6", end: "B7" }, "合并区域随插行下移");
pass("插入行：下方单元格与公式引用整体下移，字符串与跨表引用不动，合并区域跟随");

// ---- 删除行 ----
res = await structure(owner.cookie, id, pageId, "deleteRow", 3);
expect(res, 200, "删除第 3 行");
assert.equal(res.body.rows, 30);
snapshot = await readSheet(owner.cookie, id);
values = valuesByCell(snapshot);
assert.equal(values.A3, undefined, "被删除行上的单元格消失");
assert.equal(values.A2, "1");
assert.equal(values.B2, "=SUM(A2:#REF!)", "区域终点落在被删除行时变为 #REF!");
assert.equal(values.C2, "=$A$2+#REF!", "被删除行的相对引用变为 #REF!");
assert.equal(values.D2, '="A1 文本"&A2');
assert.deepEqual(snapshot.body.merges[0], { start: "A5", end: "B6" }, "合并区域随删除行上移");
pass("删除行：该行单元格删除，下方上移，指向被删行的引用变为 #REF!，合并区域上移");

// ---- 删除行时若合并区域覆盖该行则整体移除 ----
res = await structure(owner.cookie, id, pageId, "deleteRow", 5);
expect(res, 200, "删除覆盖合并区域的行");
snapshot = await readSheet(owner.cookie, id);
assert.deepEqual(snapshot.body.merges, [], "覆盖被删行的合并区域被移除");
pass("删除行覆盖合并区域时移除该合并");

// ---- 插入列 / 删除列 ----
res = await structure(owner.cookie, id, pageId, "insertCol", 1);
expect(res, 200, "在第 1 列左侧插入列");
assert.equal(res.body.cols, 13);
snapshot = await readSheet(owner.cookie, id);
values = valuesByCell(snapshot);
assert.equal(values.B2, "1");
assert.equal(values.C2, "=SUM(B2:#REF!)", "公式中的同表引用随插列右移");
assert.equal(values.D2, "=$B$2+#REF!", "绝对引用同样跟随被移动的单元格右移");
assert.equal(values.E2, '="A1 文本"&B2', "字符串内的 A1 不变，外部引用右移");
assert.equal(values.F2, "=Sheet2!A1", "跨表引用不随插列移动");
pass("插入列：单元格右移，同表列引用随单元格右移（含绝对引用），跨表引用保持");

res = await structure(owner.cookie, id, pageId, "deleteCol", 1);
expect(res, 200, "删除第 1 列");
assert.equal(res.body.cols, 12);
snapshot = await readSheet(owner.cookie, id);
values = valuesByCell(snapshot);
assert.equal(values.A2, "1");
assert.equal(values.B2, "=SUM(A2:#REF!)");
assert.equal(values.C2, "=$A$2+#REF!", "被删列右侧的引用随单元格左移");
assert.equal(values.D2, '="A1 文本"&A2');
assert.equal(values.E2, "=Sheet2!A1");
pass("删除列：单元格左移，指向被删列的引用变为 #REF!");

// ---- 行列上限与最大单元格 ----
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { cols: 52, rows: 1000 } }), 200, "扩展至 52 列 1000 行");
expect(await call("/api/sheets/" + id + "/cells/AZ1000", { method: "PUT", cookie: owner.cookie, data: { value: "边界" } }), 200, "写入 AZ1000");
expect(await call("/api/sheets/" + id + "/cells/A1001", { method: "PUT", cookie: owner.cookie, data: { value: "越界" } }), 400, "第 1001 行越界");
expect(await call("/api/sheets/" + id + "/cells/BA1", { method: "PUT", cookie: owner.cookie, data: { value: "越界" } }), 400, "超出列标签");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { rows: 1001 } }), 400, "行数超上限");
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { cols: 53 } }), 400, "列数超上限");
expect(await structure(owner.cookie, id, pageId, "insertRow", 1), 400, "满 1000 行时不能再插行");
expect(await structure(owner.cookie, id, pageId, "insertCol", 1), 400, "满 52 列时不能再插列");
snapshot = await readSheet(owner.cookie, id);
assert.equal(valuesByCell(snapshot).AZ1000, "边界", "最大单元格 AZ1000 正常保存");
pass("表格规模扩展到 52 列 × 1000 行，超限与越界单元格被拒绝");

// ---- 下限 ----
expect(await call("/api/sheets/" + id, { method: "PATCH", cookie: owner.cookie, data: { cols: 4, rows: 5 } }), 200, "缩小到 4 列 5 行");
expect(await structure(owner.cookie, id, pageId, "deleteCol", 1), 400, "列数下限 4");
expect(await structure(owner.cookie, id, pageId, "deleteRow", 1), 400, "行数下限 5");
pass("列数下限 4、行数下限 5 生效");

// ---- 参数与权限校验 ----
expect(await structure(owner.cookie, id, pageId, "dropTable", 1), 400, "非法动作");
expect(await structure(owner.cookie, id, pageId, "insertRow", 7), 400, "插入位置超过 rows+1");
expect(await structure(owner.cookie, id, pageId, "insertRow", 0), 400, "插入位置小于 1");
expect(await structure(owner.cookie, id, pageId, "deleteRow", 1.5), 400, "非整数位置");
expect(await structure(owner.cookie, id, "bad-page", "insertRow", 1), 404, "不存在的工作表");
expect(await structure(viewer.cookie, id, pageId, "insertRow", 1), 403, "只读成员不能改结构");
expect(await structure(outsider.cookie, id, pageId, "insertRow", 1), 404, "外部成员不能改结构");
pass("非法动作/位置/工作表被拒，只读成员 403，外部成员 404");

await call("/api/files/" + id, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + id, { method: "DELETE", cookie: owner.cookie });
pass("清理验收表格");
