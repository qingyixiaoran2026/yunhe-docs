import "./_ts-loader.mjs";
import assert from "node:assert/strict";
import { welcomeMessageBody } from "../app/server/assistant.ts";
import { aiPrompt } from "../app/server/ai.ts";

let passed = 0;
function check(name, run) {
  run();
  console.log("PASS " + ++passed + ": " + name);
}

check(
  "新用户欢迎消息包含个人空间、新建、团队空间、联系人和使用指南提示",
  () => {
    const body = welcomeMessageBody("小云");
    assert.match(body, /欢迎来到云合文档，小云/);
    assert.match(body, /个人空间/);
    assert.match(body, /新建/);
    assert.match(body, /团队空间/);
    assert.match(body, /联系人/);
    assert.match(body, /AI 小助手/);
    assert.match(body, /使用指南/);
  }
);

check(
  "AI 小助手聊天提示词基于真实功能，不把文档润色或表格公式提示误用到聊天",
  () => {
    const prompt = aiPrompt("chat", "如何创建在线表格？");
    assert.match(prompt.system, /云合文档/);
    assert.match(prompt.system, /AI 小助手/);
    assert.match(prompt.system, /在线表格/);
    assert.match(prompt.system, /团队空间/);
    assert.doesNotMatch(prompt.system, /只输出一条以 = 开头的公式/);
    assert.equal(prompt.user, "如何创建在线表格？");
  }
);
