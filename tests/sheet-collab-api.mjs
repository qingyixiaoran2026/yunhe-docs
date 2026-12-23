import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

// 在线表格实时协同：增量广播、版本号/乐观并发冲突、在线选区 presence。
// 用法：node tests/sheet-collab-api.mjs http://127.0.0.1:8787
const base = new URL(process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787").origin;
assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname), "Run only against a local server");
const run = "sheet_collab_" + Date.now() + "_" + randomUUID().slice(0, 8);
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
  if (
    attempt < 4 &&
    ((result.status === 500 && String((result.body && result.body.error) || "").includes("服务暂时不可用")) ||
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
  let result = await call("/api/auth/register", { method: "POST", data: { name: "协同验收-" + tag, email, password: "sheet-pass-123" } });
  if (result.status === 409) {
    result = await call("/api/auth/login", { method: "POST", data: { email, password: "sheet-pass-123" } });
    expect(result, 200, "登录 " + tag);
    return { email, id: result.body.user.id, cookie: result.cookie };
  }
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
}
async function createSheet(cookie, name) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const result = await call("/api/sheets", { method: "POST", cookie, data: { name } });
    if (result.status === 201) return result.body;
    await sleep(400 * attempt);
  }
  throw new Error("创建表格失败");
}
async function joinWorkspace(cookie, ownerCookie, role) {
  const invite = await call("/api/invites", { method: "POST", cookie: ownerCookie, data: { role } });
  expect(invite, 201, "生成邀请 " + role);
  const joined = await call("/api/join", { method: "POST", cookie, data: { token: invite.body.token } });
  assert.ok([200, 201].includes(joined.status), "成员加入失败: " + joined.status + " " + JSON.stringify(joined.body).slice(0, 160));
}
async function removeFile(cookie, id) {
  const trashed = await call("/api/files/" + id, { method: "PATCH", cookie, data: { trashed: true } });
  if (trashed.status !== 200 && trashed.status !== 404) throw new Error("移入回收站失败: " + trashed.status);
  const result = await call("/api/files/" + id, { method: "DELETE", cookie });
  if (result.status !== 200 && result.status !== 404) throw new Error("永久删除文件失败: " + result.status);
}
const readSheet = (cookie, id) => call("/api/sheets/" + id, { cookie });
const putCell = (cookie, id, cell, data) => call("/api/sheets/" + id + "/cells/" + cell, { method: "PUT", cookie, data });
const patchCells = (cookie, id, data) => call("/api/sheets/" + id + "/cells", { method: "PATCH", cookie, data });

function openSocket(cookie, fileId) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(base.replace(/^http/, "ws") + "/api/realtime/" + fileId, { headers: { cookie, origin: base } });
    const messages = [];
    const waiters = new Set();
    socket.on("message", (raw) => {
      let parsed;
      try { parsed = JSON.parse(String(raw)); } catch { return; }
      messages.push(parsed);
      for (const waiter of [...waiters]) waiter();
    });
    socket.on("open", () => resolve({
      socket,
      messages,
      waitFor(predicate, timeout = 5000) {
        return new Promise((done, fail) => {
          let timer;
          const check = () => {
            const found = messages.find(predicate);
            if (found) {
              waiters.delete(check);
              clearTimeout(timer);
              done(found);
              return true;
            }
            return false;
          };
          timer = setTimeout(() => { waiters.delete(check); fail(new Error("等待实时消息超时")); }, timeout);
          if (!check()) waiters.add(check);
        });
      },
      close() { try { socket.close(); } catch { /* ignore */ } },
    }));
    socket.on("unexpected-response", (_req, res) => reject(Object.assign(new Error("unexpected " + res.statusCode), { status: res.statusCode })));
    socket.on("error", (err) => reject(err));
  });
}

const owner = await register("owner");
const member = await register("member");
const viewer = await register("viewer");
const outsider = await register("outsider");
await joinWorkspace(member.cookie, owner.cookie, "editor");
await joinWorkspace(viewer.cookie, owner.cookie, "viewer");
const created = await createSheet(owner.cookie, "协同表 " + run);
const id = created.id;
const memberClient = randomUUID();
const ownerClient = randomUUID();
const viewerClient = randomUUID();

let snapshot = await readSheet(owner.cookie, id);
expect(snapshot, 200, "读取初始快照");
assert.equal(typeof snapshot.body.sheet.rev, "number");
assert.equal(snapshot.body.sheet.rev, 0, "新表格版本号从 0 开始");
assert.ok(Array.isArray(snapshot.body.presence));
assert.equal(snapshot.body.selfUserId, owner.id);
pass("快照返回表格版本号 rev、协作者 presence 与 selfUserId");

const pageId = snapshot.body.sheet.pageId;
// 外部成员无法建立实时连接（鉴权失败）；放在持有其他长连接之前验证
await assert.rejects(() => openSocket(outsider.cookie, id), (error) => error.status === 401 || /401|Unexpected server response/.test(String(error.message)));
pass("非空间成员无法连接该表格的实时通道");
const ownerSocket = await openSocket(owner.cookie, id);
try {
  const first = await putCell(member.cookie, id, "A1", { value: "10", clientId: memberClient, baseRev: 0 });
  expect(first, 200, "成员写入 A1");
  assert.equal(first.body.rev, 1);
  assert.equal(first.body.conflict, false);
  assert.equal(first.body.previous, null);
  const delta1 = await ownerSocket.waitFor((message) => message.type === "cells" && message.rev === 1);
  assert.equal(delta1.pageId, pageId);
  assert.equal(delta1.clientId, memberClient);
  assert.equal(delta1.by.userId, member.id);
  assert.deepEqual(delta1.cells, [{ cell: "A1", value: "10", updatedAt: first.body.updatedAt, rev: 1 }]);
  pass("写入后实时广播增量 cells 消息（含 rev、pageId、作者与来源标签页）");

  const second = await putCell(member.cookie, id, "B1", { value: "20", clientId: memberClient });
  expect(second, 200, "成员写入 B1");
  assert.equal(second.body.rev, 2);
  assert.equal(second.body.conflict, false);
  await ownerSocket.waitFor((message) => message.type === "cells" && message.rev === 2);
  pass("不带 baseRev 的写入同样递增版本并广播");

  // 并发冲突：所有者基于旧版本 rev=0 改写 A1，此时 A1 实际已是 rev=1 的 "10"
  const stale = await putCell(owner.cookie, id, "A1", { value: "owner", clientId: ownerClient, baseRev: 0 });
  expect(stale, 200, "过期 baseRev 写入");
  assert.equal(stale.body.rev, 3);
  assert.equal(stale.body.value, "owner");
  assert.equal(stale.body.conflict, true, "过期 baseRev 应标记冲突");
  assert.equal(stale.body.previous.value, "10");
  assert.equal(stale.body.previous.rev, 1);
  const delta3 = await ownerSocket.waitFor((message) => message.type === "cells" && message.rev === 3);
  assert.equal(delta3.cells[0].value, "owner");
  pass("并发写同一单元格按后写入者生效，回传被覆盖的原值与冲突标记");

  // 批量写入：B1 的 baseRev=1 已过期（实际 rev=2），C1 为新单元格
  const batch = await patchCells(member.cookie, id, {
    clientId: memberClient,
    cells: [
      { cell: "B1", value: "b2", baseRev: 1 },
      { cell: "C1", value: "c1", baseRev: 0 },
    ],
  });
  expect(batch, 200, "批量写入");
  assert.equal(batch.body.rev, 4);
  assert.equal(batch.body.cells.length, 2);
  assert.ok(batch.body.cells.every((item) => item.rev === 4));
  assert.equal(batch.body.conflicts.length, 1);
  assert.equal(batch.body.conflicts[0].cell, "B1");
  assert.equal(batch.body.conflicts[0].value, "20");
  const delta4 = await ownerSocket.waitFor((message) => message.type === "cells" && message.rev === 4);
  assert.equal(delta4.cells.length, 2);
  assert.ok(delta4.cells.some((item) => item.cell === "C1" && item.value === "c1"));
  pass("批量写入返回统一 rev，并逐格报告与客户端基线不一致的冲突");

  const badRev = await putCell(owner.cookie, id, "D1", { value: "x", baseRev: -1 });
  expect(badRev, 400, "非法 baseRev 被拒绝");
  const badBatch = await patchCells(owner.cookie, id, { cells: [{ cell: "D1", value: "x", baseRev: "0" }] });
  expect(badBatch, 400, "批量非法 baseRev 被拒绝");
  pass("非法 baseRev 返回 400");

  snapshot = await readSheet(owner.cookie, id);
  expect(snapshot, 200, "读取最新快照");
  assert.equal(snapshot.body.sheet.rev, 4);
  const byCell = Object.fromEntries(snapshot.body.cells.map((cell) => [cell.cell, cell]));
  assert.equal(byCell.A1.value, "owner");
  assert.equal(byCell.A1.rev, 3);
  assert.equal(byCell.B1.value, "b2");
  assert.equal(byCell.C1.value, "c1");
  assert.equal(byCell.C1.rev, 4);
  pass("快照包含每个单元格的最新值与版本号");

  // 在线选区 presence
  const presence = await call("/api/sheets/" + id + "/presence", {
    method: "POST",
    cookie: member.cookie,
    data: { clientId: memberClient, pageId, cell: "B2", endCell: "C3" },
  });
  expect(presence, 200, "成员上报选区");
  assert.equal(presence.body.selfUserId, member.id);
  const mine = presence.body.presence.find((person) => person.userId === member.id);
  assert.ok(mine, "presence 应包含成员");
  assert.equal(mine.pageId, pageId);
  assert.equal(mine.cell, "B2");
  assert.equal(mine.endCell, "C3");
  assert.equal(mine.name, "协同验收-member");
  const presenceMessage = await ownerSocket.waitFor((message) => message.type === "presence" && message.presence.some((person) => person.userId === member.id && person.cell === "B2"));
  assert.equal(presenceMessage.pageId, pageId);
  pass("presence 上报后返回协作者列表并实时广播当前选区");

  const viewerPresence = await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: viewer.cookie, data: { clientId: viewerClient, pageId, cell: "D4", endCell: null } });
  expect(viewerPresence, 200, "只读成员上报选区");
  assert.ok(viewerPresence.body.presence.some((person) => person.userId === viewer.id && person.cell === "D4" && person.endCell === null));
  expect(await putCell(viewer.cookie, id, "D4", { value: "只读" }), 403, "只读成员仍不能写单元格");
  pass("只读成员可以显示在线选区，但不能写入单元格");

  const ownerSnapshot = await readSheet(owner.cookie, id);
  const people = ownerSnapshot.body.presence.map((person) => person.userId).sort();
  assert.deepEqual(people, [member.id, viewer.id].sort(), "快照 presence 应包含两位协作者");
  pass("快照 presence 返回各成员最近活跃位置");

  expect(await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: member.cookie, data: { clientId: "bad", pageId, cell: "A1" } }), 400, "非法 clientId");
  expect(await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: member.cookie, data: { clientId: memberClient, pageId, cell: "ZZZ" } }), 400, "非法单元格");
  expect(await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: member.cookie, data: { clientId: memberClient, pageId, cell: "A1", endCell: "ZZ999" } }), 400, "非法结束单元格");
  expect(await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: member.cookie, data: { clientId: memberClient, pageId: "missing", cell: "A1" } }), 404, "不存在的工作表");
  expect(await call("/api/sheets/" + id + "/presence", { method: "POST", cookie: outsider.cookie, data: { clientId: randomUUID(), pageId, cell: "A1" } }), 404, "外部空间上报");
  pass("presence 校验 clientId、单元格范围、工作表与访问权限");
} finally {
  ownerSocket.close();
}

await removeFile(owner.cookie, id);
const after = await readSheet(owner.cookie, id);
assert.equal(after.status, 404);
pass("清理验收表格（含 sheet_presence 子表）");
