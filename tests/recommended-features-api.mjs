import assert from "node:assert/strict";
import http from "node:http";
import { registerCookieUser } from "./_api-auth.mjs";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787").origin;
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run only against a local preview"
);
const run = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
let checks = 0;
const pass = (name) => {
  checks += 1;
  console.log(`PASS ${checks}: ${name}`);
};

async function call(
  user,
  path,
  { method = "GET", data, expected = 200, raw = false } = {}
) {
  const headers = { connection: "close" };
  if (method !== "GET") headers.origin = base;
  if (user) headers.cookie = user.cookie;
  if (data !== undefined) headers["content-type"] = "application/json";
  const payload =
    data === undefined ? undefined : Buffer.from(JSON.stringify(data));
  if (payload) headers["content-length"] = String(payload.length);
  const response = await new Promise((resolve, reject) => {
    const req = http.request(
      base + path,
      { method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode,
              headers: res.headers,
            })
          )
        );
        res.on("error", reject);
      }
    );
    req.setTimeout(15000, () =>
      req.destroy(new Error(`Timeout: ${method} ${path}`))
    );
    req.on("error", reject);
    req.end(payload);
  });
  if (raw) {
    assert.ok(
      [expected].flat().includes(response.status),
      `${method} ${path}: ${response.status}`
    );
    return response;
  }
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  assert.ok(
    [expected].flat().includes(response.status),
    `${method} ${path}: expected ${expected}, got ${
      response.status
    }: ${text.slice(0, 300)}`
  );
  return body;
}

for (let attempt = 0; attempt < 20; attempt += 1) {
  try {
    await fetch(base + "/api/auth/config");
    break;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}

const config = await call(null, "/api/auth/config");
assert.equal(typeof config.passwordReset, "boolean");
const forgot = await call(null, "/api/auth/forgot-password", {
  method: "POST",
  data: { identifier: `${run}_nobody@example.test` },
  expected: config.passwordReset ? 200 : 503,
});
if (!config.passwordReset) assert.match(String(forgot.error), /邮件|找回密码/);
pass("找回密码接口在未配置发信时明确拒绝，不会假装已发送");

const alice = await registerCookieUser(base, {
  name: "功能测试甲",
  email: `${run}_alice@example.test`,
});
const bob = await registerCookieUser(base, {
  name: "功能测试乙",
  email: `${run}_bob@example.test`,
});
await call(null, "/api/auth/reset-password", {
  method: "POST",
  data: {
    identifier: alice.email,
    code: "000000",
    newPassword: "new-password-123",
  },
  expected: 401,
});

await call(alice, "/api/friends", {
  method: "POST",
  data: { userId: bob.id },
  expected: 201,
});
await call(bob, "/api/friends", {
  method: "PATCH",
  data: { userId: alice.id, action: "accept" },
});
pass("两位测试账号成为好友");

await call(alice, `/api/messages/${bob.id}`, {
  method: "POST",
  data: { body: "第一条私信" },
  expected: 201,
});
let bobMessages = await call(bob, `/api/messages/${alice.id}`);
assert.equal(bobMessages.messages.length, 1);
assert.equal(bobMessages.messages[0].body, "第一条私信");
assert.ok(bobMessages.messages[0].readAt, "读取会话后应写回已读时间");
await call(bob, `/api/messages/${alice.id}`, { method: "DELETE" });
bobMessages = await call(bob, `/api/messages/${alice.id}`);
assert.equal(bobMessages.messages.length, 0);
const aliceMessages = await call(alice, `/api/messages/${bob.id}`);
assert.equal(aliceMessages.messages.length, 1, "清空只影响操作者自己");
pass("清空聊天记录只隐藏当前账号的一侧，不影响对方");

await call(alice, `/api/messages/${bob.id}`, {
  method: "POST",
  data: { body: "第二条私信" },
  expected: 201,
});
let bobFriends = await call(bob, "/api/friends");
assert.equal(bobFriends.friends.find((item) => item.id === alice.id).unread, 1);
await call(bob, `/api/messages/${alice.id}/settings`, {
  method: "PATCH",
  data: { muted: true },
});
await call(bob, "/api/messages/system_yunhe_assistant/settings", {
  method: "PATCH",
  data: { muted: true },
});
bobFriends = await call(bob, "/api/friends");
assert.equal(
  bobFriends.friends.find((item) => item.id === alice.id).muted,
  true
);
assert.equal(bobFriends.unread, 0, "免打扰会话不计入全局未读角标");
pass("消息免打扰按账号保存，并从全局未读总数中排除");

const created = await call(alice, "/api/groups", {
  method: "POST",
  data: { name: "项目讨论组", memberIds: [bob.id] },
  expected: 201,
});
const groupId = created.group.id;
let groupDetail = await call(alice, `/api/groups/${groupId}`);
assert.equal(groupDetail.group.members.length, 2);
const bobUsername = groupDetail.group.members.find(
  (member) => member.id === bob.id
).username;
await call(alice, `/api/groups/${groupId}`, {
  method: "POST",
  data: { body: `大家好，请 @${bobUsername} 看一下群公告` },
  expected: 201,
});
let bobGroups = await call(bob, "/api/groups");
assert.equal(bobGroups.groups[0].unread, 1);
groupDetail = await call(bob, `/api/groups/${groupId}`);
assert.equal(groupDetail.messages.length, 1);
const bobMentionNotice = await call(bob, "/api/friends");
assert.match(bobMentionNotice.notice.lastMessage, /提到了你/);
const updatedGroup = await call(alice, `/api/groups/${groupId}`, {
  method: "PATCH",
  data: { name: "项目讨论组·正式", announcement: "每周五 18:00 同步进度" },
});
assert.equal(updatedGroup.group.name, "项目讨论组·正式");
assert.equal(updatedGroup.group.announcement, "每周五 18:00 同步进度");
bobGroups = await call(bob, "/api/groups");
assert.equal(bobGroups.groups[0].announcement, "每周五 18:00 同步进度");
bobGroups = await call(bob, "/api/groups");
assert.equal(bobGroups.groups[0].unread, 0);
await call(bob, `/api/groups/${groupId}`, {
  method: "POST",
  data: { body: "收到，谢谢" },
  expected: 201,
});
await call(bob, `/api/groups/${groupId}`, { method: "DELETE" });
let aliceGroups = await call(alice, "/api/groups");
assert.equal(aliceGroups.groups.length, 1);
assert.equal(aliceGroups.groups[0].members.length, 1);
const aliceAfterLeave = await call(alice, "/api/friends");
assert.equal(aliceAfterLeave.notice.unread > 0, true);
const disbanded = await call(alice, `/api/groups/${groupId}`, {
  method: "DELETE",
});
assert.equal(disbanded.disbanded, true);
aliceGroups = await call(alice, "/api/groups");
assert.equal(aliceGroups.groups.length, 0);
const secondGroup = await call(alice, "/api/groups", {
  method: "POST",
  data: { name: "临时通知组", memberIds: [bob.id] },
  expected: 201,
});
await call(alice, `/api/groups/${secondGroup.group.id}`, {
  method: "DELETE",
});
const bobAfterGroup = await call(bob, "/api/friends");
assert.equal(
  bobAfterGroup.notice.unread > 0,
  true,
  "系统通知未写入：" + JSON.stringify(bobAfterGroup.notice)
);
const thirdGroup = await call(alice, "/api/groups", {
  method: "POST",
  data: { name: "群主转让测试", memberIds: [bob.id] },
  expected: 201,
});
const transferred = await call(alice, `/api/groups/${thirdGroup.group.id}`, {
  method: "PATCH",
  data: { ownerId: bob.id },
});
assert.equal(transferred.group.ownerId, bob.id);
const newOwnerUpdate = await call(bob, `/api/groups/${thirdGroup.group.id}`, {
  method: "PATCH",
  data: { announcement: "新群主发布公告" },
});
assert.equal(newOwnerUpdate.group.announcement, "新群主发布公告");
await call(bob, `/api/groups/${thirdGroup.group.id}`, {
  method: "DELETE",
});
pass("群聊支持改名、群公告、@ 提及通知、群主转让、退出与解散通知");

const exportResponse = await call(alice, "/api/workspace/export", {
  raw: true,
});
assert.match(
  exportResponse.headers.get("content-type") || "",
  /^application\/zip/
);
const zip = Buffer.from(await exportResponse.arrayBuffer());
assert.equal(zip.subarray(0, 4).toString("hex"), "504b0304");
const zipNames = [];
let zipOffset = 0;
let manifest = null;
while (zip.readUInt32LE(zipOffset) === 0x04034b50) {
  const size = zip.readUInt32LE(zipOffset + 18);
  const nameLength = zip.readUInt16LE(zipOffset + 26);
  const extraLength = zip.readUInt16LE(zipOffset + 28);
  const name = zip
    .subarray(zipOffset + 30, zipOffset + 30 + nameLength)
    .toString("utf8");
  const dataStart = zipOffset + 30 + nameLength + extraLength;
  zipNames.push(name);
  if (name === "导出清单.json")
    manifest = JSON.parse(
      zip.subarray(dataStart, dataStart + size).toString("utf8")
    );
  zipOffset = dataStart + size;
}
assert.equal(zip.readUInt32LE(zipOffset), 0x02014b50);
assert.ok(zipNames.includes("导出清单.json"));
assert.equal(manifest.app, "云合文档");
assert.equal(manifest.exportedBy.name, alice.name);
assert.ok(manifest.items.length >= 1);
pass("空间导出返回有效 ZIP，包含导出清单与可下载内容");

console.log(`新增功能 API 集成测试全部通过：${checks} 组`);
