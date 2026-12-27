import "./_ts-loader.mjs";
import assert from "node:assert/strict";
import * as Y from "yjs";
import {
  artifactMime,
  artifactType,
  artifactTypeFromMime,
  initialArtifactContent,
  normalizeArtifactContent,
} from "../app/server/artifacts.ts";
import { sheetTemplateCells, validSheetTemplate } from "../app/server/sheets.ts";
import { DOCUMENT_TEMPLATES, initialDocument } from "../app/server/documents.ts";

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}
const throws400 = (fn, pattern) => assert.throws(fn, (error) => error && error.status === 400 && pattern.test(error.message));

await check("四种在线内容类型与 MIME 双向映射正确", () => {
  for (const type of ["form", "mindmap", "flowchart", "whiteboard"]) {
    assert.equal(artifactType(type), type);
    assert.equal(artifactTypeFromMime(artifactMime(type)), type);
  }
  assert.equal(artifactType("document"), null);
  assert.equal(artifactTypeFromMime("application/pdf"), null);
});

await check("新建模板均能标准化并通过服务端格式校验", () => {
  const cases = [
    ["form", "activity"], ["form", "feedback"],
    ["mindmap", "project"], ["mindmap", "study"],
    ["flowchart", "approval"], ["flowchart", "onboarding"],
    ["whiteboard", "brainstorm"],
  ];
  for (const [type, template] of cases) {
    const content = initialArtifactContent(type, template);
    const normalized = normalizeArtifactContent(type, content);
    assert.equal(normalized.title, content.title);
  }
  const form = initialArtifactContent("form", "feedback");
  const normalized = normalizeArtifactContent("form", {
    ...form,
    responses: [{ id: "r1", submittedAt: new Date().toISOString(), by: "成员", answers: { rating: "非常满意", topic: ["协作体验", "文档编辑"] } }],
  });
  assert.equal(normalized.responses[0].answers.topic, "协作体验、文档编辑");
});

await check("收集表拒绝重复题目标识，选项与回复只保留已定义字段", () => {
  const form = initialArtifactContent("form", "blank");
  throws400(() => normalizeArtifactContent("form", {
    ...form,
    fields: [form.fields[0], form.fields[0]],
  }), /不能重复/);
  const normalized = normalizeArtifactContent("form", {
    ...form,
    responses: [{ id: "r1", submittedAt: "2026-01-01", by: "成员", answers: { name: "云合", unknown: "discard" } }],
  });
  assert.deepEqual(normalized.responses[0].answers, { name: "云合" });
});

await check("思维导图拒绝孤立节点与循环关系", () => {
  throws400(() => normalizeArtifactContent("mindmap", {
    title: "错误导图",
    nodes: [{ id: "root", parentId: null, text: "根", color: 0 }, { id: "a", parentId: "missing", text: "孤立", color: 1 }],
  }), /连接到/);
  throws400(() => normalizeArtifactContent("mindmap", {
    title: "循环导图",
    nodes: [
      { id: "root", parentId: null, text: "根", color: 0 },
      { id: "a", parentId: "b", text: "A", color: 1 },
      { id: "b", parentId: "a", text: "B", color: 2 },
    ],
  }), /循环/);
  const normalized = normalizeArtifactContent("mindmap", {
    title: "正常导图",
    nodes: [
      { id: "root", parentId: null, text: "根", color: 99 },
      { id: "a", parentId: "root", text: "分支", color: -5 },
    ],
  });
  assert.equal(normalized.nodes[0].color, 7);
  assert.equal(normalized.nodes[1].color, 0);
});

await check("流程图拒绝未知节点类型，白板坐标会被限制在安全画布内", () => {
  throws400(() => normalizeArtifactContent("flowchart", {
    title: "错误流程",
    nodes: [{ id: "f1", type: "script", text: "危险类型", note: "" }],
  }), /类型无效/);
  const board = normalizeArtifactContent("whiteboard", {
    title: "白板",
    notes: [{ id: "w1", x: -100, y: 99999, text: "便签", color: 99 }],
  });
  assert.deepEqual({ x: board.notes[0].x, y: board.notes[0].y, color: board.notes[0].color }, { x: 0, y: 3000, color: 5 });
});

await check("表格模板提供真实初始数据和可计算公式", () => {
  assert.equal(validSheetTemplate("unknown"), "blank");
  assert.equal(validSheetTemplate("budget"), "budget");
  const cells = sheetTemplateCells("budget");
  assert.ok(cells.some((cell) => cell.cell === "E2" && cell.value === "=C2-D2"));
  assert.ok(cells.some((cell) => cell.cell === "C5" && cell.value === "=SUM(C2:C4)"));
  assert.ok(cells.filter((cell) => cell.bold).every((cell) => cell.background));
  assert.equal(sheetTemplateCells("blank").length, 0);
});

await check("新增文档模板生成可解析的非空 Yjs 初始正文", () => {
  for (const template of ["prd", "proposal", "activity", "reading"]) {
    assert.ok(DOCUMENT_TEMPLATES.includes(template));
    const update = initialDocument(template);
    const bytes = Uint8Array.from(atob(update), (char) => char.charCodeAt(0));
    const doc = new Y.Doc();
    Y.applyUpdate(doc, bytes);
    const text = doc.getXmlFragment("default").toString();
    assert.ok(text.length > 20, template + " 模板不应为空");
    doc.destroy();
  }
});
