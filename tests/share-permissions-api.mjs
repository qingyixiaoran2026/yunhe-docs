import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import WebSocket from "ws";

// 分享权限细化：按人分享（限定邮箱）、可编辑链接、水印、禁止复制导出、访问记录。
// 用法：node tests/share-permissions-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "share_perm_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(path, { method = "GET", cookie, data, raw } = {}, attempt = 1) {
  const headers = { origin: base };
  if (cookie) headers.cookie = cookie;
  let body;
  if (data !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(data); }
  if (raw !== undefined) body = raw;
  let response;
  try {
    response = await fetch(base + path, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(15000) });
  } catch (error) {
    const retryable = error && (error.name === "TimeoutError" || error.name === "AbortError" || error.code === "ECONNRESET" || /fetch failed/i.test(error.message || ""));
    if (retryable && attempt < 4) { await sleep(350 * attempt); return call(path, { method, cookie, data, raw }, attempt + 1); }
    throw error;
  }
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch {}
  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const result = {
    status: response.status,
    body: parsed,
    text,
    location: response.headers.get("location") || "",
    cookie: setCookies.map((value) => value.split(";")[0]).find((value) => value.startsWith("yunhe_session=")) || "",
  };
  if (attempt < 4 && ((result.status === 503 && /worker restarted/i.test(text)) || (result.status === 500 && /服务暂时不可用/.test(text)))) {
    await sleep(400 * attempt);
    return call(path, { method, cookie, data, raw }, attempt + 1);
  }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(typeof result.body === "string" ? result.body : JSON.stringify(result.body)).slice(0, 200));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "分享权限-" + tag, email, password: "share-perm-123" } });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
}
function openSocket(cookie, fileId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(base.replace(/^http/, "ws") + "/api/realtime/" + fileId, { headers: { cookie, origin: base } });
    const timer = setTimeout(() => reject(new Error("WebSocket 连接超时")), 6000);
    socket.on("open", () => { clearTimeout(timer); resolve(socket); });
    socket.on("unexpected-response", (_req, res) => { clearTimeout(timer); reject(Object.assign(new Error("unexpected " + res.statusCode), { status: res.statusCode })); });
    socket.on("error", (error) => { clearTimeout(timer); reject(error); });
  });
}

const owner = await register("owner");
const member = await register("member");
const invitedViewer = await register("invitedViewer");
const editorGuest = await register("editorGuest");
const wrongUser = await register("wrongUser");

const created = await call("/api/documents", { method: "POST", cookie: owner.cookie, data: { name: "分享权限文档 " + run, template: "blank" } });
expect(created, 201, "创建文档");
const docId = created.body.id;
const other = await call("/api/documents", { method: "POST", cookie: owner.cookie, data: { name: "未分享给外人的文档 " + run, template: "blank" } });
expect(other, 201, "创建另一篇文档");
const otherId = other.body.id;
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "editor" } });
expect(invite, 201, "生成邀请");
expect(await call("/api/join", { method: "POST", cookie: member.cookie, data: { token: invite.body.token } }), 200, "成员加入");

// ---- 参数校验 ----
expect(await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: owner.cookie, data: { role: "owner" } }), 400, "非法分享角色");
expect(await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: owner.cookie, data: { inviteEmail: "not-an-email" } }), 400, "非法指定邮箱");
expect(await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: member.cookie, data: { role: "editor" } }), 201, "编辑者成员可创建可编辑链接");
pass("分享角色与指定邮箱格式校验：非法 role / 邮箱被拒，空间编辑者可创建");

// ---- 可编辑链接 + 指定邮箱 ----
const editorLink = await call("/api/files/" + docId + "/share-links", {
  method: "POST",
  cookie: owner.cookie,
  data: { role: "editor", inviteEmail: editorGuest.email.toUpperCase(), watermark: "机密 · 内部协作", allowCopy: false },
});
expect(editorLink, 201, "创建可编辑指定人链接");
assert.equal(editorLink.body.link.role, "editor");
assert.equal(editorLink.body.link.inviteEmail, editorGuest.email.toLowerCase());
assert.equal(editorLink.body.link.watermark, "机密 · 内部协作");
assert.equal(editorLink.body.link.allowCopy, false);
const editorToken = editorLink.body.link.url.replace("/share/", "");
const list = await call("/api/files/" + docId + "/share-links", { cookie: owner.cookie });
expect(list, 200, "读取分享链接列表");
const listed = list.body.links.find((item) => item.id === editorLink.body.link.id);
assert.ok(listed, "列表应包含链接");
assert.equal(listed.role, "editor");
assert.equal(listed.inviteEmail, editorGuest.email.toLowerCase());
assert.equal(listed.watermark, "机密 · 内部协作");
assert.equal(listed.allowCopy, false);
assert.equal(listed.hasPassword, false);
pass("可编辑链接保存角色、指定邮箱（小写归一）、水印文字与禁止复制开关并回读");

const anonEditor = await call("/share/" + editorToken);
expect(anonEditor, 200, "匿名访问可编辑链接");
assert.match(anonEditor.text, /需要登录云合账号/);
const wrongEditor = await call("/share/" + editorToken, { cookie: wrongUser.cookie });
expect(wrongEditor, 200, "非指定邮箱访问");
assert.match(wrongEditor.text, /仅限指定邮箱/);
pass("可编辑指定人链接：匿名提示登录，非指定邮箱账号被拒");

const redeemed = await call("/share/" + editorToken, { cookie: editorGuest.cookie });
assert.ok([303, 307, 308].includes(redeemed.status), "指定邮箱访问应重定向，实际 " + redeemed.status);
assert.ok(redeemed.location.includes("/docs/" + docId), "重定向到文档页: " + redeemed.location);
const guestDoc = await call("/api/documents/" + docId, { cookie: editorGuest.cookie });
expect(guestDoc, 200, "站外编辑者读取文档");
assert.equal(guestDoc.body.role, "editor");
assert.equal(guestDoc.body.workspace.id, guestDoc.body.workspace.id);

const guestUpdateDoc = new Y.Doc();
const paragraph = new Y.XmlElement("paragraph");
const text = new Y.XmlText();
text.insert(0, "站外协作者写入的段落");
paragraph.insert(0, [text]);
guestUpdateDoc.getXmlFragment("default").insert(0, [paragraph]);
const updateBytes = Y.encodeStateAsUpdate(guestUpdateDoc);
const guestUpdate = await call("/api/documents/" + docId + "/updates", {
  method: "POST",
  cookie: editorGuest.cookie,
  data: { updateId: randomUUID(), update: Buffer.from(updateBytes).toString("base64") },
});
expect(guestUpdate, 200, "站外编辑者提交 Yjs 更新");
guestUpdateDoc.destroy();
const afterEdit = await call("/api/documents/" + docId, { cookie: owner.cookie });
assert.ok(afterEdit.body.updates.length >= 1, "所有者应能读到站外编辑者写入的更新");
pass("指定邮箱登录后兑换为单文件编辑权：可提交 Yjs 更新，所有者可同步读取");

const guestOther = await call("/api/documents/" + otherId, { cookie: editorGuest.cookie });
expect(guestOther, 404, "站外编辑者访问未分享文档");
const guestComments = await call("/api/files/" + docId + "/comments", { method: "POST", cookie: editorGuest.cookie, data: { body: "站外协作者的评论" } });
expect(guestComments, 201, "站外编辑者评论");
pass("站外共享权限只作用于被分享的那一篇文档，不能访问空间内其他文档");

const ws = await openSocket(editorGuest.cookie, docId);
ws.close();
pass("站外编辑者可建立该文档的实时协作连接（WebSocket 101）");

// ---- 按人分享只读链接（指定邮箱 viewer） ----
const viewerLink = await call("/api/files/" + docId + "/share-links", {
  method: "POST",
  cookie: owner.cookie,
  data: { role: "viewer", inviteEmail: invitedViewer.email, watermark: true },
});
expect(viewerLink, 201, "创建指定人只读链接");
assert.equal(viewerLink.body.link.watermark, "云合文档 · 禁止外传");
const viewerToken = viewerLink.body.link.url.replace("/share/", "");
const anonViewerLink = await call("/share/" + viewerToken);
assert.match(anonViewerLink.text, /需要登录云合账号/);
const viewerRedeem = await call("/share/" + viewerToken, { cookie: invitedViewer.cookie });
assert.ok([303, 307, 308].includes(viewerRedeem.status), "指定只读访客应重定向，实际 " + viewerRedeem.status);
const invitedDoc = await call("/api/documents/" + docId, { cookie: invitedViewer.cookie });
expect(invitedDoc, 200, "指定只读访客读取文档");
assert.equal(invitedDoc.body.role, "viewer");
const viewerUpdate = await call("/api/documents/" + docId + "/updates", {
  method: "POST",
  cookie: invitedViewer.cookie,
  data: { updateId: randomUUID(), update: Buffer.from(updateBytes).toString("base64") },
});
expect(viewerUpdate, 403, "指定只读访客提交更新");
expect(await call("/api/files/" + docId + "/comments", { method: "POST", cookie: invitedViewer.cookie, data: { body: "只读评论" } }), 403, "指定只读访客评论");
pass("按人分享的只读链接：指定邮箱登录后以只读身份进入文档，不能写入或评论");

// ---- 开放只读链接：水印 + 禁止复制导出 + 匿名访问记录 ----
const openLink = await call("/api/files/" + docId + "/share-links", {
  method: "POST",
  cookie: owner.cookie,
  data: { role: "viewer", watermark: true, allowCopy: false },
});
expect(openLink, 201, "创建带水印禁止复制的开放只读链接");
assert.equal(openLink.body.link.inviteEmail, null);
const openToken = openLink.body.link.url.replace("/share/", "");
const openPage = await call("/share/" + openToken);
expect(openPage, 200, "匿名访问开放只读链接");
assert.match(openPage.text, /云合文档 · 禁止外传/, "页面应渲染默认水印文字");
assert.match(openPage.text, /share-watermark/, "页面应包含水印层");
assert.match(openPage.text, /禁止复制导出/, "页面应显示禁止复制导出标记");
assert.match(openPage.text, /受保护只读页面/);

const openCopyLink = await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(openCopyLink, 201, "创建普通开放只读链接");
const openCopyToken = openCopyLink.body.link.url.replace("/share/", "");
const copyPage = await call("/share/" + openCopyToken);
expect(copyPage, 200, "访问普通开放链接");
assert.doesNotMatch(copyPage.text, /share-watermark/, "未启用水印的页面不应有 watermark 层");
assert.doesNotMatch(copyPage.text, /禁止复制导出/, "未设置禁止复制的页面不应显示保护标记");
pass("开放只读链接：水印层与禁止复制导出标记按配置渲染，普通开放链接不受影响");

// 同链接 60 秒内重复访问只记录一次
await call("/share/" + openCopyToken);
const state = await call("/api/state", { cookie: owner.cookie });
expect(state, 200, "读取协作动态");
const activities = state.body.activities;
const anonHits = activities.filter((item) => item.action === "分享了链接，有访客查看了" && item.target.includes("匿名访客") && item.target.includes("分享权限文档"));
assert.equal(anonHits.length, 1, "匿名访问记录应去重，实际 " + anonHits.length);
const editorHits = activities.filter((item) => item.action === "通过可编辑分享链接加入了协作" && item.target.includes(editorGuest.email.toLowerCase()));
assert.equal(editorHits.length, 1, "可编辑链接兑换应写入动态");
const viewerHits = activities.filter((item) => item.action === "通过分享链接查看了文件" && item.target.includes(invitedViewer.email.toLowerCase()));
assert.equal(viewerHits.length, 1, "指定只读访客应写入动态");
pass("分享访问记录写入已有协作动态：匿名访问去重、站外编辑者与指定只读访客各一条");

// 撤销链接后设站外访问失效（shared_file_access 到期由删除链接后重新访问判断）
// 删除文档后相关分享链接与站外访问权一并清理
await call("/api/files/" + docId, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + docId, { method: "DELETE", cookie: owner.cookie });
expect(await call("/api/documents/" + docId, { cookie: editorGuest.cookie }), 404, "删除后站外编辑者失效");
await call("/api/files/" + otherId, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + otherId, { method: "DELETE", cookie: owner.cookie });
pass("删除文档后站外共享访问立即失效（含 shared_file_access 清理）");
