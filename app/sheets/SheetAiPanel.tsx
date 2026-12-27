"use client";
import { useEffect, useState } from "react";
import { LoaderCircle, Power, Sparkles, X } from "lucide-react";
import { apiRequest } from "../docs/document-sync";
import "./sheet-ai.css";

export default function SheetAiPanel({
  id,
  spaceId,
  context,
  canEdit,
  onClose,
  onInsert,
  onNotice,
}: {
  id: string;
  spaceId: string;
  context: string;
  canEdit: boolean;
  onClose: () => void;
  onInsert: (formula: string) => void;
  onNotice: (message: string) => void;
}) {
  const [request, setRequest] = useState("");
  const [loading, setLoading] = useState(false);
  const [formula, setFormula] = useState("");
  const [error, setError] = useState("");
  const [aiDisabled, setAiDisabled] = useState(false);
  const [toggling, setToggling] = useState(false);
  const settingsHref =
    "/settings/ai" + (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "");

  useEffect(() => {
    let active = true;
    apiRequest<{ disabled: boolean }>(`/api/files/${id}/ai`)
      .then((result) => {
        if (active) setAiDisabled(Boolean(result.disabled));
      })
      .catch(() => {
        /* 读取开关失败不阻塞面板使用 */
      });
    return () => {
      active = false;
    };
  }, [id]);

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
      if (next.disabled) setFormula("");
      onNotice(
        next.disabled
          ? "已关闭此表格的 AI 助手。"
          : "已重新开启此表格的 AI 助手。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "切换失败");
    } finally {
      setToggling(false);
    }
  }

  async function generate() {
    if (loading || aiDisabled) return;
    const text = request.trim();
    if (!text) {
      onNotice("请先描述你想计算的内容。");
      return;
    }
    setLoading(true);
    setError("");
    setFormula("");
    try {
      const data = await apiRequest<{ result: string }>("/api/ai/assist", {
        method: "POST",
        body: JSON.stringify({ fileId: id, task: "formula", text, context }),
      });
      setFormula(data.result);
      if (!data.result.startsWith("="))
        setError("AI 返回的内容不是以 = 开头的公式，请调整描述后重试。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "AI 请求失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="sheet-ai-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="sheet-ai-panel"
        role="dialog"
        aria-modal="true"
        aria-label="AI 生成公式"
      >
        <header>
          <h2>
            <Sparkles size={17} />
            AI 生成公式
          </h2>
          <div className="sheet-ai-head-actions">
            {canEdit && (
              <button
                type="button"
                className={
                  aiDisabled ? "sheet-ai-toggle off" : "sheet-ai-toggle"
                }
                disabled={toggling}
                onClick={() => void toggleDocumentAi()}
                title={
                  aiDisabled
                    ? "重新开启此表格的 AI 助手"
                    : "关闭此表格的 AI 助手"
                }
              >
                <Power size={13} />
                {toggling
                  ? "处理中…"
                  : aiDisabled
                  ? "开启此表格 AI"
                  : "关闭此表格 AI"}
              </button>
            )}
            <button
              type="button"
              aria-label="关闭 AI 公式面板"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>
        {aiDisabled && (
          <p className="sheet-ai-disabled" role="status">
            此表格已关闭 AI 助手，开启后才能生成。
          </p>
        )}
        <p className="sheet-ai-hint">
          会把当前选区的首行（可能是表头）与前几行数据作为上下文发给
          AI，仅返回一条以 = 开头的公式。
        </p>
        <pre className="sheet-ai-context">{context || "（当前选区为空）"}</pre>
        <textarea
          aria-label="描述需要的公式"
          placeholder="例如：按数量×单价计算金额；或：对状态为“已完成”的行汇总金额"
          value={request}
          maxLength={500}
          onChange={(event) => setRequest(event.target.value)}
        />
        <div className="sheet-ai-actions">
          <button
            type="button"
            className="sheet-ai-run"
            disabled={loading || !canEdit || aiDisabled}
            onClick={() => void generate()}
          >
            {loading ? (
              <LoaderCircle size={14} className="spin" />
            ) : (
              <Sparkles size={14} />
            )}
            {loading ? "生成中…" : "生成公式"}
          </button>
          <a href={settingsHref} target="_blank" rel="noreferrer">
            配置 AI 服务
          </a>
        </div>
        {error && (
          <p className="sheet-ai-error" role="alert">
            {error}
          </p>
        )}
        {formula && (
          <>
            <input
              className="sheet-ai-result"
              aria-label="AI 生成的公式"
              readOnly
              value={formula}
              onFocus={(event) => event.target.select()}
            />
            {canEdit && (
              <div className="sheet-ai-actions">
                <button
                  type="button"
                  className="sheet-ai-apply"
                  onClick={() => {
                    onInsert(formula);
                    onClose();
                  }}
                >
                  填入选区左上角单元格
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(formula)
                      .then(() => onNotice("公式已复制。"))
                      .catch(() => onNotice("复制失败，请手动复制。"))
                  }
                >
                  复制公式
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
