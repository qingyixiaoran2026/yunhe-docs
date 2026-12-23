"use client";
import { useState } from "react";
import { LoaderCircle, Sparkles, X } from "lucide-react";
import { apiRequest } from "../docs/document-sync";
import "./sheet-ai.css";

export default function SheetAiPanel({ id, context, canEdit, onClose, onInsert, onNotice }: {
  id: string;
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

  async function generate() {
    if (loading) return;
    const text = request.trim();
    if (!text) { onNotice("请先描述你想计算的内容。"); return; }
    setLoading(true); setError(""); setFormula("");
    try {
      const data = await apiRequest<{ result: string }>("/api/ai/assist", {
        method: "POST",
        body: JSON.stringify({ fileId: id, task: "formula", text, context }),
      });
      setFormula(data.result);
      if (!data.result.startsWith("=")) setError("AI 返回的内容不是以 = 开头的公式，请调整描述后重试。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "AI 请求失败");
    } finally {
      setLoading(false);
    }
  }

  return <div className="doc-modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="sheet-ai-panel" role="dialog" aria-modal="true" aria-label="AI 生成公式">
      <header>
        <h2><Sparkles size={17} />AI 生成公式</h2>
        <button type="button" aria-label="关闭 AI 公式面板" onClick={onClose}><X size={18} /></button>
      </header>
      <p className="sheet-ai-hint">会把当前选区的首行（可能是表头）与前几行数据作为上下文发给 AI，仅返回一条以 = 开头的公式。</p>
      <pre className="sheet-ai-context">{context || "（当前选区为空）"}</pre>
      <textarea aria-label="描述需要的公式" placeholder="例如：按数量×单价计算金额；或：对状态为“已完成”的行汇总金额" value={request} maxLength={500} onChange={(event) => setRequest(event.target.value)} />
      <div className="sheet-ai-actions">
        <button type="button" className="sheet-ai-run" disabled={loading || !canEdit} onClick={() => void generate()}>
          {loading ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}{loading ? "生成中…" : "生成公式"}
        </button>
        <a href="/settings/ai" target="_blank" rel="noreferrer">配置 AI 服务</a>
      </div>
      {error && <p className="sheet-ai-error" role="alert">{error}</p>}
      {formula && <>
        <input className="sheet-ai-result" aria-label="AI 生成的公式" readOnly value={formula} onFocus={(event) => event.target.select()} />
        {canEdit && <div className="sheet-ai-actions"><button type="button" className="sheet-ai-apply" onClick={() => { onInsert(formula); onClose(); }}>填入选区左上角单元格</button><button type="button" onClick={() => void navigator.clipboard.writeText(formula).then(() => onNotice("公式已复制。")).catch(() => onNotice("复制失败，请手动复制。"))}>复制公式</button></div>}
      </>}
    </section>
  </div>;
}
