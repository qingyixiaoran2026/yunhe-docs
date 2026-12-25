import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

// 分享通知 + 外部成员访问管理：指定邮箱注册用户收到站内通知（含 /share/ 链接）、
// 外部访问列表、单点撤销即失效并踢断实时连接、删除链接自动回收通过该链接获得的访问。
// 用法：node tests/share-notify-access-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "share_na_" + Date.now() + "_" + randomUUID().slice(0, 8);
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
  const result = { status: response.status, body: parsed, text, location: response.headers.get("location") || "", cookie: setCookies.map((value) => value.split(";")[0]).find((value) => value.startsWith("yunhe_session=")) || "" };
  if (attempt < 4 && result.status === 503 && /worker restarted/i.test(text)) { await sleep(350 * attempt); return call(path, { method, cookie, data }, attempt + 1); }
  return result;
}
const expect = (result, status, label) => assert.equal(result.status, status, label + ": got " + result.status + " " + String(typeof result.body === "string" ? result.body : JSON.stringify(result.body)).slice(0, 220));

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", { method: "POST", data: { name: "通知验收-" + tag, email, password: "share-pass-123" } });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie, name: "通知验收-" + tag };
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
const guest = await register("guest");
const editorGuest = await register("editorGuest");
const workspaceViewer = await register("viewer");
const invite = await call("/api/invites", { method: "POST", cookie: owner.cookie, data: { role: "viewer" } });
expect(invite, 201, "生成邀请");
expect(await call("/api/join", { method: "POST", cookie: workspaceViewer.cookie, data: { token: invite.body.token } }), 200, "只读成员加入");
const doc = await call("/api/documents", { method: "POST", cookie: owner.cookie, data: { name: "通知与访问文档 " + run, template: "blank" } });
expect(doc, 201, "创建文档");
const docId = doc.body.id;

// ---- 指定邮箱分享通知 ----
const link = await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: owner.cookie, data: { role: "viewer", inviteEmail: guest.email } });
expect(link, 201, "创建指定邮箱只读链接");
const token = link.body.link.url.replace("/share/", "");

const notices = await call("/api/notifications", { cookie: guest.cookie });
expect(notices, 200, "被邀请人读取通知（非空间成员）");
const shareNotice = notices.body.notifications.find((item) => item.kind === "share" && item.fileId === docId);
assert.ok(shareNotice, "被邀请人应收到 share 类型通知");
assert.equal(shareNotice.actorName, owner.name);
assert.equal(shareNotice.link, "/share/" + token, "通知携带分享链接");
assert.ok(notices.body.unreadCount >= 1, "未读数应计入分享通知");
pass("指定邮箱已注册时，创建分享链接会给对方发一条带 /share/ 链接的站内通知（非空间成员也能收到）");

const read = await call("/api/notifications/read", { method: "POST", cookie: guest.cookie, data: { ids: [shareNotice.id] } });
expect(read, 200, "标记分享通知已读");
const noticesAfter = await call("/api/notifications", { cookie: guest.cookie });
assert.ok(noticesAfter.body.notifications.find((item) => item.id === shareNotice.id).readAt, "通知应标记为已读");
pass("分享通知可标记已读，未读数同步更新");

// ---- 点击通知链接兑换只读访问 ----
const redeem = await call("/share/" + token, { cookie: guest.cookie });
assert.ok([303, 307, 308].includes(redeem.status), "打开通知里的分享链接应重定向，实际 " + redeem.status);
const guestDoc = await call("/api/documents/" + docId, { cookie: guest.cookie });
expect(guestDoc, 200, "兑换后被邀请人可读文档");
assert.equal(guestDoc.body.role, "viewer");

let access = await call("/api/files/" + docId + "/shared-access", { cookie: owner.cookie });
expect(access, 200, "所有者读取外部访问列表");
const guestRow = access.body.access.find((item) => item.userId === guest.id);
assert.ok(guestRow, "列表应包含被邀请人");
assert.equal(guestRow.role, "viewer");
assert.equal(guestRow.email, guest.email.toLowerCase());
assert.equal(guestRow.linkId, link.body.link.id);
expect(await call("/api/files/" + docId + "/shared-access", { cookie: workspaceViewer.cookie }), 403, "只读成员不能查看外部访问列表");
expect(await call("/api/files/" + docId + "/shared-access", { cookie: editorGuest.cookie }), 404, "非空间成员不能查看外部访问列表");
pass("外部访问列表返回已兑换成员的邮箱/角色/所属链接；只读成员 403、外部成员 404");

const deny = await call("/api/files/" + docId + "/shared-access/" + guest.id, { method: "DELETE", cookie: workspaceViewer.cookie });
expect(deny, 403, "只读成员不能撤销外部访问");
const revoke = await call("/api/files/" + docId + "/shared-access/" + guest.id, { method: "DELETE", cookie: owner.cookie });
expect(revoke, 200, "所有者撤销外部访问");
expect(await call("/api/documents/" + docId, { cookie: guest.cookie }), 404, "撤销后被邀请人立即失去访问");
access = await call("/api/files/" + docId + "/shared-access", { cookie: owner.cookie });
assert.equal(access.body.access.length, 0, "撤销后列表清空");
expect(await call("/api/files/" + docId + "/shared-access/" + guest.id, { method: "DELETE", cookie: owner.cookie }), 404, "重复撤销返回 404");
pass("单点撤销外部访问后立即 404 且列表清空；重复撤销 404");

// ---- 可编辑链接 + 撤销时踢断 WebSocket ----
const editorLink = await call("/api/files/" + docId + "/share-links", { method: "POST", cookie: owner.cookie, data: { role: "editor", inviteEmail: editorGuest.email } });
expect(editorLink, 201, "创建指定邮箱可编辑链接");
const editorToken = editorLink.body.link.url.replace("/share/", "");
const editorNotices = await call("/api/notifications", { cookie: editorGuest.cookie });
assert.ok(editorNotices.body.notifications.some((item) => item.kind === "share" && item.link === "/share/" + editorToken), "可编辑链接同样发送通知");
const editorRedeem = await call("/share/" + editorToken, { cookie: editorGuest.cookie });
assert.ok([303, 307, 308].includes(editorRedeem.status), "可编辑链接兑换重定向");
access = await call("/api/files/" + docId + "/shared-access", { cookie: owner.cookie });
assert.equal(access.body.access.find((item) => item.userId === editorGuest.id)?.role, "editor");
const socket = await openSocket(editorGuest.cookie, docId);
const closed = new Promise((resolve) => socket.on("close", (code) => resolve(code)));
expect(await call("/api/files/" + docId + "/shared-access/" + editorGuest.id, { method: "DELETE", cookie: owner.cookie }), 200, "撤销站外编辑者访问");
const closeCode = await Promise.race([closed, sleep(4000).then(() => -1)]);
assert.equal(closeCode, 4003, "撤销访问权应立即以 4003 踢断实时连接");
expect(await call("/api/documents/" + docId, { cookie: editorGuest.cookie }), 404, "被撤销的站外编辑者立即失效");
pass("撤销站外编辑者访问时立即以 4003 踢断其在线 WebSocket 连接");

// ---- 删除分享链接自动回收该链接授予的访问 ----
const redeem2 = await call("/share/" + editorToken, { cookie: editorGuest.cookie });
assert.ok([303, 307, 308].includes(redeem2.status), "再次打开链接重新获得访问");
access = await call("/api/files/" + docId + "/shared-access", { cookie: owner.cookie });
assert.equal(access.body.access.length, 1);
const removed = await call("/api/files/" + docId + "/share-links/" + editorLink.body.link.id, { method: "DELETE", cookie: owner.cookie });
expect(removed, 200, "删除分享链接");
assert.equal(removed.body.revoked, 1, "应回收 1 位通过该链接获得访问的外部成员");
expect(await call("/api/documents/" + docId, { cookie: editorGuest.cookie }), 404, "删链接后该链接授予的访问立即失效");
access = await call("/api/files/" + docId + "/shared-access", { cookie: owner.cookie });
assert.equal(access.body.access.length, 0, "删链接后外部访问列表清空");
pass("删除分享链接时自动回收通过该链接兑换的全部外部访问（revoked 计数）");

await call("/api/files/" + docId, { method: "PATCH", cookie: owner.cookie, data: { trashed: true } });
await call("/api/files/" + docId, { method: "DELETE", cookie: owner.cookie });
pass("清理验收文档");
