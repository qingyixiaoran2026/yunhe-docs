"use client";
import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/react";
import { LoaderCircle, Power, Sparkles, X } from "lucide-react";
import { apiRequest } from "./document-sync";
import "./ai-panel.css";

type AiTask = "polish" | "translate" | "summarize";

async function streamAssist(
  payload: Record<string, unknown>,
  onChunk: (chunk: string) => void
): Promise<void> {
  const response = await fetch("/api/ai/assist", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok || !response.body) {
    let message = "AI 请求失败";
    try {
      const data = (await response.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      /* ignore */
    }
    throw new Error(message);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = decoder.decode(value, { stream: true });
    if (piece) {
      received += piece.length;
      onChunk(piece);
    }
  }
  const tail = decoder.decode();
  if (tail) {
    received += tail.length;
    onChunk(tail);
  }
  if (!received) throw new Error("AI 没有返回内容，请重试。");
}

export default function AiPanel({
  editor,
  id,
  workspaceId,
  canEdit,
  onClose,
  onNotice,
}: {
  editor: Editor | null;
  id: string;
  workspaceId: string;
  canEdit: boolean;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const [task, setTask] = useState<AiTask>("polish");
  const [targetLang, setTargetLang] = useState<"zh" | "en">("en");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const [aiDisabled, setAiDisabled] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [aiModel, setAiModel] = useState("");
  const [canConfigure, setCanConfigure] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ disabled: boolean }>(`/api/files/${id}/ai`)
      .then((result) => {
        if (active) setAiDisabled(Boolean(result.disabled));
      })
      .catch(() => {
        /* 读取开关失败不阻塞面板使用 */
      });
    apiRequest<{ configured: boolean; model: string; canManage: boolean }>(
      "/api/ai/settings" +
        (workspaceId ? "?spaceId=" + encodeURIComponent(workspaceId) : "")
    )
      .then((result) => {
        if (active) {
          setConfigured(Boolean(result.configured));
          setAiModel(result.model || "");
          setCanConfigure(Boolean(result.canManage));
        }
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [id, workspaceId]);

  const settingsHref =
    "/settings/ai" +
    (workspaceId ? "?spaceId=" + encodeURIComponent(workspaceId) : "");

  async function toggleDocumentAi() {
    if (toggling || !canEdit) return;
    setToggling(true);
    setError("");
    try {
      const next = await apiRequest<{ disabled: boolean }>(
        `/api/files/${id}/ai`,
        { method: "PUT", body: JSON.stringify({ disabled: !aiDisabled }) }
      );
      setAiDisabled(Boolean(next.disabled));
      if (next.disabled) setResult("");
      onNotice(
        next.disabled
          ? "已关闭此文档的 AI 助手。"
          : "已重新开启此文档的 AI 助手。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "切换失败");
    } finally {
      setToggling(false);
    }
  }

  function collectInput(): {
    text: string;
    range: { from: number; to: number } | null;
  } | null {
    if (!editor) return null;
    if (task === "summarize") {
      const text = editor.getText().replace(/\s+/g, " ").trim();
      if (!text) {
        onNotice("文档还是空的，暂无可总结的内容。");
        return null;
      }
      if (text.length > 6000) {
        onNotice("文档超过 6000 字，请先选中需要总结的片段。");
        return null;
      }
      return { text, range: null };
    }
    const { from, to } = editor.state.selection;
    if (from === to) {
      onNotice(
        task === "polish"
          ? "请先在正文选中要润色的文字。"
          : "请先在正文选中要翻译的文字。"
      );
      return null;
    }
    const text = editor.state.doc.textBetween(from, to, " ").trim();
    if (!text) {
      onNotice("选区里没有可处理的文字。");
      return null;
    }
    if (text.length > 6000) {
      onNotice("选中文字超过 6000 字，请缩小选区后重试。");
      return null;
    }
    return { text, range: { from, to } };
  }

  async function run() {
    if (loading || aiDisabled) return;
    const input = collectInput();
    if (!input) return;
    setLoading(true);
    setError("");
    setResult("");
    try {
      await streamAssist(
        {
          fileId: id,
          task,
          text: input.text,
          targetLang: task === "translate" ? targetLang : undefined,
          stream: true,
        },
        (chunk) => setResult((previous) => previous + chunk)
      );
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
    if (from === to) {
      onNotice("原来的选区已失效，请改为复制或插入结果。");
      return;
    }
    editor
      .chain()
      .focus()
      .insertContentAt({ from, to }, result, { updateSelection: true })
      .run();
    onNotice("已用 AI 结果替换选中文字。");
    onClose();
  }

  function insertAtCursor() {
    if (!editor || !result) return;
    const pos = Math.max(
      0,
      Math.min(editor.state.doc.content.size, editor.state.selection.to)
    );
    editor.chain().focus().insertContentAt(pos, result).run();
    onNotice("已把 AI 结果插入到光标处。");
    onClose();
  }

  async function copyResult() {
    try {
      await navigator.clipboard.writeText(result);
      onNotice("已复制 AI 结果。");
    } catch {
      onNotice("复制失败，请手动复制。");
    }
  }

  return (
    <div
      className="doc-modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="ai-panel"
        role="dialog"
        aria-modal="true"
        aria-label="AI 助手"
      >
        <header>
          <h2>
            <Sparkles size={17} />
            AI 助手
          </h2>
          <div className="ai-panel-head-actions">
            {canEdit && (
              <button
                type="button"
                className={
                  aiDisabled ? "ai-panel-toggle off" : "ai-panel-toggle"
                }
                disabled={toggling}
                onClick={() => void toggleDocumentAi()}
                title={
                  aiDisabled
                    ? "重新开启此文档的 AI 助手"
                    : "关闭此文档的 AI 助手"
                }
              >
                <Power size={13} />
                {toggling
                  ? "处理中…"
                  : aiDisabled
                  ? "开启此文档 AI"
                  : "关闭此文档 AI"}
              </button>
            )}
            <button type="button" aria-label="关闭 AI 助手" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>
        {aiDisabled && (
          <p className="ai-panel-disabled" role="status">
            此文档已关闭 AI 助手，开启后才能生成。
          </p>
        )}
        {configured === false && (
          <div className="ai-panel-setup" role="status">
            <strong>当前工作空间还没有配置 AI 服务</strong>
            <span>
              {canConfigure
                ? "请先到 AI 设置选择服务商并填写 API Key。"
                : "请联系空间管理员配置。DeepSeek、通义千问和 OpenAI 均可接入。"}
            </span>
            {canConfigure && (
              <a href={settingsHref} target="_blank" rel="noreferrer">
                现在配置
              </a>
            )}
          </div>
        )}
        {configured === true && (
          <p className="ai-panel-ready">
            <Sparkles size={13} />
            已连接 {aiModel || "AI 模型"}。按下面 4 步使用：选任务 → 选中文字 →
            生成 → 替换、插入或复制。
          </p>
        )}
        <div className="ai-panel-tasks" role="tablist" aria-label="AI 任务">
          {(
            [
              ["polish", "润色选中文字"],
              ["translate", "翻译选中文字"],
              ["summarize", "总结全文"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={task === value}
              className={task === value ? "active" : ""}
              onClick={() => {
                setTask(value);
                setResult("");
                setError("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {task === "translate" && (
          <label className="ai-panel-lang">
            目标语言
            <select
              value={targetLang}
              onChange={(event) =>
                setTargetLang(event.target.value === "zh" ? "zh" : "en")
              }
            >
              <option value="en">英文</option>
              <option value="zh">简体中文</option>
            </select>
          </label>
        )}
        <p className="ai-panel-hint">
          {task === "summarize"
            ? "将总结整篇文档的要点（文档不超过 6000 字）。"
            : "先在正文中选中一段文字，再点击“生成”；结果会逐字流式显示，可以替换选区、插入光标处或复制。"}
        </p>
        <div className="ai-panel-actions">
          <button
            type="button"
            className="ai-run"
            disabled={loading || !canEdit || aiDisabled}
            onClick={() => void run()}
          >
            {loading ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Sparkles size={14} />
            )}
            {loading ? "生成中…" : "生成"}
          </button>
          <a
            className="ai-panel-settings"
            href={settingsHref}
            target="_blank"
            rel="noreferrer"
          >
            配置 AI 服务
          </a>
        </div>
        {error && (
          <p className="ai-panel-error" role="alert">
            {error}
          </p>
        )}
        {result && (
          <>
            <div className="ai-panel-result">
              <textarea
                aria-label="AI 生成结果"
                value={result}
                onChange={(event) => setResult(event.target.value)}
                maxLength={12000}
              />
              <small>
                {loading
                  ? "正在接收 AI 输出…"
                  : "使用前可以在这里继续修改结果。"}
              </small>
            </div>
            <div className="ai-panel-actions">
              {range && canEdit && (
                <button
                  type="button"
                  className="ai-apply"
                  disabled={loading}
                  onClick={replaceSelection}
                >
                  替换选中文字
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={insertAtCursor}
                >
                  插入到光标处
                </button>
              )}
              <button type="button" onClick={() => void copyResult()}>
                复制结果
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
