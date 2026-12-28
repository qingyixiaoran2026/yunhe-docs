"use client";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  GripHorizontal,
  ListChecks,
  LoaderCircle,
  Network,
  Pencil,
  Plus,
  Send,
  Share2,
  StickyNote,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import type {
  ArtifactContent,
  ArtifactField,
  ArtifactType,
} from "@/app/server/artifacts";
import "./artifact.css";

const SharePanel = lazy(() => import("../../docs/SharePanel"));

type ArtifactData = {
  id: string;
  name: string;
  type: ArtifactType;
  content: ArtifactContent;
  version: number;
  updatedAt: string;
  canEdit: boolean;
};

type SaveState = "idle" | "saving" | "saved" | "error";

const TYPE_META: Record<
  ArtifactType,
  { label: string; icon: typeof ClipboardList }
> = {
  form: { label: "在线收集表", icon: ClipboardList },
  mindmap: { label: "思维导图", icon: Network },
  flowchart: { label: "流程图", icon: Workflow },
  whiteboard: { label: "智能白板", icon: StickyNote },
};

function newId(prefix: string) {
  return (
    prefix +
    "_" +
    Math.random().toString(36).slice(2, 10) +
    Date.now().toString(36).slice(-3)
  );
}

function timeLabel(value: string) {
  try {
    return new Date(value).toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return value;
  }
}

export default function ArtifactClient({ id }: { id: string }) {
  const [artifact, setArtifact] = useState<ArtifactData | null>(null);
  const [draft, setDraft] = useState<ArtifactContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [shareOpen, setShareOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef<ArtifactContent | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let active = true;
    fetch("/api/artifacts/" + id, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          artifact?: ArtifactData;
          error?: string;
        };
        if (!response.ok || !data.artifact)
          throw new Error(data.error || "内容加载失败。");
        return data.artifact;
      })
      .then((data) => {
        if (!active) return;
        setArtifact(data);
        setDraft(data.content);
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "内容加载失败。");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [id]);

  async function persist(next: ArtifactContent, immediate = false) {
    if (!artifact?.canEdit) return false;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!immediate) {
      pendingRef.current = next;
      setSaveState("saving");
      timerRef.current = window.setTimeout(() => {
        const latest = pendingRef.current;
        pendingRef.current = null;
        if (latest) void persist(latest, true);
      }, 750);
      return true;
    }
    setSaveState("saving");
    try {
      const response = await fetch("/api/artifacts/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: next }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        version?: number;
        updatedAt?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "自动保存失败。");
      setArtifact((current) =>
        current
          ? {
              ...current,
              version: data.version || current.version + 1,
              updatedAt: data.updatedAt || current.updatedAt,
            }
          : current
      );
      setSaveState("saved");
      return true;
    } catch (cause) {
      setSaveState("error");
      setError(cause instanceof Error ? cause.message : "自动保存失败。");
      return false;
    }
  }

  function change(next: ArtifactContent, delay = true) {
    setDraft(next);
    setError("");
    void persist(next, !delay);
  }

  if (loading)
    return (
      <div className="artifact-page artifact-center">
        <LoaderCircle className="spin" size={25} />
        <p>正在打开在线内容…</p>
      </div>
    );
  if (error && !artifact)
    return (
      <div className="artifact-page artifact-center">
        <AlertCircle size={28} />
        <h1>暂时无法打开</h1>
        <p>{error}</p>
        <a href="/">返回工作台</a>
      </div>
    );
  if (!artifact || !draft) return null;
  const meta = TYPE_META[artifact.type];
  const TypeIcon = meta.icon;
  return (
    <div className={"artifact-page artifact-" + artifact.type}>
      <header className="artifact-header">
        <a className="artifact-back" href="/" aria-label="返回工作台">
          <ArrowLeft size={19} />
        </a>
        <span className={"artifact-type-icon tone-" + artifact.type}>
          <TypeIcon size={20} />
        </span>
        <div className="artifact-title">
          <strong>{artifact.name}</strong>
          <span>
            {meta.label}
            {!artifact.canEdit ? " · 只读" : " · 自动保存"}
          </span>
        </div>
        <div className={"artifact-save-state state-" + saveState} role="status">
          {saveState === "saving" ? (
            <LoaderCircle size={14} className="spin" />
          ) : saveState === "error" ? (
            <AlertCircle size={14} />
          ) : (
            <CheckCircle2 size={14} />
          )}
          {saveState === "saving"
            ? "正在保存…"
            : saveState === "error"
            ? "保存失败"
            : "已保存"}
        </div>
        <button
          type="button"
          className="artifact-share-btn"
          onClick={() => setShareOpen(true)}
          title={"分享" + meta.label + "或管理成员权限"}
        >
          <Share2 size={14} />
          <span>分享</span>
        </button>
      </header>
      {error && (
        <div className="artifact-error" role="alert">
          <AlertCircle size={15} />
          {error}
          <button
            type="button"
            onClick={() => draft && void persist(draft, true)}
          >
            重试
          </button>
        </div>
      )}
      {artifact.type === "form" && (
        <FormWorkspace
          artifactId={artifact.id}
          content={
            draft as Extract<ArtifactContent, { fields: ArtifactField[] }>
          }
          canEdit={artifact.canEdit}
          onChange={change}
          onSynced={(next, version, updatedAt) => {
            setDraft(next);
            setArtifact((current) =>
              current ? { ...current, version, updatedAt } : current
            );
            setSaveState("saved");
          }}
        />
      )}
      {artifact.type === "mindmap" && (
        <MindmapWorkspace
          content={
            draft as Extract<
              ArtifactContent,
              { nodes: Array<{ parentId: string | null }> }
            >
          }
          canEdit={artifact.canEdit}
          onChange={change}
        />
      )}
      {artifact.type === "flowchart" && (
        <FlowchartWorkspace
          content={
            draft as Extract<
              ArtifactContent,
              { nodes: Array<{ note: string }> }
            >
          }
          canEdit={artifact.canEdit}
          onChange={change}
        />
      )}
      {artifact.type === "whiteboard" && (
        <WhiteboardWorkspace
          content={
            draft as Extract<ArtifactContent, { notes: Array<{ x: number }> }>
          }
          canEdit={artifact.canEdit}
          onChange={change}
        />
      )}
      <footer className="artifact-footer">
        <span>
          <Check size={13} />
          {artifact.canEdit
            ? "修改会自动保存，并在重新打开时保留"
            : "当前为只读模式"}
        </span>
        <span>
          版本 v{artifact.version} · 更新于 {timeLabel(artifact.updatedAt)}
        </span>
      </footer>
      <Suspense fallback={null}>
        {shareOpen && (
          <SharePanel
            id={artifact.id}
            name={artifact.name}
            kindLabel={meta.label}
            onClose={() => setShareOpen(false)}
            onNotice={setNotice}
          />
        )}
      </Suspense>
      {notice && (
        <div className="artifact-notice" role="status">
          <span>{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

/* ============================== 收集表 ============================== */
type FormContent = Extract<ArtifactContent, { fields: ArtifactField[] }>;
type FormMode = "edit" | "fill" | "responses";

const FIELD_TYPES: Array<{ value: ArtifactField["type"]; label: string }> = [
  { value: "text", label: "单行文本" },
  { value: "textarea", label: "多行文本" },
  { value: "radio", label: "单选" },
  { value: "checkbox", label: "多选" },
  { value: "select", label: "下拉选择" },
];

function FormWorkspace({
  artifactId,
  content,
  canEdit,
  onChange,
  onSynced,
}: {
  artifactId: string;
  content: FormContent;
  canEdit: boolean;
  onChange: (next: ArtifactContent) => void;
  onSynced: (next: FormContent, version: number, updatedAt: string) => void;
}) {
  const [mode, setMode] = useState<FormMode>(canEdit ? "edit" : "fill");
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState("");
  const currentMode: FormMode = canEdit
    ? mode
    : mode === "edit"
    ? "fill"
    : mode;

  function updateField(fieldId: string, patch: Partial<ArtifactField>) {
    onChange({
      ...content,
      fields: content.fields.map((field) =>
        field.id === fieldId ? { ...field, ...patch } : field
      ),
    });
  }
  function addField(type: ArtifactField["type"]) {
    const field: ArtifactField = {
      id: newId("field"),
      label: FIELD_TYPES.find((item) => item.value === type)?.label || "新题目",
      type,
      required: false,
      options:
        type === "radio" || type === "checkbox" || type === "select"
          ? ["选项 1", "选项 2"]
          : [],
    };
    onChange({ ...content, fields: [...content.fields, field] });
  }
  function moveField(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= content.fields.length) return;
    const fields = [...content.fields];
    [fields[index], fields[target]] = [fields[target], fields[index]];
    onChange({ ...content, fields });
  }

  async function submitResponse(event: React.FormEvent) {
    event.preventDefault();
    setSubmitStatus("");
    for (const field of content.fields) {
      const answer = answers[field.id];
      const empty = Array.isArray(answer)
        ? answer.length === 0
        : !String(answer || "").trim();
      if (field.required && empty) {
        setSubmitStatus("请先填写必填项：" + field.label);
        return;
      }
    }
    const normalized: Record<string, string> = {};
    for (const field of content.fields) {
      const answer = answers[field.id];
      normalized[field.id] = Array.isArray(answer)
        ? answer.join("、")
        : String(answer || "");
    }
    if (submitting) return;
    setSubmitting(true);
    try {
      const response = await fetch("/api/artifacts/" + artifactId, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: normalized }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        content?: FormContent;
        version?: number;
        updatedAt?: string;
        error?: string;
      };
      if (!response.ok || !data.content) {
        setSubmitStatus(data.error || "提交失败，请稍后重试。");
        return;
      }
      onSynced(
        data.content,
        data.version || 1,
        data.updatedAt || new Date().toISOString()
      );
      setAnswers({});
      setSubmitStatus("已提交，感谢你的填写。");
    } catch {
      setSubmitStatus("网络异常，提交失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  function exportCsv() {
    const headers = ["提交时间", ...content.fields.map((field) => field.label)];
    const quote = (value: string) => '"' + value.replaceAll('"', '""') + '"';
    const lines = [
      headers.map(quote).join(","),
      ...content.responses.map((response) =>
        [
          timeLabel(response.submittedAt),
          ...content.fields.map((field) => response.answers[field.id] || ""),
        ]
          .map(quote)
          .join(",")
      ),
    ];
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = content.title + "-回复.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="form-workspace">
      <div className="form-toolbar">
        <div className="artifact-tabs" role="tablist">
          {canEdit && (
            <button
              type="button"
              role="tab"
              aria-selected={currentMode === "edit"}
              className={currentMode === "edit" ? "active" : ""}
              onClick={() => setMode("edit")}
            >
              <Pencil size={15} />
              编辑表单
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={currentMode === "fill"}
            className={currentMode === "fill" ? "active" : ""}
            onClick={() => setMode("fill")}
          >
            <Eye size={15} />
            预览与填写
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={currentMode === "responses"}
            className={currentMode === "responses" ? "active" : ""}
            onClick={() => setMode("responses")}
          >
            <ListChecks size={15} />
            回复 <span>{content.responses.length}</span>
          </button>
        </div>
        {currentMode === "responses" && content.responses.length > 0 && (
          <button
            type="button"
            className="artifact-outline-button"
            onClick={exportCsv}
          >
            <Download size={14} />
            导出 CSV
          </button>
        )}
      </div>

      {currentMode === "edit" ? (
        <div className="form-builder">
          <section className="form-paper-head">
            <div className="form-color-strip" />
            <input
              className="form-title-input"
              aria-label="表单标题"
              value={content.title}
              maxLength={200}
              onChange={(event) =>
                onChange({ ...content, title: event.target.value })
              }
            />
            <textarea
              aria-label="表单说明"
              value={content.description}
              maxLength={3000}
              rows={2}
              placeholder="添加一段说明，让填写者知道为什么收集这些信息…"
              onChange={(event) =>
                onChange({ ...content, description: event.target.value })
              }
            />
          </section>
          <div className="form-field-list">
            {content.fields.map((field, index) => (
              <article className="form-field-card" key={field.id}>
                <div className="form-field-head">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <b>
                    {
                      FIELD_TYPES.find((item) => item.value === field.type)
                        ?.label
                    }
                  </b>
                  <label>
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(event) =>
                        updateField(field.id, {
                          required: event.target.checked,
                        })
                      }
                    />
                    必填
                  </label>
                  <div className="field-order">
                    <button
                      type="button"
                      aria-label="上移题目"
                      disabled={index === 0}
                      onClick={() => moveField(index, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label="下移题目"
                      disabled={index === content.fields.length - 1}
                      onClick={() => moveField(index, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                    <button
                      type="button"
                      className="danger"
                      aria-label="删除题目"
                      onClick={() =>
                        onChange({
                          ...content,
                          fields: content.fields.filter(
                            (item) => item.id !== field.id
                          ),
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                <input
                  className="form-field-label"
                  aria-label={"题目 " + (index + 1)}
                  value={field.label}
                  maxLength={200}
                  onChange={(event) =>
                    updateField(field.id, { label: event.target.value })
                  }
                />
                {field.type === "text" && (
                  <div className="form-fake-input">填写者输入单行文字</div>
                )}
                {field.type === "textarea" && (
                  <div className="form-fake-input tall">填写者输入多行文字</div>
                )}
                {field.type === "select" && (
                  <div className="form-fake-input">
                    请选择 <span>⌄</span>
                  </div>
                )}
                {(field.type === "radio" ||
                  field.type === "checkbox" ||
                  field.type === "select") && (
                  <div className="form-options">
                    {field.options.map((option, optionIndex) => (
                      <div className="form-option-edit" key={optionIndex}>
                        <span className={"fake-choice " + field.type}>
                          {field.type === "select" ? (
                            optionIndex + 1
                          ) : (
                            <i />
                          )}
                        </span>
                        <input
                          aria-label={"选项 " + (optionIndex + 1)}
                          value={option}
                          maxLength={120}
                          onChange={(event) =>
                            updateField(field.id, {
                              options: field.options.map((value, i) =>
                                i === optionIndex ? event.target.value : value
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          aria-label="删除选项"
                          disabled={field.options.length <= 1}
                          onClick={() =>
                            updateField(field.id, {
                              options: field.options.filter(
                                (_, i) => i !== optionIndex
                              ),
                            })
                          }
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                    {field.options.length < 30 && (
                      <button
                        type="button"
                        className="add-option"
                        onClick={() =>
                          updateField(field.id, {
                            options: [
                              ...field.options,
                              "选项 " + (field.options.length + 1),
                            ],
                          })
                        }
                      >
                        <Plus size={13} />
                        添加选项
                      </button>
                    )}
                  </div>
                )}
                <div className="form-field-type">
                  <span>题目类型</span>
                  <select
                    aria-label="题目类型"
                    value={field.type}
                    onChange={(event) => {
                      const nextType = event.target
                        .value as ArtifactField["type"];
                      const needsOptions =
                        nextType === "radio" ||
                        nextType === "checkbox" ||
                        nextType === "select";
                      updateField(field.id, {
                        type: nextType,
                        options: needsOptions
                          ? field.options.length
                            ? field.options
                            : ["选项 1", "选项 2"]
                          : [],
                      });
                    }}
                  >
                    {FIELD_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              </article>
            ))}
            {!content.fields.length && (
              <div className="form-empty">
                <ClipboardList size={30} />
                <h3>还没有题目</h3>
                <p>从下面选择一种题型，开始设计你的收集表。</p>
              </div>
            )}
          </div>
          <div className="form-add-bar">
            <span>添加题目</span>
            {FIELD_TYPES.map((item) => (
              <button
                type="button"
                key={item.value}
                onClick={() => addField(item.value)}
              >
                <Plus size={13} />
                {item.label}
              </button>
            ))}
          </div>
        </div>
      ) : currentMode === "fill" ? (
        <div className="form-fill-wrap">
          <form
            className="form-fill-card"
            onSubmit={(event) => void submitResponse(event)}
          >
            <div className="form-color-strip" />
            <h1>{content.title || "未命名收集表"}</h1>
            {content.description && (
              <p className="form-fill-desc">{content.description}</p>
            )}
            {content.fields.map((field) => (
              <div className="form-fill-field" key={field.id}>
                <label>
                  {field.label}
                  {field.required && <em>*</em>}
                </label>
                {field.type === "text" && (
                  <input
                    value={String(answers[field.id] || "")}
                    maxLength={500}
                    placeholder="请输入"
                    onChange={(event) =>
                      setAnswers({ ...answers, [field.id]: event.target.value })
                    }
                  />
                )}
                {field.type === "textarea" && (
                  <textarea
                    rows={4}
                    value={String(answers[field.id] || "")}
                    maxLength={5000}
                    placeholder="请输入"
                    onChange={(event) =>
                      setAnswers({ ...answers, [field.id]: event.target.value })
                    }
                  />
                )}
                {field.type === "select" && (
                  <select
                    value={String(answers[field.id] || "")}
                    onChange={(event) =>
                      setAnswers({ ...answers, [field.id]: event.target.value })
                    }
                  >
                    <option value="">请选择</option>
                    {field.options.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                )}
                {(field.type === "radio" || field.type === "checkbox") && (
                  <div className="form-fill-options">
                    {field.options.map((option) => (
                      <label key={option}>
                        <input
                          type={field.type}
                          name={field.id}
                          checked={
                            field.type === "checkbox"
                              ? Array.isArray(answers[field.id]) &&
                                (answers[field.id] as string[]).includes(option)
                              : answers[field.id] === option
                          }
                          onChange={(event) => {
                            if (field.type === "checkbox") {
                              const current = Array.isArray(answers[field.id])
                                ? (answers[field.id] as string[])
                                : [];
                              setAnswers({
                                ...answers,
                                [field.id]: event.target.checked
                                  ? [...current, option]
                                  : current.filter((value) => value !== option),
                              });
                            } else
                              setAnswers({ ...answers, [field.id]: option });
                          }}
                        />
                        <span>{option}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {submitStatus && (
              <div
                className={
                  "form-submit-status " +
                  (submitStatus.startsWith("已提交") ? "success" : "")
                }
              >
                {submitStatus}
              </div>
            )}
            <button type="submit" className="form-submit">
              <Send size={15} />
              提交回复
            </button>
            <small>提交后会保存到当前团队空间，填写内容对空间成员可见。</small>
          </form>
        </div>
      ) : (
        <FormResponses
          content={content}
          canEdit={canEdit}
          onDelete={(responseId) =>
            onChange({
              ...content,
              responses: content.responses.filter(
                (response) => response.id !== responseId
              ),
            })
          }
        />
      )}
    </div>
  );
}

function FormResponses({
  content,
  canEdit,
  onDelete,
}: {
  content: FormContent;
  canEdit: boolean;
  onDelete: (id: string) => void;
}) {
  if (!content.responses.length)
    return (
      <div className="form-responses-empty">
        <ListChecks size={34} />
        <h2>还没有收到回复</h2>
        <p>切换到「预览与填写」，提交一次后会在这里汇总。</p>
      </div>
    );
  return (
    <div className="form-responses">
      <div className="form-responses-summary">
        <div>
          <strong>{content.responses.length}</strong>
          <span>份回复</span>
        </div>
        <div>
          <strong>{content.fields.length}</strong>
          <span>个问题</span>
        </div>
        <p>
          最近提交：
          {timeLabel(
            content.responses[content.responses.length - 1].submittedAt
          )}
        </p>
      </div>
      <div className="form-response-list">
        {content.responses
          .slice()
          .reverse()
          .map((response, index) => (
            <article className="form-response-card" key={response.id}>
              <header>
                <div>
                  <span className="response-number">
                    #{content.responses.length - index}
                  </span>
                  <strong>{response.by}</strong>
                  <time>{timeLabel(response.submittedAt)}</time>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    aria-label="删除这份回复"
                    onClick={() => {
                      if (
                        window.confirm("确定删除这份回复吗？删除后无法恢复。")
                      )
                        onDelete(response.id);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </header>
              <dl>
                {content.fields.map((field) => (
                  <div key={field.id}>
                    <dt>{field.label}</dt>
                    <dd>{response.answers[field.id] || <em>未填写</em>}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))}
      </div>
    </div>
  );
}

/* ============================== 思维导图 ============================== */
type MindmapContent = Extract<
  ArtifactContent,
  { nodes: Array<{ parentId: string | null }> }
>;

function MindmapWorkspace({
  content,
  canEdit,
  onChange,
}: {
  content: MindmapContent;
  canEdit: boolean;
  onChange: (next: ArtifactContent) => void;
}) {
  const [selectedId, setSelectedId] = useState("root");
  const selected =
    content.nodes.find((node) => node.id === selectedId) || content.nodes[0];
  const childrenOf = useCallback(
    (parentId: string | null) =>
      content.nodes.filter((node) => node.parentId === parentId),
    [content.nodes]
  );

  function addChild(parentId: string) {
    const parent =
      content.nodes.find((node) => node.id === parentId) || content.nodes[0];
    const child = {
      id: newId("n"),
      parentId: parent.id,
      text: "新分支",
      color: (parent.color + 1) % 6,
    };
    onChange({ ...content, nodes: [...content.nodes, child] });
    setSelectedId(child.id);
  }
  function updateText(nodeId: string, text: string) {
    onChange({
      ...content,
      nodes: content.nodes.map((node) =>
        node.id === nodeId ? { ...node, text } : node
      ),
    });
  }
  function removeNode(nodeId: string) {
    if (nodeId === content.nodes[0].id) return;
    const remove = new Set([nodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of content.nodes)
        if (
          node.parentId &&
          remove.has(node.parentId) &&
          !remove.has(node.id)
        ) {
          remove.add(node.id);
          changed = true;
        }
    }
    onChange({
      ...content,
      nodes: content.nodes.filter((node) => !remove.has(node.id)),
    });
    setSelectedId(content.nodes[0].id);
  }
  function recolor() {
    if (!selected) return;
    onChange({
      ...content,
      nodes: content.nodes.map((node) =>
        node.id === selected.id
          ? { ...node, color: (node.color + 1) % 6 }
          : node
      ),
    });
  }

  function NodeCard({
    node,
    root = false,
  }: {
    node: MindmapContent["nodes"][number];
    root?: boolean;
  }) {
    const active = node.id === selected?.id;
    return (
      <div
        className={
          "map-node tone-" +
          (node.color % 6) +
          (root ? " root" : "") +
          (active ? " selected" : "")
        }
        onClick={(event) => {
          event.stopPropagation();
          setSelectedId(node.id);
        }}
      >
        <input
          aria-label={root ? "中心主题" : "分支内容"}
          value={node.text}
          maxLength={500}
          disabled={!canEdit}
          onChange={(event) => updateText(node.id, event.target.value)}
          onFocus={() => setSelectedId(node.id)}
          style={{
            width:
              Math.max(
                root ? 90 : 70,
                Math.min(230, (node.text.length + 2) * 15)
              ) + "px",
          }}
        />
        {canEdit && (
          <button
            type="button"
            className="map-add-child"
            aria-label={"为 " + (node.text || "节点") + " 添加子节点"}
            title="添加子节点"
            onClick={(event) => {
              event.stopPropagation();
              addChild(node.id);
            }}
          >
            <Plus size={13} />
          </button>
        )}
      </div>
    );
  }
  function Branch({ node }: { node: MindmapContent["nodes"][number] }) {
    const children = childrenOf(node.id);
    return (
      <div className="map-branch">
        <i className="map-edge" />
        <div className="map-branch-body">
          <NodeCard node={node} />
          {children.length > 0 && (
            <div className="map-children">
              {children.map((child) => (
                <Branch key={child.id} node={child} />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }
  const root = content.nodes[0];
  const rootChildren = childrenOf(root.id);
  return (
    <div className="map-workspace">
      <div className="map-toolbar">
        <div>
          <strong>{content.title}</strong>
          <span>
            {content.nodes.length} 个节点 · 点击节点后可以继续添加分支
          </span>
        </div>
        {canEdit && (
          <div className="map-toolbar-actions">
            <button
              type="button"
              onClick={() => addChild(selected?.id || root.id)}
            >
              <Plus size={15} />
              添加子节点
            </button>
            <button type="button" onClick={recolor}>
              <span className="color-dot" />
              换个颜色
            </button>
            <button
              type="button"
              className="danger"
              disabled={selected?.id === root.id}
              onClick={() => selected && removeNode(selected.id)}
            >
              <Trash2 size={14} />
              删除节点
            </button>
          </div>
        )}
      </div>
      <div className="map-canvas" onClick={() => setSelectedId(root.id)}>
        <div className="map-tree">
          <NodeCard node={root} root />
          {rootChildren.length > 0 && (
            <div className="map-children root-children">
              {rootChildren.map((child) => (
                <Branch key={child.id} node={child} />
              ))}
            </div>
          )}
        </div>
        {canEdit && (
          <div className="map-hint">
            <Plus size={13} />
            把鼠标移到节点上，点击右上角的加号可以继续延伸分支
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================== 流程图 ============================== */
type FlowchartContent = Extract<
  ArtifactContent,
  { nodes: Array<{ note: string }> }
>;

function FlowchartWorkspace({
  content,
  canEdit,
  onChange,
}: {
  content: FlowchartContent;
  canEdit: boolean;
  onChange: (next: ArtifactContent) => void;
}) {
  const [selectedId, setSelectedId] = useState(content.nodes[0]?.id || "");
  function update(
    nodeId: string,
    patch: Partial<FlowchartContent["nodes"][number]>
  ) {
    onChange({
      ...content,
      nodes: content.nodes.map((node) =>
        node.id === nodeId ? { ...node, ...patch } : node
      ),
    });
  }
  function add(type: FlowchartContent["nodes"][number]["type"]) {
    if (content.nodes.length >= 120) return;
    const node = {
      id: newId("f"),
      type,
      text:
        type === "decision"
          ? "是否满足条件？"
          : type === "start"
          ? "开始"
          : type === "end"
          ? "结束"
          : "新步骤",
      note: "",
    };
    onChange({ ...content, nodes: [...content.nodes, node] });
    setSelectedId(node.id);
  }
  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= content.nodes.length) return;
    const nodes = [...content.nodes];
    [nodes[index], nodes[target]] = [nodes[target], nodes[index]];
    onChange({ ...content, nodes });
  }
  return (
    <div className="flow-workspace">
      <div className="flow-toolbar">
        <div>
          <strong>{content.title}</strong>
          <span>{content.nodes.length} 个步骤 · 从开始到结束整理工作流程</span>
        </div>
        {canEdit && (
          <div className="flow-add-actions">
            <span>添加节点</span>
            <button type="button" onClick={() => add("process")}>
              <Plus size={14} />
              处理步骤
            </button>
            <button type="button" onClick={() => add("decision")}>
              <Plus size={14} />
              判断节点
            </button>
            <button type="button" onClick={() => add("end")}>
              <Plus size={14} />
              结束
            </button>
          </div>
        )}
      </div>
      <div className="flow-canvas">
        <div className="flow-track">
          {content.nodes.map((node, index) => (
            <div
              className={
                "flow-item-wrap type-" +
                node.type +
                (selectedId === node.id ? " selected" : "")
              }
              key={node.id}
            >
              <article
                className={"flow-node type-" + node.type}
                onClick={() => setSelectedId(node.id)}
              >
                <div className="flow-node-head">
                  <span>
                    {node.type === "start"
                      ? "开始"
                      : node.type === "end"
                      ? "结束"
                      : node.type === "decision"
                      ? "判断"
                      : "步骤 " + (index + 1)}
                  </span>
                  {canEdit && (
                    <div>
                      <button
                        type="button"
                        aria-label="上移步骤"
                        disabled={index === 0}
                        onClick={(event) => {
                          event.stopPropagation();
                          move(index, -1);
                        }}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="下移步骤"
                        disabled={index === content.nodes.length - 1}
                        onClick={(event) => {
                          event.stopPropagation();
                          move(index, 1);
                        }}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="删除步骤"
                        onClick={(event) => {
                          event.stopPropagation();
                          onChange({
                            ...content,
                            nodes: content.nodes.filter(
                              (item) => item.id !== node.id
                            ),
                          });
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  aria-label="步骤名称"
                  rows={2}
                  value={node.text}
                  maxLength={500}
                  disabled={!canEdit}
                  placeholder="输入步骤名称…"
                  onChange={(event) =>
                    update(node.id, { text: event.target.value })
                  }
                />
                <input
                  aria-label="步骤说明"
                  value={node.note}
                  maxLength={1000}
                  disabled={!canEdit}
                  placeholder="补充说明（可选）"
                  onChange={(event) =>
                    update(node.id, { note: event.target.value })
                  }
                />
                {node.type === "decision" && (
                  <div className="flow-decision-labels">
                    <span>是 ↓</span>
                    <span>否 → 调整后重新提交</span>
                  </div>
                )}
              </article>
              {index < content.nodes.length - 1 && (
                <div className="flow-connector">
                  <i />
                  <span />
                  <b>↓</b>
                </div>
              )}
            </div>
          ))}
          {canEdit && (
            <button
              type="button"
              className="flow-add-tail"
              onClick={() => add("process")}
            >
              <Plus size={16} />
              <span>继续添加步骤</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================== 白板 ============================== */
type WhiteboardContent = Extract<
  ArtifactContent,
  { notes: Array<{ x: number }> }
>;
const NOTE_COLORS = ["yellow", "blue", "pink", "green", "purple", "orange"];

function WhiteboardWorkspace({
  content,
  canEdit,
  onChange,
}: {
  content: WhiteboardContent;
  canEdit: boolean;
  onChange: (next: ArtifactContent) => void;
}) {
  const [selectedId, setSelectedId] = useState(content.notes[0]?.id || "");
  const dragRef = useRef<{
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const selected = content.notes.find((note) => note.id === selectedId);

  function addNote() {
    if (content.notes.length >= 500) return;
    const index = content.notes.length;
    const note = {
      id: newId("w"),
      x: 90 + (index % 5) * 46,
      y: 80 + (index % 4) * 52,
      text: "写下想法…",
      color: index % NOTE_COLORS.length,
    };
    onChange({ ...content, notes: [...content.notes, note] });
    setSelectedId(note.id);
  }
  function update(
    id: string,
    patch: Partial<WhiteboardContent["notes"][number]>
  ) {
    onChange({
      ...content,
      notes: content.notes.map((note) =>
        note.id === id ? { ...note, ...patch } : note
      ),
    });
  }
  function startDrag(
    event: React.PointerEvent,
    note: WhiteboardContent["notes"][number]
  ) {
    if (!canEdit) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      id: note.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: note.x,
      originY: note.y,
    };
    setSelectedId(note.id);
  }
  function moveDrag(event: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = content.notes.find((note) => note.id === drag.id);
    if (!current) return;
    update(drag.id, {
      x: Math.max(
        0,
        Math.min(1600, Math.round(drag.originX + event.clientX - drag.startX))
      ),
      y: Math.max(
        0,
        Math.min(1000, Math.round(drag.originY + event.clientY - drag.startY))
      ),
    });
  }
  function endDrag(event: React.PointerEvent) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }
  return (
    <div className="board-workspace">
      <div className="board-toolbar">
        <div>
          <strong>{content.title}</strong>
          <span>{content.notes.length} 张便签 · 拖动便签顶部可以自由移动</span>
        </div>
        {canEdit && (
          <div className="board-tools">
            <button type="button" className="board-add" onClick={addNote}>
              <Plus size={15} />
              添加便签
            </button>
            {selected && (
              <div className="board-colors" aria-label="便签颜色">
                {NOTE_COLORS.map((color, index) => (
                  <button
                    type="button"
                    key={color}
                    className={
                      color + (selected.color === index ? " active" : "")
                    }
                    aria-label={"切换为" + color + "便签"}
                    title={"颜色 " + (index + 1)}
                    onClick={() => update(selected.id, { color: index })}
                  />
                ))}
              </div>
            )}
            {selected && (
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onChange({
                    ...content,
                    notes: content.notes.filter(
                      (note) => note.id !== selected.id
                    ),
                  });
                  setSelectedId("");
                }}
              >
                <Trash2 size={14} />
                删除便签
              </button>
            )}
          </div>
        )}
      </div>
      <div className="board-scroll">
        <div
          className="board-surface"
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {content.notes.map((note) => (
            <article
              key={note.id}
              className={
                "board-note color-" +
                (note.color % NOTE_COLORS.length) +
                (selectedId === note.id ? " selected" : "")
              }
              style={{ left: note.x, top: note.y }}
              onClick={() => setSelectedId(note.id)}
            >
              <div
                className="board-note-handle"
                onPointerDown={(event) => startDrag(event, note)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
              >
                <GripHorizontal size={15} />
                <span>{canEdit ? "拖动" : ""}</span>
              </div>
              <textarea
                aria-label="便签内容"
                value={note.text}
                maxLength={3000}
                disabled={!canEdit}
                onChange={(event) =>
                  update(note.id, { text: event.target.value })
                }
              />
              {canEdit && (
                <button
                  type="button"
                  className="board-note-delete"
                  aria-label="删除便签"
                  onClick={(event) => {
                    event.stopPropagation();
                    onChange({
                      ...content,
                      notes: content.notes.filter(
                        (item) => item.id !== note.id
                      ),
                    });
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </article>
          ))}
          {!content.notes.length && (
            <div className="board-empty">
              <StickyNote size={38} />
              <h3>白板还是空的</h3>
              <p>还没有便签。</p>
              {canEdit && (
                <button type="button" onClick={addNote}>
                  <Plus size={15} />
                  添加第一张便签
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
