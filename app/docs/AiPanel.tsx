"use client";
import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { LoaderCircle, Sparkles, X } from "lucide-react";
import { apiRequest } from "./document-sync";
import "./ai-panel.css";

type AiTask = "polish" | "translate" | "summarize";

export default function AiPanel({ editor, id, canEdit, onClose, onNotice }: { editor: Editor | null; id: string; canEdit: boolean; onClose: () => void; onNotice: (message: string) => void }) {
  const [task, setTask] = useState<AiTask>("polish");
  const [targetLang, setTargetLang] = useState<"zh" | "en">("en");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);

  function collectInput(): { text: string; range: { from: number; to: number } | null } | null {
    if (!editor) return null;
    if (task === "summarize") {
      const text = editor.getText().replace(/\s+/g, " ").trim();
      if (!text) { onNotice("文档还是空的，暂无可总结的内容。"); return null; }
      if (text.length > 6000) { onNotice("文档超过 6000 字，请先选中需要总结的片段。"); return null; }
      return { text, range: null };
    }
    const { from, to } = editor.state.selection;
    if (from === to) { onNotice(task === "polish" ? "请先在正文选中要润色的文字。" : "请先在正文选中要翻译的文字。"); return null; }
    const text = editor.state.doc.textBetween(from, to, " ").trim();
    if (!text) { onNotice("选区里没有可处理的文字。"); return null; }
    if (text.length > 6000) { onNotice("选中文字超过 6000 字，请缩小选区后重试。"); return null; }
    return { text, range: { from, to } };
  }

  async function run() {
    if (loading) return;
    const input = collectInput();
    if (!input) return;
    setLoading(true); setError(""); setResult("");
    try {
      const data = await apiRequest<{ result: string }>("/api/ai/assist", {
        method: "POST",
        body: JSON.stringify({ fileId: id, task, text: input.text, targetLang: task === "translate" ? targetLang : undefined }),
      });
      setResult(data.result);
      setRange(input.range);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "AI 请求失败");
    } finally {
      setLoading(false);
    }
  }

  function replaceSelection() {
    if (!editor || !result || !range) return;
    const max = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(max, range.from));
    const to = Math.max(from, Math.min(max, range.to));
    if (from === to) { onNotice("原来的选区已失效，请改为复制或插入结果。"); return; }
    editor.chain().focus().insertContentAt({ from, to }, result, { updateSelection: true }).run();
    onNotice("已用 AI 结果替换选中文字。");
    onClose();
  }

  function insertAtCursor() {
    if (!editor || !result) return;
    const pos = Math.max(0, Math.min(editor.state.doc.content.size, editor.state.selection.to));
    editor.chain().focus().insertContentAt(pos, result).run();
    onNotice("已把 AI 结果插入到光标处。");
    onClose();
  }

  async function copyResult() {
    try { await navigator.clipboard.writeText(result); onNotice("已复制 AI 结果。"); }
    catch { onNotice("复制失败，请手动复制。"); }
  }

  return <div className="doc-modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="ai-panel" role="dialog" aria-modal="true" aria-label="AI 助手">
      <header>
        <h2><Sparkles size={17} />AI 助手</h2>
        <button type="button" aria-label="关闭 AI 助手" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="ai-panel-tasks" role="tablist" aria-label="AI 任务">
        {([["polish", "润色选中文字"], ["translate", "翻译选中文字"], ["summarize", "总结全文"]] as const).map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={task === value} className={task === value ? "active" : ""} onClick={() => { setTask(value); setResult(""); setError(""); }}>{label}</button>
        ))}
      </div>
      {task === "translate" && <label className="ai-panel-lang">目标语言
        <select value={targetLang} onChange={(event) => setTargetLang(event.target.value === "zh" ? "zh" : "en")}>
          <option value="en">英文</option>
          <option value="zh">简体中文</option>
        </select>
      </label>}
      <p className="ai-panel-hint">{task === "summarize" ? "将总结整篇文档的要点（文档不超过 6000 字）。" : "先在正文中选中一段文字，再点击“生成”；结果可以替换选区、插入光标处或复制。"}</p>
      <div className="ai-panel-actions">
        <button type="button" className="ai-run" disabled={loading || !canEdit} onClick={() => void run()}>
          {loading ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}{loading ? "生成中…" : "生成"}
        </button>
        <a className="ai-panel-settings" href="/settings/ai" target="_blank" rel="noreferrer">配置 AI 服务</a>
      </div>
      {error && <p className="ai-panel-error" role="alert">{error}</p>}
      {result && <>
        <div className="ai-panel-result">
          <textarea aria-label="AI 生成结果" value={result} onChange={(event) => setResult(event.target.value)} maxLength={12000} />
          <small>使用前可以在这里继续修改结果。</small>
        </div>
        <div className="ai-panel-actions">
          {range && canEdit && <button type="button" className="ai-apply" onClick={replaceSelection}>替换选中文字</button>}
          {canEdit && <button type="button" onClick={insertAtCursor}>插入到光标处</button>}
          <button type="button" onClick={() => void copyResult()}>复制结果</button>
        </div>
      </>}
    </section>
  </div>;
}
