import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";

// 本地账号注册 / 登录 / 会话：针对本地生产 Worker 运行。
// 用法：node tests/auth-api.mjs http://127.0.0.1:<worker-port>
const address = new URL(
  process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787"
);
assert.equal(address.protocol, "http:");
assert.ok(
  ["127.0.0.1", "localhost"].includes(address.hostname),
  "Run only against a local Worker"
);
const base = address.origin;
const run = "auth_qa_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);

async function rawRequest(
  path,
  { method = "GET", data, cookie, origin = base } = {}
) {
  const headers = { connection: "close" };
  if (cookie) headers.cookie = cookie;
  if (method !== "GET" && origin) headers.origin = origin;
  if (data !== undefined) headers["content-type"] = "application/json";
  const payload =
    data !== undefined ? Buffer.from(JSON.stringify(data)) : undefined;
  if (payload) headers["content-length"] = String(payload.length);
  return new Promise((resolve, reject) => {
    const req = http.request(
      base + path,
      { method, headers, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            raw: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          })
        );
        res.on("error", reject);
      }
    );
    req.setTimeout(30000, () =>
      req.destroy(new Error("Timeout: " + method + " " + path))
    );
    req.on("error", reject);
    req.end(payload);
  });
}
async function request(path, options = {}, attempt = 1) {
  try {
    const result = await rawRequest(path, options);
    if (result.status === 503 && /worker restarted/i.test(result.text)) {
      const failure = new Error("worker restarted");
      failure.code = "ESTALE";
      throw failure;
    }
    try {
      result.body = JSON.parse(result.text);
    } catch {
      result.body = result.text;
    }
    const setCookies = result.raw["set-cookie"] ?? [];
    result.cookies = setCookies;
    result.cookie =
      setCookies
        .map((value) => value.split(";")[0])
        .find((value) => value.startsWith("yunhe_session=")) || "";
    return result;
  } catch (error) {
    const retryable =
      error &&
      (error.code === "ETIMEDOUT" ||
        error.code === "ECONNRESET" ||
        error.code === "ESTALE" ||
        /Timeout/.test(error.message || ""));
    if (!retryable || attempt >= 3) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    return request(path, options, attempt + 1);
  }
}
const expect = (result, status, label) =>
  assert.equal(
    result.status,
    status,
    label + ": got " + result.status + " " + result.text.slice(0, 200)
  );
const currentUser = async (cookie) =>
  (await request("/api/auth/me", { cookie })).body.user;

const email = run + "_alice@example.test";
const password = "alice-pass-123";

const anonymous = await request("/api/auth/me");
expect(anonymous, 200, "匿名读取账号信息");
assert.equal(anonymous.body.user, null);
pass("未登录时 /api/auth/me 返回 null");

const badOrigin = await request("/api/auth/register", {
  method: "POST",
  data: { name: "A", email, password },
  origin: null,
});
assert.equal(badOrigin.status, 403, "缺失 Origin 必须被拒绝");
const weak = await request("/api/auth/register", {
  method: "POST",
  data: { name: "A", email, password: "short" },
});
assert.equal(weak.status, 400);
const badEmail = await request("/api/auth/register", {
  method: "POST",
  data: { name: "A", email: "not-an-email", password },
});
assert.equal(badEmail.status, 400);
pass("注册会校验来源、邮箱格式与密码长度");

const registered = await request("/api/auth/register", {
  method: "POST",
  data: { name: "测试同学", email, password },
});
expect(registered, 201, "注册");
assert.equal(registered.body.user.email, email);
assert.ok(registered.cookie, "注册后必须种下会话 cookie");
const cookieValue = registered.cookies.find((value) =>
  value.startsWith("yunhe_session=")
);
assert.match(cookieValue, /HttpOnly/i);
assert.match(cookieValue, /SameSite=Lax/i);
const aliceCookie = registered.cookie;
pass("注册成功后返回账号信息并种下 HttpOnly 会话 cookie");

const aliceState = await request("/api/state", { cookie: aliceCookie });
expect(aliceState, 200, "会话访问 /api/state");
assert.equal(aliceState.body.user.email, email);
assert.ok(aliceState.body.workspace.id, "自动创建个人空间");
pass("会话可以直接访问业务接口并自动创建个人空间");

const sameEmail = await request("/api/auth/register", {
  method: "POST",
  data: { name: "同邮箱第二个账号", email, password: "second-pass-456" },
});
expect(sameEmail, 201, "同一邮箱可以注册不同账号");
assert.equal(sameEmail.body.user.email, email);
assert.notEqual(sameEmail.body.user.username, registered.body.user.username);
const duplicateUsername = await request("/api/auth/register", {
  method: "POST",
  data: {
    name: "重复账号",
    username: registered.body.user.username,
    email: run + "_other@example.test",
    password,
  },
});
assert.equal(duplicateUsername.status, 409);
pass("同一邮箱允许创建多个账号，但唯一账号名不能重复");

const wrong = await request("/api/auth/login", {
  method: "POST",
  data: { email, password: "wrong-password-1" },
});
assert.equal(wrong.status, 401);
const loggedIn = await request("/api/auth/login", {
  method: "POST",
  data: { email: email.toUpperCase(), password },
});
expect(loggedIn, 200, "登录（邮箱大小写不敏感）");
assert.ok(loggedIn.cookie);
const aliceCookie2 = loggedIn.cookie;
pass("密码错误返回 401，正确密码可以登录且邮箱大小写不敏感");

const created = await request("/api/documents", {
  method: "POST",
  cookie: aliceCookie2,
  data: { name: "Alice 的文档", template: "blank" },
});
expect(created, 201, "登录后创建文档");

const bobEmail = run + "_bob@example.test";
const bob = await request("/api/auth/register", {
  method: "POST",
  data: { name: "另一位同学", email: bobEmail, password: "bob-pass-1234" },
});
expect(bob, 201, "注册第二个账号");
const bobState = await request("/api/state", { cookie: bob.cookie });
assert.notEqual(
  bobState.body.workspace.id,
  aliceState.body.workspace.id,
  "两个账号应各自拥有空间"
);
const bobReadsAlice = await request("/api/documents/" + created.body.id, {
  cookie: bob.cookie,
});
assert.equal(bobReadsAlice.status, 404, "不同账号之间不能互相读取文档");
pass("不同账号空间互相隔离");

const loggedOut = await request("/api/auth/logout", {
  method: "POST",
  cookie: aliceCookie2,
});
expect(loggedOut, 200, "退出登录");
const afterLogout = await request("/api/state", { cookie: aliceCookie2 });
assert.equal(afterLogout.status, 401, "退出后旧 cookie 必须失效");
const afterLogoutMe = await request("/api/auth/me", { cookie: aliceCookie2 });
assert.equal(afterLogoutMe.body.user, null);
pass("退出登录会让当前会话失效");

assert.ok(await currentUser(aliceCookie), "另一个未退出的会话仍然有效");
pass("多个会话互不影响");

const meAgain = await request("/api/auth/me", { cookie: aliceCookie });
assert.equal(meAgain.body.user.email, email);
pass("会话 cookie 可以反复使用");

const secondDevice = await request("/api/auth/login", {
  method: "POST",
  data: { email, password },
});
expect(secondDevice, 200, "第二台设备登录");
const revokeOthers = await request("/api/auth/sessions/revoke-others", {
  method: "POST",
  cookie: aliceCookie,
});
expect(revokeOthers, 200, "退出其他设备");
assert.equal(
  (await request("/api/state", { cookie: secondDevice.cookie })).status,
  401,
  "其他设备会话必须失效"
);
assert.equal(
  (await request("/api/state", { cookie: aliceCookie })).status,
  200,
  "当前设备会话应保持有效"
);
pass("一键退出其他设备仅吊销其他会话");

const thirdDevice = await request("/api/auth/login", {
  method: "POST",
  data: { email, password },
});
expect(thirdDevice, 200, "第三台设备登录");
const newPassword = "alice-new-pass-456";
const changed = await request("/api/auth/password", {
  method: "POST",
  cookie: aliceCookie,
  data: { currentPassword: password, newPassword },
});
expect(changed, 200, "修改密码");
assert.ok(
  changed.cookie && changed.cookie !== aliceCookie,
  "修改密码必须轮换下发新会话 Cookie"
);
assert.equal(
  (await request("/api/state", { cookie: aliceCookie })).status,
  401,
  "改密前的当前旧 Cookie 必须立即失效"
);
assert.equal(
  (await request("/api/state", { cookie: thirdDevice.cookie })).status,
  401,
  "改密前的其他设备 Cookie 必须立即失效"
);
assert.equal(
  (await request("/api/state", { cookie: changed.cookie })).status,
  200,
  "改密后的新会话 Cookie 必须有效"
);
assert.equal(
  (
    await request("/api/auth/login", {
      method: "POST",
      data: { email, password },
    })
  ).status,
  401,
  "旧密码不可再登录"
);
expect(
  await request("/api/auth/login", {
    method: "POST",
    data: { email, password: newPassword },
  }),
  200,
  "新密码登录"
);
pass("修改密码轮换当前会话并吊销全部旧设备会话");

console.log("\n本地账号 API 集成测试全部通过：" + checks + " 组");
