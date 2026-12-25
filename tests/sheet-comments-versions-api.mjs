import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// 表格单元格批注锚点 + 表格版本快照/恢复。
// 用法：node tests/sheet-comments-versions-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "sheet_cv_" + Date.now() + "_" + randomUUID().slice(0, 8);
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
  if (attempt < 4 && result.status === 503 && /worker restarted/i.test(text)) { await sleep(350 * attempt); return call(path, { method, cookie, data }, attempt + 1); }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(typeof result.body === "string" ? result.body : JSON.stringify(result.body)).slice(0, 220));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "表格批注验收-" + tag, email, password: "sheet-pass-123" } });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
}

const owner = await register("owner");
const viewer = await register("viewer");
const outsider = await register("outsider");
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(invite, 201, "生成邀请");
expect(await call("/api/join", { method: "POST", cookie: viewer.cookie, data: { token: invite.body.token } }), 200, "只读成员加入");

const created = await call("/api/sheets", { method: "POST", cookie: owner.cookie, data: { name: "批注与版本测试" } });
expect(created, 201, "创建表格");
const id = created.body.id;
let snapshot = await call("/api/sheets/" + id, { cookie: owner.cookie });
expect(snapshot, 200, "读取表格");
const page1 = snapshot.body.sheet.pageId;
const put = (cookie, pageId, cell, value) => call("/api/sheets/" + id + "/cells/" + cell + "?page=" + encodeURIComponent(pageId), { method: "PUT", cookie, data: { value } });
expect(await put(owner.cookie, page1, "A1", "1"), 200, "写 A1");
expect(await put(owner.cookie, page1, "B1", "=A1+1"), 200, "写 B1 公式");
expect(await call("/api/sheets/" + id + "/merges?page=" + encodeURIComponent(page1), { method: "POST", cookie: owner.cookie, data: { start: "A3", end: "B4", merge: true } }), 200, "创建合并区域");
const second = await call("/api/sheets/" + id + "/pages", { method: "POST", cookie: owner.cookie, data: { name: "Sheet2" } });
expect(second, 201, "新建第二个工作表");
const page2 = second.body.page.id;
expect(await put(owner.cookie, page2, "A1", "第二页内容"), 200, "写第二页 A1");

// ===================== 单元格批注 =====================
const commentPost = await call("/api/files/" + id + "/comments", {
  method: "POST",
  cookie: owner.cookie,
  data: { body: "预算数字需要复核", sheetPageId: page1, cell: "B2", endCell: "C3" },
});
expect(commentPost, 201, "创建单元格区域批注");
assert.equal(commentPost.body.sheetPageId, page1);
assert.equal(commentPost.body.anchorCell, "B2");
assert.equal(commentPost.body.anchorEndCell, "C3");
const commentId = commentPost.body.id;

const list = await call("/api/files/" + id + "/comments", { cookie: viewer.cookie });
expect(list, 200, "只读成员读取批注");
const savedComment = list.body.comments.find((item) => item.id === commentId);
assert.ok(savedComment, "列表应包含批注");
assert.equal(savedComment.sheetPageId, page1);
assert.equal(savedComment.anchorCell, "B2");
assert.equal(savedComment.anchorEndCell, "C3");
pass("表格批注可保存单元格/区域锚点（所在的 sheetPageId、起止单元格）并回读");

const single = await call("/api/files/" + id + "/comments", { method: "POST", cookie: viewer.cookie, data: { body: "只读不能发批注", sheetPageId: page1, cell: "A1" } });
expect(single, 403, "只读成员不能创建批注");
const reply = await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "收到，已核对", parentId: commentId } });
expect(reply, 201, "回复批注");
assert.equal(reply.body.sheetPageId ?? null, null);
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "回复带锚点", parentId: commentId, sheetPageId: page1, cell: "B2" } }), 400, "回复不能带单元格锚点");
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "缺工作表", cell: "B2" } }), 400, "缺少 sheetPageId");
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "坏单元格", sheetPageId: page1, cell: "ZZZ" } }), 400, "非法单元格编号");
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "坏结束格", sheetPageId: page1, cell: "B2", endCell: "A1001" } }), 400, "非法结束单元格");
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "不存在工作表", sheetPageId: randomUUID(), cell: "B2" } }), 400, "不存在的工作表");
expect(await call("/api/files/" + id + "/comments", { method: "POST", cookie: outsider.cookie, data: { body: "外部成员", sheetPageId: page1, cell: "B2" } }), 404, "外部成员创建批注");
const resolved = await call("/api/files/" + id + "/comments/" + commentId, { method: "PATCH", cookie: owner.cookie, data: { resolved: true } });
expect(resolved, 200, "解决批注");
const afterResolve = await call("/api/files/" + id + "/comments", { cookie: owner.cookie });
assert.equal(afterResolve.body.comments.find((item) => item.id === commentId).anchorCell, "B2", "解决后锚点仍保留");
pass("表格批注校验：锚点必填成对、回复不可带锚点、只读 403、外部 404，解决后保留锚点");

// ===================== 表格版本历史 =====================
const v1 = await call("/api/sheets/" + id + "/versions", { method: "POST", cookie: owner.cookie, data: { kind: "manual" } });
expect(v1, 201, "保存第一个版本");
const v1Id = v1.body.version.id;
assert.equal(v1.body.version.kind, "manual");
assert.ok(v1.body.version.cells >= 3, "版本应统计单元格数量");
assert.match(v1.body.version.summary, /第二页内容|1/);
const dup = await call("/api/sheets/" + id + "/versions", { method: "POST", cookie: owner.cookie, data: { kind: "manual" } });
expect(dup, 200, "相同内容不重复保存");
assert.equal(dup.body.duplicate, true);
assert.equal(dup.body.version.id, v1Id);
pass("可保存整张表版本快照（含所有工作表、单元格和合并），内容未变时自动去重");

const versionsList = await call("/api/sheets/" + id + "/versions?limit=10", { cookie: viewer.cookie });
expect(versionsList, 200, "只读成员查看版本列表");
assert.equal(versionsList.body.versions[0].id, v1Id);
assert.equal(versionsList.body.versions[0].content, undefined, "列表不返回完整内容");
assert.equal(versionsList.body.keep, 40);

const renamed = await call("/api/sheets/" + id + "/versions/" + v1Id, { method: "PATCH", cookie: owner.cookie, data: { label: "初始版" } });
expect(renamed, 200, "重命名版本");
assert.equal(renamed.body.version.label, "初始版");
expect(await call("/api/sheets/" + id + "/versions/" + v1Id, { method: "PATCH", cookie: viewer.cookie, data: { label: "只读改名" } }), 403, "只读成员不能重命名");
const detail = await call("/api/sheets/" + id + "/versions/" + v1Id, { cookie: owner.cookie });
expect(detail, 200, "读取版本文档");
const snapshotContent = JSON.parse(detail.body.version.content);
assert.equal(snapshotContent.pages.length, 2, "快照包含两个工作表");
assert.ok(snapshotContent.cells.some((cell) => cell.value === "=A1+1"), "快照包含公式原文");
assert.equal(snapshotContent.merges.length, 1, "快照包含合并区域");
pass("版本可命名（仅编辑者）、列表只给摘要、详情返回完整快照 JSON");

// 修改表格后恢复
expect(await put(owner.cookie, page1, "A1", "999"), 200, "修改 A1");
expect(await put(owner.cookie, page1, "B1", "被改掉了"), 200, "覆盖 B1 公式");
expect(await put(owner.cookie, page2, "A1", "第二页被修改"), 200, "修改第二页");
expect(await call("/api/sheets/" + id + "/merges?page=" + encodeURIComponent(page1), { method: "POST", cookie: owner.cookie, data: { start: "A3", end: "B4", merge: false } }), 200, "取消合并");
const v2 = await call("/api/sheets/" + id + "/versions", { method: "POST", cookie: owner.cookie, data: { kind: "auto" } });
expect(v2, 201, "保存第二个版本（自动）");
assert.equal(v2.body.version.kind, "auto");
assert.notEqual(v2.body.version.id, v1Id);

expect(await call("/api/sheets/" + id + "/versions/" + v1Id + "/restore", { method: "POST", cookie: viewer.cookie, data: {} }), 403, "只读成员不能恢复版本");
const restored = await call("/api/sheets/" + id + "/versions/" + v1Id + "/restore", { method: "POST", cookie: owner.cookie, data: {} });
expect(restored, 200, "恢复第一个版本");
assert.equal(restored.body.restored, v1Id);
assert.ok(restored.body.backupId, "恢复前会生成自动备份");
snapshot = await call("/api/sheets/" + id, { cookie: owner.cookie });
expect(snapshot, 200, "恢复后读取表格");
const page1Values = Object.fromEntries(snapshot.body.cells.map((cell) => [cell.cell, cell.value]));
assert.equal(page1Values.A1, "1", "A1 恢复为旧值");
assert.equal(page1Values.B1, "=A1+1", "公式恢复");
assert.deepEqual(snapshot.body.merges, [{ start: "A3", end: "B4" }], "合并区域恢复");
const page2Snap = await call("/api/sheets/" + id + "?page=" + encodeURIComponent(page2), { cookie: owner.cookie });
expect(page2Snap, 200, "读取第二页");
assert.equal(page2Snap.body.cells.find((cell) => cell.cell === "A1")?.value, "第二页内容", "第二页也恢复到快照值");
const afterRestoreVersions = await call("/api/sheets/" + id + "/versions", { cookie: owner.cookie });
const backup = afterRestoreVersions.body.versions.find((item) => item.id === restored.body.backupId);
assert.ok(backup && backup.kind === "auto", "恢复前的状态应留为自动备份版本");
pass("恢复版本：整张表（所有工作表/公式/合并）回到快照状态，恢复前内容自动备份为 auto 版本");

expect(await call("/api/sheets/" + id + "/versions/bad-id", { cookie: owner.cookie }), 400, "非法版本标识");
expect(await call("/api/sheets/" + id + "/versions/" + randomUUID(), { cookie: owner.cookie }), 404, "不存在的版本");
expect(await call("/api/sheets/" + id + "/versions", { cookie: outsider.cookie }), 404, "外部成员读取版本列表");
expect(await call("/api/sheets/" + id + "/versions", { method: "POST", cookie: viewer.cookie, data: {} }), 403, "只读成员不能保存版本");
pass("版本的标识校验、不存在 404、外部成员 404、只读成员 403 生效");

await call("/api/files/" + id, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + id, { method: "DELETE", cookie: owner.cookie });
pass("清理验收表格（含 sheet_versions 子表）");
