import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// 文档内联批注位置锚点：校验、保存、回读与权限。
// 用法：node tests/comment-anchors-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "comment_anchor_" + Date.now() + "_" + randomUUID().slice(0, 8);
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
    if (retryable && attempt < 4) { await sleep(350 * attempt); return call(path, { method, cookie, data }, attempt + 1); }
    throw error;
  }
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch {}
  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const result = { status: response.status, body: parsed, cookie: setCookies.map((value) => value.split(";")[0]).find((value) => value.startsWith("yunhe_session=")) || "" };
  if (attempt < 4 && result.status === 503 && /worker restarted/i.test(text)) {
    await sleep(350 * attempt);
    return call(path, { method, cookie, data }, attempt + 1);
  }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(result.body && (result.body.error || result.body)).slice(0, 200));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "批注验收-" + tag, email, password: "anchor-pass-123" } });
  expect(result, 201, "注册 " + tag);
  return { cookie: result.cookie, id: result.body.user.id };
}

const owner = await register("owner");
const member = await register("member");
const viewer = await register("viewer");
const outsider = await register("outsider");
const created = await call("/api/documents", { method: "POST", cookie: owner.cookie, data: { name: "批注锚点文档 " + run, template: "blank" } });
expect(created, 201, "创建文档");
const docId = created.body.id;
const inviteEditor = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "editor" } });
expect(inviteEditor, 201, "生成编辑邀请");
expect(await call("/api/join", { method: "POST", cookie: member.cookie, data: { token: inviteEditor.body.token } }), 200, "成员加入");
const inviteViewer = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(inviteViewer, 201, "生成只读邀请");
expect(await call("/api/join", { method: "POST", cookie: viewer.cookie, data: { token: inviteViewer.body.token } }), 200, "只读成员加入");

const anchorStart = Buffer.from("relative-position-start-token-0001").toString("base64");
const anchorEnd = Buffer.from("relative-position-end-token-0000002").toString("base64");
const quote = "需要补充数据的段落";

const inline = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: member.cookie, data: { body: "这里建议补充一组对照数据。", anchorText: quote, anchorStart, anchorEnd } });
expect(inline, 201, "带位置锚点创建批注");
assert.equal(inline.body.anchorText, quote);
assert.equal(inline.body.anchorStart, anchorStart);
assert.equal(inline.body.anchorEnd, anchorEnd);
pass("内联批注可同时保存引用文字与起止 Yjs 相对位置锚点");

const list = await call("/api/files/" + docId + "/comments", { cookie: owner.cookie });
expect(list, 200, "读取评论列表");
const saved = list.body.comments.find((item) => item.id === inline.body.id);
assert.ok(saved, "列表应包含新批注");
assert.equal(saved.anchorStart, anchorStart);
assert.equal(saved.anchorEnd, anchorEnd);
pass("评论列表返回 anchorStart / anchorEnd 供客户端还原正文高亮");

const legacy = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "旧式仅引用文字", anchorText: "旧锚点" } });
expect(legacy, 201, "仅引用文字评论");
assert.equal(legacy.body.anchorStart, null);
assert.equal(legacy.body.anchorEnd, null);
pass("不带位置锚点的旧式评论保持兼容");

const onlyStart = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "缺一半锚点", anchorStart } });
expect(onlyStart, 400, "只有起点锚点");
const onlyEnd = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "缺一半锚点", anchorEnd } });
expect(onlyEnd, 400, "只有终点锚点");
const invalid = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "非法字符", anchorStart: "!!!not-base64!!!", anchorEnd: anchorEnd } });
expect(invalid, 400, "非法锚点字符");
const tooLong = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "超长锚点", anchorStart: "A".repeat(3000), anchorEnd: anchorEnd } });
expect(tooLong, 400, "超长锚点");
pass("锚点必须成对出现、仅含 Base64 字符且长度受限");

const replyWithAnchor = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "回复不该带锚点", parentId: inline.body.id, anchorStart, anchorEnd } });
expect(replyWithAnchor, 400, "回复附带锚点");
const replyOk = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: owner.cookie, data: { body: "正常回复", parentId: inline.body.id } });
expect(replyOk, 201, "正常回复");
assert.equal(replyOk.body.anchorStart, null);
pass("回复不能附带位置锚点，普通回复不受影响");

const viewerPost = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: viewer.cookie, data: { body: "只读成员批注", anchorStart, anchorEnd } });
expect(viewerPost, 403, "只读成员带锚点评论");
const viewerRead = await call("/api/files/" + docId + "/comments", { cookie: viewer.cookie });
expect(viewerRead, 200, "只读成员读取");
assert.ok(viewerRead.body.comments.some((item) => item.anchorStart === anchorStart));
pass("只读成员可读取内联锚点但不能创建批注");

expect(await call("/api/files/" + docId + "/comments", { cookie: outsider.cookie }), 404, "外部成员读取");
expect(await call("/api/files/" + docId + "/comments", { method: "POST", cookie: outsider.cookie, data: { body: "越权", anchorStart, anchorEnd } }), 404, "外部成员写入");
pass("非空间成员无法读取或创建批注");

const resolved = await call("/api/files/" + docId + "/comments/" + inline.body.id, { method: "PATCH", cookie: owner.cookie, data: { resolved: true } });
expect(resolved, 200, "解决批注");
const afterResolve = await call("/api/files/" + docId + "/comments", { cookie: owner.cookie });
assert.equal(afterResolve.body.comments.find((item) => item.id === inline.body.id).anchorStart, anchorStart);
pass("解决讨论后锚点仍保留，客户端可据 resolvedAt 隐藏高亮");

await call("/api/files/" + docId, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + docId, { method: "DELETE", cookie: owner.cookie });
pass("清理验收文档");
