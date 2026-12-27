import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { deflateSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { Document, Packer, Paragraph, TextRun } from "docx";

// 第 5 项：两步验证（TOTP + 恢复码）、附件全文检索（txt/docx/pdf）、SSO（OIDC 授权码流程）、审计后台（筛选/权限/CSV 导出）。
// 用法：node tests/security-audit-api.mjs http://127.0.0.1:8787
const base = new URL(
  process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787"
).origin;
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run only against a local server"
);
const run = "sec_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0,
    value = 0;
  const out = [];
  for (const char of input.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
function totp(secret, ms = Date.now()) {
  const counter = BigInt(Math.floor(ms / 1000 / 30));
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", base32Decode(secret))
    .update(buffer)
    .digest();
  const offset = digest[digest.length - 1] & 0xf;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}
const b64url = (value) =>
  Buffer.from(
    typeof value === "string" ? value : JSON.stringify(value)
  ).toString("base64url");

// 本地模拟 OIDC 身份提供方
const oidc = {
  requests: [],
  expectedSecret: "sso-secret-1",
  claims: null,
  userinfo: null,
};
const oidcServer = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/.well-known/openid-configuration") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: oidcIssuer,
          authorization_endpoint: oidcBase + "/oauth/authorize",
          token_endpoint: oidcBase + "/oauth/token",
          userinfo_endpoint: oidcBase + "/oauth/userinfo",
        })
      );
      return;
    }
    if (url.pathname === "/oauth/token") {
      const form = new URLSearchParams(raw);
      oidc.requests.push({
        type: "token",
        form: Object.fromEntries(form.entries()),
      });
      if (
        form.get("grant_type") !== "authorization_code" ||
        form.get("code") !== "good-code"
      ) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_grant" }));
        return;
      }
      if (
        form.get("client_id") !== "client-1" ||
        form.get("client_secret") !== oidc.expectedSecret
      ) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_client" }));
        return;
      }
      const payload = oidc.claims || {};
      const idToken =
        b64url({ alg: "RS256", typ: "JWT" }) +
        "." +
        b64url(payload) +
        ".signature";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          access_token: "access-token-1",
          token_type: "Bearer",
          id_token: idToken,
        })
      );
      return;
    }
    if (url.pathname === "/oauth/userinfo") {
      oidc.requests.push({ type: "userinfo", auth: req.headers.authorization });
      if (req.headers.authorization !== "Bearer access-token-1") {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(oidc.userinfo || {}));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
});
await new Promise((resolve) => oidcServer.listen(0, "127.0.0.1", resolve));
const oidcBase = "http://127.0.0.1:" + oidcServer.address().port;
const oidcIssuer = oidcBase;

async function call(path, { method = "GET", cookie, data } = {}, attempt = 1) {
  const headers = { origin: base };
  if (cookie) headers.cookie = cookie;
  let body;
  if (data !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(data);
  }
  let response;
  try {
    response = await fetch(base + path, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    if (attempt < 4 && error && error.name === "AbortError") {
      await sleep(350 * attempt);
      return call(path, { method, cookie, data }, attempt + 1);
    }
    throw error;
  }
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  const setCookies = response.headers.getSetCookie
    ? response.headers.getSetCookie()
    : [];
  const result = {
    status: response.status,
    body: parsed,
    text,
    headers: response.headers,
    cookie:
      setCookies
        .map((value) => value.split(";")[0])
        .find((value) => value.startsWith("yunhe_session=")) || "",
    rawCookies: setCookies,
  };
  if (attempt < 4 && result.status === 503 && /worker restarted/i.test(text)) {
    await sleep(350 * attempt);
    return call(path, { method, cookie, data }, attempt + 1);
  }
  return result;
}
const expect = (result, status, label) =>
  assert.equal(
    result.status,
    status,
    label +
      ": got " +
      result.status +
      " " +
      String(
        typeof result.body === "string"
          ? result.body
          : JSON.stringify(result.body)
      ).slice(0, 200)
  );

async function register(tag) {
  const email = run + "_" + tag + "@example.test";
  const result = await call("/api/auth/register", {
    method: "POST",
    data: { name: "安全验收-" + tag, email, password: "sec-pass-123456" },
  });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
}

async function upload(cookie, blob, name) {
  const form = new FormData();
  form.append("file", blob, name);
  const response = await fetch(base + "/api/files", {
    method: "POST",
    headers: { origin: base, cookie },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: response.status, body: parsed, text };
}

try {
  const owner = await register("owner");
  const member = await register("member");
  const viewer = await register("viewer");
  const other = await register("other");
  const inviteEditor = await call("/api/invites", {
    method: "POST",
    cookie: owner.cookie,
    data: { role: "editor" },
  });
  expect(inviteEditor, 201, "生成编辑邀请");
  expect(
    await call("/api/join", {
      method: "POST",
      cookie: member.cookie,
      data: { token: inviteEditor.body.token },
    }),
    200,
    "编辑成员加入"
  );
  const inviteViewer = await call("/api/invites", {
    method: "POST",
    cookie: owner.cookie,
    data: { role: "viewer" },
  });
  expect(inviteViewer, 201, "生成只读邀请");
  expect(
    await call("/api/join", {
      method: "POST",
      cookie: viewer.cookie,
      data: { token: inviteViewer.body.token },
    }),
    200,
    "只读成员加入"
  );

  // ---------- 两步验证 ----------
  const initial2fa = await call("/api/auth/2fa", { cookie: owner.cookie });
  expect(initial2fa, 200, "读取两步验证状态");
  assert.equal(initial2fa.body.enabled, false);
  expect(
    await call("/api/auth/2fa/setup", { method: "POST", cookie: other.cookie }),
    200,
    "其他用户可独立设置两步验证"
  ); // 仅验证独立，稍后清理其他用户
  const setup = await call("/api/auth/2fa/setup", {
    method: "POST",
    cookie: owner.cookie,
  });
  expect(setup, 200, "生成 TOTP 密钥");
  assert.match(setup.body.secret, /^[A-Z2-7]{32}$/);
  assert.ok(setup.body.otpauthUrl.startsWith("otpauth://totp/"));
  assert.ok(!setup.text.includes("sk-"), "setup 不包含敏感信息");
  const pending = await call("/api/auth/2fa", { cookie: owner.cookie });
  assert.equal(pending.body.enabled, false);
  assert.equal(pending.body.pending, true);
  expect(
    await call("/api/auth/2fa/enable", {
      method: "POST",
      cookie: owner.cookie,
      data: { code: "abc" },
    }),
    400,
    "非法验证码不能启用"
  );
  expect(
    await call("/api/auth/2fa/enable", {
      method: "POST",
      cookie: owner.cookie,
      data: {
        code: "000000" === totp(setup.body.secret) ? "111111" : "000000",
      },
    }),
    400,
    "错误验证码不能启用"
  );
  const enabled = await call("/api/auth/2fa/enable", {
    method: "POST",
    cookie: owner.cookie,
    data: { code: totp(setup.body.secret) },
  });
  expect(enabled, 200, "输入正确验证码启用两步验证");
  assert.equal(enabled.body.recoveryCodes.length, 8);
  const statusEnabled = await call("/api/auth/2fa", { cookie: owner.cookie });
  expect(statusEnabled, 200, "启用后读取状态");
  assert.equal(statusEnabled.body.enabled, true);
  assert.equal(statusEnabled.body.recoveryCodesLeft, 8);
  expect(
    await call("/api/auth/2fa/setup", { method: "POST", cookie: owner.cookie }),
    409,
    "已开启时不能重复生成密钥"
  );
  pass(
    "两步验证：生成密钥、校验验证码后启用，返回 8 个一次性恢复码，且不回传密钥"
  );

  const loginNoCode = await call("/api/auth/login", {
    method: "POST",
    data: { email: owner.email, password: "sec-pass-123456" },
  });
  expect(loginNoCode, 200, "两步验证登录第一步");
  assert.equal(loginNoCode.body.twoFactorRequired, true);
  assert.equal(loginNoCode.cookie, "", "缺少验证码时不应下发会话");
  expect(
    await call("/api/auth/login", {
      method: "POST",
      data: {
        email: owner.email,
        password: "sec-pass-123456",
        totpCode: "abcdef",
      },
    }),
    401,
    "错误格式验证码 401"
  );
  expect(
    await call("/api/auth/login", {
      method: "POST",
      data: {
        email: owner.email,
        password: "sec-pass-123456",
        totpCode: "000000" === totp(setup.body.secret) ? "111111" : "000000",
      },
    }),
    401,
    "错误验证码 401"
  );
  const loginWithTotp = await call("/api/auth/login", {
    method: "POST",
    data: {
      email: owner.email,
      password: "sec-pass-123456",
      totpCode: totp(setup.body.secret),
    },
  });
  expect(loginWithTotp, 200, "验证码登录");
  assert.equal(loginWithTotp.body.user.id, owner.id);
  assert.ok(loginWithTotp.cookie, "验证码正确后下发会话");
  const recoveryCode = enabled.body.recoveryCodes[0];
  const loginWithRecovery = await call("/api/auth/login", {
    method: "POST",
    data: { email: owner.email, password: "sec-pass-123456", recoveryCode },
  });
  expect(loginWithRecovery, 200, "恢复码登录");
  assert.ok(loginWithRecovery.cookie);
  expect(
    await call("/api/auth/login", {
      method: "POST",
      data: { email: owner.email, password: "sec-pass-123456", recoveryCode },
    }),
    401,
    "恢复码不能重复使用"
  );
  const afterRecovery = await call("/api/auth/2fa", {
    cookie: loginWithRecovery.cookie,
  });
  assert.equal(afterRecovery.body.recoveryCodesLeft, 7);
  expect(
    await call("/api/auth/2fa/disable", {
      method: "POST",
      cookie: owner.cookie,
      data: { password: "wrong-password", code: totp(setup.body.secret) },
    }),
    400,
    "错误密码不能关闭"
  );
  expect(
    await call("/api/auth/2fa/disable", {
      method: "POST",
      cookie: owner.cookie,
      data: { password: "sec-pass-123456", code: "abc" },
    }),
    400,
    "错误验证码不能关闭"
  );
  const disabled = await call("/api/auth/2fa/disable", {
    method: "POST",
    cookie: owner.cookie,
    data: { password: "sec-pass-123456", code: totp(setup.body.secret) },
  });
  expect(disabled, 200, "正确密码和验证码关闭两步验证");
  assert.equal(
    (await call("/api/auth/2fa", { cookie: owner.cookie })).body.enabled,
    false
  );
  expect(
    await call("/api/auth/login", {
      method: "POST",
      data: { email: owner.email, password: "sec-pass-123456" },
    }),
    200,
    "关闭后无需验证码登录"
  );
  pass(
    "两步验证登录：缺验证码返回 twoFactorRequired 且不发会话，通配验证码/恢复码可登录，恢复码一次性消耗，关闭需密码+验证码"
  );

  // ---------- 附件全文检索 ----------
  const txtUpload = await upload(
    owner.cookie,
    new Blob(["附件关键词：星际采购清单 2026 年度"], { type: "text/plain" }),
    "采购清单.txt"
  );
  expect(txtUpload, 201, "上传 txt 附件");
  const docxBuffer = await Packer.toBuffer(
    new Document({
      sections: [
        {
          children: [
            new Paragraph({
              children: [new TextRun("项目里程碑：深空探测器验收方案")],
            }),
          ],
        },
      ],
    })
  );
  const docxUpload = await upload(
    owner.cookie,
    new Blob([docxBuffer], {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }),
    "验收方案.docx"
  );
  expect(docxUpload, 201, "上传 docx 附件");
  const pdfContent = deflateSync(
    Buffer.from("BT /F1 12 Tf [(Deep) -15 (Space PDF Keyword)] TJ ET")
  );
  const pdfBytes = Buffer.concat([
    Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Length " +
        pdfContent.length +
        " /Filter /FlateDecode >>\nstream\n"
    ),
    pdfContent,
    Buffer.from("\nendstream\nendobj\n%%EOF"),
  ]);
  const pdfUpload = await upload(
    owner.cookie,
    new Blob([pdfBytes], { type: "application/pdf" }),
    "报告.pdf"
  );
  expect(pdfUpload, 201, "上传 pdf 附件");

  const txtSearch = await call(
    "/api/search?q=" + encodeURIComponent("星际采购清单"),
    { cookie: owner.cookie }
  );
  expect(txtSearch, 200, "搜索 txt 附件正文");
  const txtHit = txtSearch.body.results.find(
    (item) => item.id === txtUpload.body.id
  );
  assert.ok(txtHit, "txt 附件应被全文搜索命中");
  assert.match(txtHit.snippet, /星际采购清单/);
  assert.equal(txtHit.href, "/?file=" + txtUpload.body.id);
  assert.equal(txtHit.location, "附件正文");
  const docxSearch = await call(
    "/api/search?q=" + encodeURIComponent("深空探测器"),
    { cookie: owner.cookie }
  );
  expect(docxSearch, 200, "搜索 docx 附件正文");
  assert.ok(
    docxSearch.body.results.some((item) => item.id === docxUpload.body.id),
    "docx 附件应被全文搜索命中"
  );
  const pdfSearch = await call(
    "/api/search?q=" + encodeURIComponent("PDF Keyword"),
    { cookie: owner.cookie }
  );
  expect(pdfSearch, 200, "搜索 pdf 附件正文");
  assert.ok(
    pdfSearch.body.results.some((item) => item.id === pdfUpload.body.id),
    "pdf 附件应被全文搜索命中"
  );
  const noHit = await call(
    "/api/search?q=" + encodeURIComponent("完全不存在的附件关键词zzz"),
    { cookie: owner.cookie }
  );
  expect(noHit, 200, "无结果搜索");
  assert.equal(noHit.body.results.length, 0);
  pass(
    "附件全文检索：txt/docx/pdf 上传时提取正文，/api/search 可按正文命中并返回预览链接与摘要片段"
  );

  // ---------- 审计事件补齐：分享链接、AI 设置、文件上传 ----------
  const doc = await call("/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    data: { name: "审计测试文档 " + run, template: "blank" },
  });
  expect(doc, 201, "创建文档");
  const share = await call("/api/files/" + doc.body.id + "/share-links", {
    method: "POST",
    cookie: owner.cookie,
    data: { role: "viewer" },
  });
  expect(share, 201, "创建分享链接");
  expect(
    await call("/api/ai/settings", {
      method: "PUT",
      cookie: owner.cookie,
      data: {
        baseUrl: "https://api.example.com/v1",
        model: "audit-model",
        apiKey: "sk-audit-secret-1234",
      },
    }),
    200,
    "更新 AI 设置"
  );

  // ---------- SSO（OIDC）配置与登录 ----------
  const ownerSpaceId = (await call("/api/state", { cookie: owner.cookie })).body
    .workspace.id;
  const ssoInitial = await call(
    "/api/sso/config?spaceId=" + encodeURIComponent(ownerSpaceId),
    { cookie: member.cookie }
  );
  expect(ssoInitial, 200, "成员读取 SSO 配置");
  assert.equal(ssoInitial.body.configured, false);
  assert.equal(ssoInitial.body.canManage, false);
  expect(
    await call("/api/sso/config", {
      method: "PUT",
      cookie: member.cookie,
      data: {
        issuer: oidcIssuer,
        clientId: "client-1",
        clientSecret: "sso-secret-1",
        emailDomain: "example.test",
        spaceId: ownerSpaceId,
      },
    }),
    403,
    "非管理员不能配置 SSO"
  );
  expect(
    await call("/api/sso/config", {
      method: "PUT",
      cookie: owner.cookie,
      data: {
        issuer: "not a url",
        clientId: "client-1",
        clientSecret: "sso-secret-1",
        emailDomain: "example.test",
      },
    }),
    400,
    "非法 Issuer"
  );
  expect(
    await call("/api/sso/config", {
      method: "PUT",
      cookie: owner.cookie,
      data: {
        issuer: oidcIssuer,
        clientId: "client-1",
        clientSecret: "sso-secret-1",
        emailDomain: "bad domain",
      },
    }),
    400,
    "非法邮箱域名"
  );
  const ssoSaved = await call("/api/sso/config", {
    method: "PUT",
    cookie: owner.cookie,
    data: {
      issuer: oidcIssuer,
      clientId: "client-1",
      clientSecret: "sso-secret-1",
      emailDomain: "example.test",
      defaultRole: "editor",
    },
  });
  expect(ssoSaved, 200, "管理员配置 SSO");
  assert.equal(ssoSaved.body.configured, true);
  assert.ok(
    !ssoSaved.text.includes("sso-secret-1"),
    "SSO 配置响应不回传 Client Secret"
  );
  // 留空 Client Secret 再次保存：应复用已加密存储的 Secret
  const ssoResaved = await call("/api/sso/config", {
    method: "PUT",
    cookie: owner.cookie,
    data: {
      issuer: oidcIssuer,
      clientId: "client-1",
      emailDomain: "example.test",
      defaultRole: "editor",
    },
  });
  expect(ssoResaved, 200, "留空 Secret 再次保存 SSO");
  assert.equal(ssoResaved.body.hasClientSecret, true);

  const ssoUnknown = await call(
    "/api/auth/sso/start?email=nobody@unknown.test"
  );
  expect(ssoUnknown, 302, "未知域名 SSO 发起");
  assert.match(
    ssoUnknown.headers.get("location") || "",
    /^\/login\?sso_error=/
  );
  const ownerState = await call("/api/state", { cookie: owner.cookie });
  expect(ownerState, 200, "读取工作空间状态");
  const workspaceId = ownerState.body.workspace.id;

  async function startSso(email, returnTo) {
    const started = await call(
      "/api/auth/sso/start?email=" +
        encodeURIComponent(email) +
        (returnTo ? "&return_to=" + encodeURIComponent(returnTo) : "")
    );
    expect(started, 302, "发起 SSO 登录");
    const location = new URL(started.headers.get("location"));
    assert.equal(location.origin, oidcBase);
    assert.equal(location.pathname, "/oauth/authorize");
    assert.equal(location.searchParams.get("client_id"), "client-1");
    assert.equal(location.searchParams.get("response_type"), "code");
    assert.equal(
      location.searchParams.get("redirect_uri"),
      base + "/api/auth/sso/callback"
    );
    assert.equal(location.searchParams.get("scope"), "openid email profile");
    const state = location.searchParams.get("state");
    const nonce = location.searchParams.get("nonce");
    assert.ok(state && nonce);
    const stateCookie =
      started.rawCookies
        .map((value) => value.split(";")[0])
        .find((value) => value.startsWith("yunhe_sso_state=")) || "";
    assert.equal(stateCookie, "yunhe_sso_state=" + encodeURIComponent(state));
    return { state, nonce, stateCookie };
  }
  async function ssoCallback(state, stateCookie, code = "good-code") {
    return call(
      "/api/auth/sso/callback?code=" +
        encodeURIComponent(code) +
        "&state=" +
        encodeURIComponent(state),
      { cookie: stateCookie }
    );
  }

  // 新用户首次 SSO 登录：自动创建账号并以默认角色加入工作空间
  const newEmail = "sso_new_" + run + "@example.test";
  const flowNew = await startSso(newEmail, "/settings/audit");
  oidc.expectedSecret = "sso-secret-1";
  oidc.claims = {
    iss: oidcIssuer,
    aud: "client-1",
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: flowNew.nonce,
    email: newEmail,
    name: "SSO 新同事",
    sub: "sso-sub-1",
  };
  oidc.userinfo = { sub: "sso-sub-1", email: newEmail, name: "SSO 新同事" };
  const callbackNew = await ssoCallback(flowNew.state, flowNew.stateCookie);
  expect(callbackNew, 302, "SSO 回调");
  assert.equal(callbackNew.headers.get("location"), "/settings/audit");
  assert.ok(callbackNew.cookie, "SSO 回调应下发会话 Cookie");
  const tokenRequests = oidc.requests.filter((item) => item.type === "token");
  assert.equal(
    tokenRequests.at(-1).form.client_secret,
    "sso-secret-1",
    "令牌交换使用解密后的原始 Client Secret"
  );
  assert.equal(tokenRequests.at(-1).form.grant_type, "authorization_code");
  assert.equal(
    tokenRequests.at(-1).form.redirect_uri,
    base + "/api/auth/sso/callback"
  );
  const newMe = await call("/api/auth/me", { cookie: callbackNew.cookie });
  expect(newMe, 200, "SSO 新用户读取账号");
  assert.equal(newMe.body.user.email, newEmail);
  assert.equal(newMe.body.user.name, "SSO 新同事");
  const newState = await call(
    "/api/state?spaceId=" + encodeURIComponent(workspaceId),
    { cookie: callbackNew.cookie }
  );
  expect(newState, 200, "SSO 新用户读取空间");
  assert.equal(
    newState.body.workspace.id,
    workspaceId,
    "SSO 新用户应自动加入配置 SSO 的工作空间"
  );
  assert.equal(newState.body.workspace.role, "editor");
  assert.ok(
    newState.body.members.some(
      (item) => item.email === newEmail && item.role === "editor"
    ),
    "成员列表应出现新用户"
  );
  pass(
    "SSO 首次登录：按邮箱域名发现 OIDC 配置，授权码换令牌（Client Secret 解密复用），自动创建账号并以默认角色加入工作空间"
  );

  // 已有成员通过 SSO 登录：复用原账号并切换活动工作空间
  const flowMember = await startSso(member.email);
  oidc.claims = {
    iss: oidcIssuer,
    aud: "client-1",
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: flowMember.nonce,
    email: member.email,
    name: "安全验收-member",
    sub: "sso-sub-member",
  };
  oidc.userinfo = {
    sub: "sso-sub-member",
    email: member.email,
    name: "安全验收-member",
  };
  const callbackMember = await ssoCallback(
    flowMember.state,
    flowMember.stateCookie
  );
  expect(callbackMember, 302, "已有成员 SSO 回调");
  assert.equal(
    callbackMember.headers.get("location"),
    "/spaces/" + workspaceId
  );
  const memberMe = await call("/api/auth/me", {
    cookie: callbackMember.cookie,
  });
  assert.equal(memberMe.body.user.id, member.id, "已有账号邮箱应复用原用户");
  const memberState = await call(
    "/api/state?spaceId=" + encodeURIComponent(workspaceId),
    { cookie: callbackMember.cookie }
  );
  assert.equal(memberState.body.workspace.id, workspaceId);

  // 重放与 cookie 绑定校验
  const replay = await ssoCallback(flowMember.state, flowMember.stateCookie);
  expect(replay, 302, "重复使用 state 回调");
  assert.match(replay.headers.get("location") || "", /^\/login\?sso_error=/);
  const flowBadCookie = await startSso(member.email);
  const badCookie = await ssoCallback(
    flowBadCookie.state,
    "yunhe_sso_state=wrong-state"
  );
  expect(badCookie, 302, "state 与 Cookie 不匹配");
  assert.match(badCookie.headers.get("location") || "", /^\/login\?sso_error=/);
  const badNonceFlow = await startSso(member.email);
  oidc.claims = {
    iss: oidcIssuer,
    aud: "client-1",
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce: "wrong-nonce",
    email: member.email,
    sub: "sso-sub-member",
  };
  const badNonce = await ssoCallback(
    badNonceFlow.state,
    badNonceFlow.stateCookie
  );
  expect(badNonce, 302, "nonce 不匹配");
  assert.match(badNonce.headers.get("location") || "", /^\/login\?sso_error=/);
  pass(
    "SSO 已有账号登录复用原用户，state 一次性使用并与浏览器 Cookie 绑定，nonce 校验生效"
  );

  // ---------- 审计后台 ----------
  expect(
    await call("/api/audit?spaceId=" + encodeURIComponent(ownerSpaceId), {
      cookie: member.cookie,
    }),
    403,
    "编辑成员不能查看审计日志"
  );
  expect(
    await call("/api/audit?spaceId=" + encodeURIComponent(ownerSpaceId), {
      cookie: viewer.cookie,
    }),
    403,
    "只读成员不能查看审计日志"
  );
  expect(
    await call(
      "/api/audit/export?spaceId=" + encodeURIComponent(ownerSpaceId),
      { cookie: member.cookie }
    ),
    403,
    "非管理员不能导出审计日志"
  );
  const otherAudit = await call("/api/audit", { cookie: other.cookie });
  expect(otherAudit, 200, "其他空间管理员读取自己的审计日志");
  assert.ok(
    !otherAudit.body.items.some((item) => item.email === owner.email),
    "审计日志按工作空间隔离"
  );

  // 成员退出登录 -> 审计出现退出登录事件
  const memberLogin = await call("/api/auth/login", {
    method: "POST",
    data: { email: member.email, password: "sec-pass-123456" },
  });
  expect(memberLogin, 200, "成员密码登录");
  expect(
    await call("/api/auth/logout", {
      method: "POST",
      cookie: memberLogin.cookie,
    }),
    200,
    "成员退出登录"
  );

  const audit = await call("/api/audit?days=7&pageSize=100", {
    cookie: owner.cookie,
  });
  expect(audit, 200, "管理员读取审计日志");
  assert.equal(audit.body.workspaceName, ownerState.body.workspace.name);
  const actions = audit.body.items.map((item) => item.action);
  for (const expected of [
    "启用两步验证",
    "关闭两步验证",
    "SSO 登录",
    "更新 SSO 配置",
    "创建了分享链接",
    "更新了 AI 设置",
    "上传了文件",
    "退出登录",
    "密码登录",
    "登录失败",
  ]) {
    assert.ok(
      actions.includes(expected),
      "审计日志应包含动作：" + expected + "；实际：" + actions.join(", ")
    );
  }
  assert.ok(audit.body.stats.securityCount >= 4, "应统计安全事件数量");
  assert.ok(
    audit.body.stats.byCategory.auth >= 3 &&
      audit.body.stats.byCategory.file >= 3
  );
  const ssoItem = audit.body.items.find((item) => item.action === "SSO 登录");
  assert.equal(ssoItem.source, "security");
  assert.equal(ssoItem.category, "auth");
  assert.ok(ssoItem.email.includes("@example.test"));
  const authOnly = await call("/api/audit?days=7&category=auth&pageSize=100", {
    cookie: owner.cookie,
  });
  expect(authOnly, 200, "按分类筛选审计");
  assert.ok(authOnly.body.items.length > 0);
  assert.ok(authOnly.body.items.every((item) => item.category === "auth"));
  const keyword = await call(
    "/api/audit?days=7&q=" + encodeURIComponent("两步验证"),
    { cookie: owner.cookie }
  );
  expect(keyword, 200, "按关键词搜索审计");
  assert.ok(keyword.body.items.length >= 2);
  assert.ok(
    keyword.body.items.every((item) =>
      (item.actor + item.action + item.target + item.email).includes("两步验证")
    )
  );
  const deniedRange = await call("/api/audit?days=abc&page=999", {
    cookie: owner.cookie,
  });
  expect(deniedRange, 200, "非法参数自动收敛");
  assert.equal(deniedRange.body.days, 30);
  const exportResponse = await fetch(
    base + "/api/audit/export?days=7&category=auth",
    {
      headers: { cookie: owner.cookie },
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    }
  );
  assert.equal(exportResponse.status, 200, "导出审计 CSV");
  assert.match(
    String(exportResponse.headers.get("content-type") || ""),
    /text\/csv/
  );
  assert.match(
    String(exportResponse.headers.get("content-disposition") || ""),
    /attachment; filename="audit-\d{8}\.csv"/
  );
  const exportedBytes = Buffer.from(await exportResponse.arrayBuffer());
  assert.deepEqual(
    [...exportedBytes.subarray(0, 3)],
    [0xef, 0xbb, 0xbf],
    "CSV 导出带 UTF-8 BOM"
  );
  const exportedText = exportedBytes.toString("utf8").replace(/^\uFEFF/, "");
  assert.match(exportedText, /时间,成员,邮箱,来源,分类,动作,对象,IP/);
  assert.match(exportedText, /启用两步验证/);
  assert.match(exportedText, /SSO 登录/);
  assert.doesNotMatch(
    exportedText,
    /创建了分享链接/,
    "按分类导出的 CSV 只包含该分类"
  );
  pass(
    "审计后台：仅空间管理员可读/导出，合并协作动态与安全事件，支持分类/关键词/时间筛选与分页，CSV 带 BOM 并遵循筛选条件"
  );

  // 清理 SSO 配置
  const clearedSso = await call("/api/sso/config", {
    method: "DELETE",
    cookie: owner.cookie,
  });
  expect(clearedSso, 200, "清除 SSO 配置");
  assert.equal(
    (await call("/api/sso/config", { cookie: owner.cookie })).body.configured,
    false
  );
  await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: { clear: true },
  });
  for (const fileId of [
    doc.body.id,
    txtUpload.body.id,
    docxUpload.body.id,
    pdfUpload.body.id,
  ]) {
    await call("/api/files/" + fileId, {
      method: "PATCH",
      cookie: owner.cookie,
      data: { trashed: true },
    });
    await call("/api/files/" + fileId, {
      method: "DELETE",
      cookie: owner.cookie,
    });
  }
  console.log(
    "\n安全审计 / 两步验证 / SSO / 附件检索 API 集成测试全部通过：" +
      checks +
      " 组"
  );
} finally {
  oidcServer.close();
}
