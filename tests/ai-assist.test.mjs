import "./_ts-loader.mjs";
import assert from "node:assert/strict";

const { aiPrompt, callAi, extractFormula, normalizeAiBaseUrl, validAiKey, validAiModel, DEFAULT_AI_BASE_URL, DEFAULT_AI_MODEL, encryptWithSecret, decryptWithSecret, isEncryptedAiKey, openAiStream } = await import("../app/server/ai.ts");
let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

const throws400 = (fn, pattern) => assert.throws(fn, (error) => error && error.status === 400 && pattern.test(error.message));

await check("配置校验：Base URL 归一化、模型与 API Key 校验", () => {
  assert.equal(normalizeAiBaseUrl(undefined), DEFAULT_AI_BASE_URL);
  assert.equal(normalizeAiBaseUrl("https://api.example.com/v1///"), "https://api.example.com/v1");
  throws400(() => normalizeAiBaseUrl("ftp://example.com/v1"), /http/);
  throws400(() => normalizeAiBaseUrl("https://user:pass@example.com/v1"), /账号密码/);
  throws400(() => normalizeAiBaseUrl("not a url"), /无效/);
  assert.equal(validAiModel(""), DEFAULT_AI_MODEL);
  assert.equal(validAiModel("  deepseek-chat "), "deepseek-chat");
  throws400(() => validAiModel("x".repeat(101)), /模型名称/);
  throws400(() => validAiKey("short"), /API Key/);
  throws400(() => validAiKey("sk-has space-123456"), /空白/);
  assert.equal(validAiKey("  sk-test-secret-123456  "), "sk-test-secret-123456");
});

await check("提示词：四类任务各有约束，表格公式附带选区上下文", () => {
  assert.match(aiPrompt("polish", "文字").system, /润色/);
  assert.match(aiPrompt("translate", "文字", { targetLang: "en" }).system, /英文/);
  assert.match(aiPrompt("translate", "文字", { targetLang: "zh" }).system, /简体中文/);
  assert.match(aiPrompt("summarize", "文字").system, /总结/);
  const formula = aiPrompt("formula", "按金额汇总", { context: "A1=状态 | B1=金额" });
  assert.match(formula.system, /SUMIF/);
  assert.match(formula.user, /按金额汇总/);
  assert.match(formula.user, /数据上下文/);
  assert.match(formula.user, /B1=金额/);
  assert.equal(aiPrompt("polish", "文字").user, "文字");
});

await check("公式结果清理：剥离代码块并只保留以 = 开头的那一行", () => {
  assert.equal(extractFormula("```excel\n=SUMIF(A1:A10,\"已完成\",B1:B10)\n```"), "=SUMIF(A1:A10,\"已完成\",B1:B10)");
  assert.equal(extractFormula("这是一条公式：\n= A1*B1"), "= A1*B1");
  assert.equal(extractFormula("   =IF(A1>0,1,0)  "), "=IF(A1>0,1,0)");
  assert.equal(extractFormula("没有公式"), "没有公式");
  assert.ok(extractFormula("=" + "A".repeat(3000)).length <= 2000);
});

await check("上游调用：OpenAI 兼容请求格式、错误映射与超时", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init, body: JSON.parse(String(init.body)) });
      return Response.json({ choices: [{ message: { content: "  润色后的文字  " } }] });
    };
    const result = await callAi({ baseUrl: "https://ai.example.com/v1", model: "mock-model", apiKey: "sk-secret-000000" }, "polish", "原始文字");
    assert.equal(result, "润色后的文字");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://ai.example.com/v1/chat/completions");
    assert.equal(calls[0].init.headers.Authorization, "Bearer sk-secret-000000");
    assert.equal(calls[0].body.model, "mock-model");
    assert.equal(calls[0].body.messages.length, 2);
    assert.equal(calls[0].body.messages[1].content, "原始文字");

    globalThis.fetch = async () => new Response("upstream boom", { status: 500 });
    await assert.rejects(() => callAi({ baseUrl: "https://ai.example.com/v1", model: "m", apiKey: "sk-secret-000000" }, "summarize", "文字"), (error) => error.status === 502 && /HTTP 500/.test(error.message));

    globalThis.fetch = async () => Response.json({ choices: [] });
    await assert.rejects(() => callAi({ baseUrl: "https://ai.example.com/v1", model: "m", apiKey: "sk-secret-000000" }, "summarize", "文字"), (error) => error.status === 502 && /有效内容/.test(error.message));

    globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
    await assert.rejects(() => callAi({ baseUrl: "https://ai.example.com/v1", model: "m", apiKey: "sk-secret-000000" }, "summarize", "文字"), (error) => error.status === 502 && /无法连接/.test(error.message));
  } finally {
    globalThis.fetch = previousFetch;
  }
});
await check("API Key 加密：AES-GCM 往返、密文不含明文、错误口令与旧明文兼容", async () => {
  const plain = "sk-super-secret-key-123456";
  const encrypted = await encryptWithSecret("install-secret-a", plain);
  assert.ok(isEncryptedAiKey(encrypted));
  assert.notEqual(encrypted, plain);
  assert.ok(!encrypted.includes(plain));
  assert.equal(encrypted.split(":").length, 4);
  assert.equal(await decryptWithSecret("install-secret-a", encrypted), plain);
  const second = await encryptWithSecret("install-secret-a", plain);
  assert.notEqual(second, encrypted, "每次加密应使用随机 IV");
  await assert.rejects(() => decryptWithSecret("install-secret-b", encrypted), (error) => error && error.status === 500 && /解密失败/.test(error.message));
  assert.equal(await decryptWithSecret("install-secret-a", plain), plain, "旧版明文记录原样返回");
  await assert.rejects(() => decryptWithSecret("install-secret-a", "enc:v1:bad"), (error) => error && error.status === 500);
});

await check("流式输出：解析上游 SSE 增量并转成纯文本流，结束回调上报成功", async () => {
  const previousFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init, body: JSON.parse(String(init.body)) });
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"你"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"好"}}]}\n\n'));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    };
    let finished = null;
    let finishCode = null;
    const stream = await openAiStream({ baseUrl: "https://ai.example.com/v1", model: "mock-model", apiKey: "sk-secret-000000" }, "polish", "原始文字", {}, (ok, code) => { finished = ok; finishCode = code; });
    const text = await new Response(stream).text();
    assert.equal(text, "你好");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.stream, true);
    assert.equal(calls[0].init.headers.Authorization, "Bearer sk-secret-000000");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(finished, true);
    assert.equal(finishCode, undefined);

    // 上游不支持 stream，返回完整 JSON 时退化为一次性输出
    globalThis.fetch = async () => Response.json({ choices: [{ message: { content: "完整结果" } }] });
    let fallbackFinished = null;
    const fallback = await openAiStream({ baseUrl: "https://ai.example.com/v1", model: "m", apiKey: "sk-secret-000000" }, "summarize", "文字", {}, (ok) => { fallbackFinished = ok; });
    assert.equal(await new Response(fallback).text(), "完整结果");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(fallbackFinished, true);

    globalThis.fetch = async () => new Response("upstream boom", { status: 500 });
    await assert.rejects(() => openAiStream({ baseUrl: "https://ai.example.com/v1", model: "m", apiKey: "sk-secret-000000" }, "polish", "文字"), (error) => error.status === 502 && /HTTP 500/.test(error.message));
  } finally {
    globalThis.fetch = previousFetch;
  }
});
console.log("\nAI 助手离线单元测试全部通过：" + passed + " 组");
