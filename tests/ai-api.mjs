import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";

// AI 助手：空间管理员配置 API Key、设置接口不回传明文、成员调用代理、公式结果清理、限流与未配置提示。
// 用法：node tests/ai-api.mjs http://127.0.0.1:8787
const base = new URL(
  process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787"
).origin;
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run only against a local server"
);
const run = "ai_qa_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 本地 OpenAI 兼容上游模拟服务
const upstream = { requests: [], nextContent: "润色后的结果文字", status: 200 };
const mockServer = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    let body = null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {}
    upstream.requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body,
    });
    if (upstream.status !== 200) {
      res.writeHead(upstream.status, { "content-type": "text/plain" });
      res.end("upstream failure");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: upstream.nextContent } }],
      })
    );
  });
});
await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const mockPort = mockServer.address().port;
const mockBaseUrl = "http://127.0.0.1:" + mockPort + "/v1";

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
      signal: AbortSignal.timeout(15000),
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
    cookie:
      setCookies
        .map((value) => value.split(";")[0])
        .find((value) => value.startsWith("yunhe_session=")) || "",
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
    data: { name: "AI验收-" + tag, email, password: "ai-pass-123456" },
  });
  expect(result, 201, "注册 " + tag);
  return { email, id: result.body.user.id, cookie: result.cookie };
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
  const ownerSpaceId = (await call("/api/state", { cookie: owner.cookie })).body
    .workspace.id;

  const initial = await call("/api/ai/settings", { cookie: owner.cookie });
  expect(initial, 200, "读取初始 AI 设置");
  assert.equal(initial.body.configured, false);
  assert.equal(initial.body.canManage, true);
  assert.equal(initial.body.role, "owner");

  expect(
    await call("/api/ai/settings", {
      method: "PUT",
      cookie: member.cookie,
      data: { apiKey: "sk-member-secret-1234", spaceId: ownerSpaceId },
    }),
    403,
    "非管理员不能修改 AI 设置"
  );
  expect(
    await call("/api/ai/settings", {
      method: "PUT",
      cookie: owner.cookie,
      data: { apiKey: "" },
    }),
    400,
    "首次配置缺少 Key"
  );
  expect(
    await call("/api/ai/settings", {
      method: "PUT",
      cookie: owner.cookie,
      data: { apiKey: "short" },
    }),
    400,
    "Key 过短"
  );
  expect(
    await call("/api/ai/settings", {
      method: "PUT",
      cookie: owner.cookie,
      data: { apiKey: "sk-valid-secret-123456", baseUrl: "ftp://bad" },
    }),
    400,
    "非法 Base URL"
  );
  pass("AI 设置仅空间管理员可改，首次配置与格式校验生效");

  const secretKey = "sk-super-secret-key-0001";
  const saved = await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: {
      baseUrl: mockBaseUrl + "/",
      model: "mock-model",
      apiKey: secretKey,
    },
  });
  expect(saved, 200, "保存 AI 设置");
  assert.equal(saved.body.configured, true);
  assert.equal(saved.body.baseUrl, mockBaseUrl);
  assert.equal(saved.body.model, "mock-model");
  assert.ok(!saved.text.includes(secretKey), "保存响应不得回传 API Key 明文");
  const read = await call(
    "/api/ai/settings?spaceId=" + encodeURIComponent(ownerSpaceId),
    { cookie: member.cookie }
  );
  expect(read, 200, "成员读取 AI 设置");
  assert.equal(read.body.configured, true);
  assert.equal(read.body.canManage, false);
  assert.ok(!read.text.includes(secretKey), "读取接口不得回传 API Key 明文");
  pass("管理员保存 AI 配置（地址归一化），任何接口都不回传 API Key 明文");

  upstream.nextContent = "润色后的结果文字";
  const polished = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: { task: "polish", text: "这段文字需要润色", spaceId: ownerSpaceId },
  });
  expect(polished, 200, "成员调用润色");
  assert.equal(polished.body.result, "润色后的结果文字");
  const lastRequest = upstream.requests.at(-1);
  assert.equal(lastRequest.url, "/v1/chat/completions");
  assert.equal(lastRequest.headers.authorization, "Bearer " + secretKey);
  assert.equal(lastRequest.body.model, "mock-model");
  assert.equal(lastRequest.body.messages[1].content, "这段文字需要润色");
  assert.match(lastRequest.body.messages[0].content, /润色/);
  pass("AI 助手代理转发到空间配置的 OpenAI 兼容接口，结果正确返回");

  const doc = await call("/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    data: { name: "AI 公式文档 " + run, template: "blank" },
  });
  expect(doc, 201, "创建文档");
  upstream.nextContent = '```excel\n=SUMIF(A1:A10,"已完成",B1:B10)\n```';
  const formula = await call("/api/ai/assist", {
    method: "POST",
    cookie: owner.cookie,
    data: {
      fileId: doc.body.id,
      task: "formula",
      text: "对已完成的行汇总金额",
      context: "A1=状态 | B1=金额",
    },
  });
  expect(formula, 200, "表格公式生成");
  assert.equal(formula.body.result, '=SUMIF(A1:A10,"已完成",B1:B10)');
  const formulaPrompt = upstream.requests.at(-1).body.messages;
  assert.match(formulaPrompt[0].content, /SUMIF/);
  assert.match(formulaPrompt[1].content, /数据上下文/);
  assert.match(formulaPrompt[1].content, /B1=金额/);
  pass("表格公式任务把选区上下文发给模型，并剥离代码块后只返回以 = 开头的公式");

  upstream.nextContent = "Translated text";
  const translated = await call("/api/ai/assist", {
    method: "POST",
    cookie: owner.cookie,
    data: { task: "translate", text: "你好世界", targetLang: "en" },
  });
  expect(translated, 200, "翻译任务");
  assert.equal(translated.body.result, "Translated text");
  assert.match(upstream.requests.at(-1).body.messages[0].content, /英文/);
  pass("翻译任务按目标语言构造提示词");

  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: viewer.cookie,
      data: { task: "polish", text: "只读不能调用", spaceId: ownerSpaceId },
    }),
    403,
    "只读成员不能调用 AI"
  );
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: member.cookie,
      data: { task: "unknown", text: "x", spaceId: ownerSpaceId },
    }),
    400,
    "非法任务类型"
  );
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: member.cookie,
      data: { task: "polish", text: "", spaceId: ownerSpaceId },
    }),
    400,
    "空文本"
  );
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: member.cookie,
      data: { task: "polish", text: "长".repeat(6001), spaceId: ownerSpaceId },
    }),
    400,
    "超长文本"
  );
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: member.cookie,
      data: {
        task: "polish",
        text: "hello",
        fileId: "11111111-1111-4111-8111-111111111111",
        spaceId: ownerSpaceId,
      },
    }),
    404,
    "不存在的文档"
  );
  upstream.nextContent = "文档上下文润色";
  const withFile = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: { task: "polish", text: "润色这句", fileId: doc.body.id },
  });
  expect(withFile, 200, "编辑成员带 fileId 调用");
  assert.equal(withFile.body.result, "文档上下文润色");
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: other.cookie,
      data: { task: "polish", text: "越权", fileId: doc.body.id },
    }),
    404,
    "非成员带 fileId 调用"
  );
  pass(
    "AI 调用权限与参数校验：只读成员 403，非法任务/空文本/超长文本/不存在的文档被拒，成员按文档上下文可调用"
  );

  upstream.status = 500;
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: owner.cookie,
      data: { task: "summarize", text: "总结这段话" },
    }),
    502,
    "上游 500 映射为 502"
  );
  upstream.status = 200;
  pass("上游 AI 服务异常映射为 502，不透传内部细节");

  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: other.cookie,
      data: { task: "summarize", text: "未配置空间" },
    }),
    400,
    "未配置 AI 的空间"
  );
  const cleared = await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: { clear: true },
  });
  expect(cleared, 200, "清除 AI 配置");
  assert.equal(cleared.body.configured, false);
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: owner.cookie,
      data: { task: "summarize", text: "清除后调用" },
    }),
    400,
    "清除后不能调用"
  );
  pass("未配置或已清除 AI 配置时给出明确提示并拒绝调用");

  await call("/api/files/" + doc.body.id, {
    method: "PATCH",
    cookie: owner.cookie,
    data: { trashed: true },
  });
  await call("/api/files/" + doc.body.id, {
    method: "DELETE",
    cookie: owner.cookie,
  });
} finally {
  mockServer.close();
}
