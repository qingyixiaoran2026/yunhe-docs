import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";

// AI 增强：密钥加密后复用（再保存不含 Key 不损坏）、流式输出、用量统计（仅管理员）、按文档开关 AI。
// 用法：node tests/ai-enhanced-api.mjs http://127.0.0.1:8787
const base = new URL(
  process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787"
).origin;
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run only against a local server"
);
const run = "ai_enh_" + Date.now() + "_" + randomUUID().slice(0, 8);
let checks = 0;
const pass = (name) => console.log("PASS " + ++checks + ": " + name);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const upstream = {
  requests: [],
  nextContent: "增强测试结果",
  status: 200,
  streamChunks: ["流式", "输出", "结果"],
};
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
    if (body && body.stream === true) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      });
      for (const piece of upstream.streamChunks) {
        res.write(
          "data: " +
            JSON.stringify({ choices: [{ delta: { content: piece } }] }) +
            "\n\n"
        );
      }
      res.write("data: [DONE]\n\n");
      res.end();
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
const mockBaseUrl = "http://127.0.0.1:" + mockServer.address().port + "/v1";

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
    data: { name: "增强验收-" + tag, email, password: "ai-pass-123456" },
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

  const secretKey = "sk-encrypted-secret-key-777";
  const saved = await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: {
      baseUrl: mockBaseUrl,
      model: "mock-stream-model",
      apiKey: secretKey,
    },
  });
  expect(saved, 200, "保存 AI 设置");
  assert.equal(saved.body.keyEncrypted, true);
  assert.ok(!saved.text.includes(secretKey), "保存响应不回传 API Key");
  // 再次保存时留空 apiKey：应复用已加密存储的 Key 且不二次加密损坏
  const resaved = await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: { baseUrl: mockBaseUrl, model: "mock-stream-model-2" },
  });
  expect(resaved, 200, "留空 Key 再次保存");
  upstream.nextContent = "加密复用成功";
  const reused = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: {
      task: "polish",
      text: "验证加密后的 Key 复用",
      spaceId: ownerSpaceId,
    },
  });
  expect(reused, 200, "复用已保存 Key 调用 AI");
  assert.equal(reused.body.result, "加密复用成功");
  assert.equal(
    upstream.requests.at(-1).headers.authorization,
    "Bearer " + secretKey,
    "上游收到解密后的原始 Key"
  );
  pass(
    "API Key 加密存储后可留空复用，上游收到的仍是原始 Key 明文，响应不回传 Key"
  );

  // 用量统计：仅管理员可读
  upstream.nextContent = "统计测试";
  expect(
    await call("/api/ai/assist", {
      method: "POST",
      cookie: owner.cookie,
      data: { task: "summarize", text: "统计用文本" },
    }),
    200,
    "非流式摘要"
  );
  const usageOwner = await call("/api/ai/usage?days=7", {
    cookie: owner.cookie,
  });
  expect(usageOwner, 200, "管理员读取用量");
  assert.equal(usageOwner.body.days, 7);
  assert.ok(usageOwner.body.totals.calls >= 2, "调用次数至少 2");
  assert.ok(usageOwner.body.totals.success >= 2);
  assert.equal(usageOwner.body.totals.failed, 0);
  assert.ok(usageOwner.body.totals.chars >= 13);
  const tasks = Object.fromEntries(
    usageOwner.body.byTask.map((item) => [item.task, item.count])
  );
  assert.ok(tasks.polish >= 1 && tasks.summarize >= 1, "按任务类型统计正确");
  assert.ok(usageOwner.body.byDay.length >= 1, "按天统计有数据");
  assert.ok(
    usageOwner.body.byUser.some(
      (item) => item.name === "增强验收-member" && item.count >= 1
    ),
    "按成员统计正确"
  );
  assert.ok(
    usageOwner.body.recent.length >= 2 && usageOwner.body.recent[0].ok === true,
    "最近记录存在且标记成功"
  );
  assert.ok(
    usageOwner.body.recent.some((row) => row.model === "mock-stream-model-2"),
    "最近记录带模型名"
  );
  expect(
    await call("/api/ai/usage?spaceId=" + encodeURIComponent(ownerSpaceId), {
      cookie: member.cookie,
    }),
    403,
    "编辑成员不能读取用量"
  );
  expect(
    await call("/api/ai/usage?spaceId=" + encodeURIComponent(ownerSpaceId), {
      cookie: viewer.cookie,
    }),
    403,
    "只读成员不能读取用量"
  );
  const otherUsage = await call("/api/ai/usage", { cookie: other.cookie });
  expect(otherUsage, 200, "其他空间只看到自己空间用量");
  assert.equal(
    otherUsage.body.totals.calls,
    0,
    "用量统计按空间隔离，看不到本空间调用"
  );
  const clamped = await call("/api/ai/usage?days=999&x=1", {
    cookie: owner.cookie,
  });
  expect(clamped, 200, "days 参数超出范围自动收敛");
  assert.equal(clamped.body.days, 90);
  pass(
    "用量统计记录调用次数/成功失败/字符/按任务/按成员/按天/最近记录，仅空间管理员可读"
  );

  // 流式输出
  upstream.streamChunks = ["流式", "输出", "结果"];
  const streamed = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: {
      task: "polish",
      text: "请流式润色这段文字",
      stream: true,
      spaceId: ownerSpaceId,
    },
  });
  expect(streamed, 200, "流式润色请求");
  assert.match(
    String(streamed.headers.get("content-type") || ""),
    /text\/plain/,
    "流式响应为纯文本分块"
  );
  assert.equal(streamed.text, "流式输出结果");
  const streamReq = upstream.requests.at(-1);
  assert.equal(streamReq.body.stream, true, "上游请求携带 stream=true");
  assert.equal(streamReq.headers.authorization, "Bearer " + secretKey);
  // 公式任务即使带 stream:true 仍走非流式 JSON
  upstream.nextContent = "=SUM(A1:A3)";
  const formula = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: {
      task: "formula",
      text: "求和",
      stream: true,
      spaceId: ownerSpaceId,
    },
  });
  expect(formula, 200, "公式任务忽略 stream");
  assert.equal(formula.body.result, "=SUM(A1:A3)");
  assert.equal(
    upstream.requests.at(-1).body.stream,
    undefined,
    "公式任务上游仍为非流式"
  );
  const usageAfterStream = await call("/api/ai/usage?days=1", {
    cookie: owner.cookie,
  });
  expect(usageAfterStream, 200, "读取流式后的用量");
  assert.ok(usageAfterStream.body.totals.calls >= 4, "流式调用已计入用量");
  assert.ok(
    usageAfterStream.body.byTask.some(
      (item) => item.task === "formula" && item.count >= 1
    ),
    "公式调用已计入用量"
  );
  pass(
    "文档任务流式输出：上游 SSE 增量转纯文本流逐段返回，结束后计入用量；公式任务保持非流式"
  );

  // 流式上游失败记录失败用量并返回 502
  upstream.status = 500;
  const failedStream = await call("/api/ai/assist", {
    method: "POST",
    cookie: owner.cookie,
    data: {
      task: "translate",
      text: "失败测试",
      stream: true,
      targetLang: "en",
    },
  });
  expect(failedStream, 502, "流式上游 500 映射为 502");
  upstream.status = 200;
  const usageAfterFail = await call("/api/ai/usage?days=1", {
    cookie: owner.cookie,
  });
  expect(usageAfterFail, 200, "读取失败后的用量");
  assert.ok(usageAfterFail.body.totals.failed >= 1, "失败调用计入 failed");
  assert.ok(
    usageAfterFail.body.recent.some(
      (row) => row.ok === false && row.task === "translate"
    ),
    "最近记录包含失败项"
  );
  pass("流式上游异常返回 502 并记录失败用量");

  // 按文档开关 AI
  const doc = await call("/api/documents", {
    method: "POST",
    cookie: owner.cookie,
    data: { name: "AI 开关文档 " + run, template: "blank" },
  });
  expect(doc, 201, "创建文档");
  const initialToggle = await call("/api/files/" + doc.body.id + "/ai", {
    cookie: viewer.cookie,
  });
  expect(initialToggle, 200, "只读成员可查看文档 AI 开关");
  assert.equal(initialToggle.body.disabled, false);
  assert.equal(initialToggle.body.canManage, false);
  expect(
    await call("/api/files/" + doc.body.id + "/ai", {
      method: "PUT",
      cookie: viewer.cookie,
      data: { disabled: true },
    }),
    403,
    "只读成员不能关闭文档 AI"
  );
  expect(
    await call("/api/files/" + doc.body.id + "/ai", {
      method: "PUT",
      cookie: owner.cookie,
      data: { disabled: "yes" },
    }),
    400,
    "开关参数校验"
  );
  expect(
    await call("/api/files/" + doc.body.id + "/ai", {
      method: "PUT",
      cookie: other.cookie,
      data: { disabled: true },
    }),
    404,
    "非成员不能操作"
  );
  const off = await call("/api/files/" + doc.body.id + "/ai", {
    method: "PUT",
    cookie: member.cookie,
    data: { disabled: true },
  });
  expect(off, 200, "编辑成员关闭文档 AI");
  assert.equal(off.body.disabled, true);
  const offRead = await call("/api/files/" + doc.body.id + "/ai", {
    cookie: member.cookie,
  });
  expect(offRead, 200, "读取关闭状态");
  assert.equal(offRead.body.disabled, true);
  assert.equal(offRead.body.canManage, true);
  const blocked = await call("/api/ai/assist", {
    method: "POST",
    cookie: owner.cookie,
    data: {
      fileId: doc.body.id,
      task: "polish",
      text: "关闭后不能调用",
      stream: true,
    },
  });
  expect(blocked, 403, "文档关闭 AI 后即使管理员也拒绝调用");
  assert.match(String(blocked.body.error || ""), /关闭/, "提示关闭原因");
  upstream.nextContent = "无文档调用仍可用";
  const noFile = await call("/api/ai/assist", {
    method: "POST",
    cookie: owner.cookie,
    data: { task: "polish", text: "不带文档仍可调用" },
  });
  expect(noFile, 200, "关闭单文档不影响其他调用");
  assert.equal(noFile.body.result, "无文档调用仍可用");
  const on = await call("/api/files/" + doc.body.id + "/ai", {
    method: "PUT",
    cookie: member.cookie,
    data: { disabled: false },
  });
  expect(on, 200, "重新开启文档 AI");
  assert.equal(on.body.disabled, false);
  upstream.nextContent = "重新开启后可用";
  const reopened = await call("/api/ai/assist", {
    method: "POST",
    cookie: member.cookie,
    data: { fileId: doc.body.id, task: "polish", text: "重新开启后调用" },
  });
  expect(reopened, 200, "重新开启后可调用");
  assert.equal(reopened.body.result, "重新开启后可用");
  const usageWithFile = await call("/api/ai/usage?days=1", {
    cookie: owner.cookie,
  });
  expect(usageWithFile, 200, "读取带文档的用量");
  assert.ok(
    usageWithFile.body.recent.some(
      (row) =>
        row.fileId === doc.body.id && row.fileName === "AI 开关文档 " + run
    ),
    "最近记录带文档名称"
  );
  pass(
    "按文档开关 AI：编辑成员可切换，关闭后该文档拒绝所有调用（403），重新开启恢复，其他调用不受影响"
  );

  await call("/api/ai/settings", {
    method: "PUT",
    cookie: owner.cookie,
    data: { clear: true },
  });
  await call("/api/files/" + doc.body.id, {
    method: "PATCH",
    cookie: owner.cookie,
    data: { trashed: true },
  });
  await call("/api/files/" + doc.body.id, {
    method: "DELETE",
    cookie: owner.cookie,
  });
  console.log("\nAI 增强 API 集成测试全部通过：" + checks + " 组");
} finally {
  mockServer.close();
}
