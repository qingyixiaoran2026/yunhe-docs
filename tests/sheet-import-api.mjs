import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// 表格 Excel/CSV 导入：整体替换、尺寸校验与权限。
// 用法：node tests/sheet-import-api.mjs http://127.0.0.1:5173
const base = new URL(process.argv[2] || "http://127.0.0.1:5173").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "import_qa_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = name => console.log("PASS " + (++checks) + ": " + name);

async function call(path, { method = "GET", cookie, data } = {}) {
  const headers = { origin: base };
  if (cookie) headers.cookie = cookie;
  let body;
  if (data !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(data); }
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await fetch(base + path, { method, headers, body, redirect: "manual" });
    const text = await response.text();
    if (response.status === 503 && /worker restarted/i.test(text) && attempt < 4) {
      await new Promise(r => setTimeout(r, 350 * attempt));
      continue;
    }
    let parsed = text; try { parsed = JSON.parse(text); } catch {}
    const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    return { status: response.status, body: parsed, cookie: cookies.map(v => v.split(";")[0]).find(v => v.startsWith("yunhe_session=")) || "" };
  }
  throw new Error("call failed after retries: " + method + " " + path);
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(result.body).slice(0, 200));
async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "导入验收-" + tag, email, password: "import-pass-123" } });
  expect(result, 201, "注册 " + tag);
  return { cookie: result.cookie, id: result.body.user.id };
}

const owner = await register("owner");
const viewer = await register("viewer");
const created = await call("/api/sheets", { method: "POST", cookie: owner.cookie, data: { name: "导入验收表格 " + run } });
expect(created, 201, "创建表格");
const sheetId = created.body.id;
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(await call("/api/join", { method: "POST", cookie: viewer.cookie, data: { token: invite.body.token } }), 200, "查看者加入");

const payload = {
  rows: 6, cols: 5,
  cells: [{ cell: "A1", value: "1" }, { cell: "B1", value: "2" }, { cell: "C1", value: "合计" }, { cell: "A2", value: "3" }, { cell: "E6", value: "边界" }],
};
const imported = await call("/api/sheets/" + sheetId + "/import", { method: "POST", cookie: owner.cookie, data: payload });
expect(imported, 200, "导入表格");
assert.equal(imported.body.cells, 5);
const snapshot = await call("/api/sheets/" + sheetId, { cookie: owner.cookie });
expect(snapshot, 200, "读取导入结果");
assert.equal(snapshot.body.sheet.cols, 5);
assert.equal(snapshot.body.sheet.rows, 6);
assert.equal(snapshot.body.cells.length, 5);
assert.equal(snapshot.body.cells.find(cell => cell.cell === "E6").value, "边界");
pass("导入整体替换单元格并更新行列尺寸");

const viewerImport = await call("/api/sheets/" + sheetId + "/import", { method: "POST", cookie: viewer.cookie, data: payload });
expect(viewerImport, 403, "查看者不能导入");
pass("查看者不能导入");

for (const [label, data] of [
  ["行数过小", { rows: 4, cols: 5, cells: [{ cell: "A1", value: "x" }] }],
  ["列数过大", { rows: 6, cols: 53, cells: [{ cell: "A1", value: "x" }] }],
  ["行数过大", { rows: 1001, cols: 5, cells: [{ cell: "A1", value: "x" }] }],
  ["空单元格", { rows: 6, cols: 5, cells: [] }],
  ["越界单元格", { rows: 6, cols: 5, cells: [{ cell: "Z1", value: "x" }] }],
]) {
  const bad = await call("/api/sheets/" + sheetId + "/import", { method: "POST", cookie: owner.cookie, data });
  assert.equal(bad.status, 400, label);
}
pass("非法尺寸、空内容和越界单元格被拒绝");

const second = await call("/api/sheets/" + sheetId + "/import", { method: "POST", cookie: owner.cookie, data: { rows: 5, cols: 4, cells: [{ cell: "A1", value: "新内容" }] } });
expect(second, 200, "再次导入");
const after = await call("/api/sheets/" + sheetId, { cookie: owner.cookie });
assert.equal(after.body.sheet.cols, 4);
assert.equal(after.body.sheet.rows, 5);
assert.equal(after.body.cells.length, 1);
assert.equal(after.body.cells[0].value, "新内容");
pass("再次导入会清空旧内容并调整尺寸");

await call("/api/files/" + sheetId, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
expect(await call("/api/files/" + sheetId, { method: "DELETE", cookie: owner.cookie }), 200, "清理表格");
pass("清理验收表格");

console.log("\n表格导入验收全部通过（" + checks + " 组）");
