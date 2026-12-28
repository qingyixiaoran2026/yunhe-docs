"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  ClipboardList,
  FileText,
  FileUp,
  FolderPlus,
  LayoutGrid,
  LoaderCircle,
  Network,
  Plus,
  Search,
  Sparkles,
  StickyNote,
  Table,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import "./create-center.css";

type TypeId =
  | "document"
  | "sheet"
  | "form"
  | "mindmap"
  | "flowchart"
  | "whiteboard";
type DetailKind = TypeId | "folder";

type Template = { id: string; label: string; hint: string };
type CreationType = {
  id: TypeId;
  label: string;
  short: string;
  description: string;
  templates: Template[];
};

const CREATION_TYPES: CreationType[] = [
  {
    id: "document",
    label: "在线文档",
    short: "文档",
    description: "支持富文本排版、多人实时编辑、评论和历史版本。",
    templates: [
      { id: "blank", label: "空白文档", hint: "从一张白纸开始" },
      { id: "meeting", label: "会议纪要", hint: "议题、结论与行动项" },
      { id: "plan", label: "项目计划", hint: "目标、里程碑与分工" },
      { id: "weekly", label: "本周周报", hint: "完成、风险与下周计划" },
      { id: "okr", label: "OKR 目标", hint: "目标与关键结果" },
      { id: "review", label: "项目复盘", hint: "结果、经验与行动项" },
      { id: "prd", label: "产品需求文档", hint: "目标、场景、功能与验收" },
      { id: "proposal", label: "项目方案", hint: "背景、方案、计划与预算" },
      { id: "activity", label: "活动策划", hint: "主题、流程、分工与预案" },
      { id: "reading", label: "读书笔记", hint: "观点、摘录、思考与行动" },
    ],
  },
  {
    id: "sheet",
    label: "在线表格",
    short: "表格",
    description: "支持公式、多工作表、图表与协作软锁，适合排期、预算和清单。",
    templates: [
      { id: "blank", label: "空白表格", hint: "从第一个单元格开始" },
      { id: "tasks", label: "任务清单", hint: "负责人、优先级和状态" },
      { id: "budget", label: "预算与支出", hint: "预算、实际支出和差额公式" },
      { id: "schedule", label: "项目排期", hint: "阶段、事项与起止时间" },
      { id: "attendance", label: "考勤记录", hint: "姓名、日期和签到签退" },
    ],
  },
  {
    id: "form",
    label: "在线收集表",
    short: "收集表",
    description:
      "自由设计问题和选项，成员可以直接填写，回复会汇总在同一份表里。",
    templates: [
      { id: "blank", label: "空白收集表", hint: "姓名与补充说明起步" },
      { id: "activity", label: "活动报名", hint: "姓名、联系方式和身份" },
      { id: "feedback", label: "意见收集", hint: "满意度与改进建议" },
    ],
  },
  {
    id: "mindmap",
    label: "思维导图",
    short: "思维导图",
    description: "用分支图整理主题、知识点和任务拆解。",
    templates: [
      { id: "blank", label: "空白导图", hint: "从中心主题开始" },
      { id: "project", label: "项目规划", hint: "目标、任务、分工与风险" },
      { id: "study", label: "学习计划", hint: "目标、资料与实践复盘" },
    ],
  },
  {
    id: "flowchart",
    label: "流程图",
    short: "流程图",
    description: "用节点和连线绘制步骤、判断与分支。",
    templates: [
      { id: "blank", label: "空白流程图", hint: "开始、下一步与结束" },
      { id: "approval", label: "审批流程", hint: "提交、审核、判断与归档" },
      { id: "onboarding", label: "新成员加入", hint: "从申请到开始协作" },
    ],
  },
  {
    id: "whiteboard",
    label: "智能白板",
    short: "白板",
    description: "在画布上放置便签、文字和图形，适合讨论与方案整理。",
    templates: [
      { id: "blank", label: "空白白板", hint: "先贴一张便签" },
      { id: "brainstorm", label: "想法白板", hint: "问题、能力、实验与风险" },
    ],
  },
];

const TYPE_LABEL: Record<DetailKind, string> = {
  document: "在线文档",
  sheet: "在线表格",
  form: "在线收集表",
  mindmap: "思维导图",
  flowchart: "流程图",
  whiteboard: "智能白板",
  folder: "文件夹",
};

const DEFAULT_NAME: Record<DetailKind, string> = {
  document: "未命名文档",
  sheet: "未命名表格",
  form: "未命名收集表",
  mindmap: "未命名思维导图",
  flowchart: "未命名流程图",
  whiteboard: "未命名白板",
  folder: "新建文件夹",
};

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{
    id: "recommend" | TypeId | "folder" | "upload" | "import";
    label: string;
    icon: typeof LayoutGrid;
  }>;
}> = [
  {
    label: "在线创作",
    items: [
      { id: "recommend", label: "推荐", icon: LayoutGrid },
      { id: "document", label: "文档", icon: FileText },
      { id: "sheet", label: "表格", icon: Table },
      { id: "form", label: "收集表", icon: ClipboardList },
      { id: "mindmap", label: "思维导图", icon: Network },
      { id: "flowchart", label: "流程图", icon: Workflow },
      { id: "whiteboard", label: "智能白板", icon: StickyNote },
    ],
  },
  {
    label: "整理与导入",
    items: [
      { id: "folder", label: "文件夹", icon: FolderPlus },
      { id: "upload", label: "上传文件", icon: Upload },
      { id: "import", label: "导入文档", icon: FileUp },
    ],
  },
];

function TypeIcon({ type, size = 24 }: { type: DetailKind; size?: number }) {
  const icons: Record<DetailKind, typeof FileText> = {
    document: FileText,
    sheet: Table,
    form: ClipboardList,
    mindmap: Network,
    flowchart: Workflow,
    whiteboard: StickyNote,
    folder: FolderPlus,
  };
  const Icon = icons[type];
  return <Icon size={size} strokeWidth={1.8} />;
}

function PreviewArt({
  type,
  template,
  compact = false,
}: {
  type: DetailKind;
  template: string;
  compact?: boolean;
}) {
  if (type === "document") {
    return (
      <div className={"cc-preview-doc " + (compact ? "compact" : "")}>
        <i className="title" />
        <i />
        <i />
        <i className="short" />
        <b>
          {template === "meeting"
            ? "会议信息"
            : template === "plan"
            ? "项目目标"
            : template === "weekly"
            ? "本周完成"
            : template === "okr"
            ? "目标 O"
            : template === "review"
            ? "项目复盘"
            : ""}
        </b>
        <i />
        <i className="short" />
      </div>
    );
  }
  if (type === "sheet") {
    const labels =
      template === "budget"
        ? ["类别", "预算", "实际", "差额"]
        : template === "schedule"
        ? ["阶段", "事项", "负责人", "状态"]
        : template === "attendance"
        ? ["姓名", "日期", "签到", "签退"]
        : ["任务", "负责人", "状态", "截止"];
    return (
      <div className={"cc-preview-sheet " + (compact ? "compact" : "")}>
        <div className="head">
          {labels.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        {[0, 1, 2].map((row) => (
          <div key={row}>
            {labels.map((label, col) => (
              <span
                key={label}
                className={row === 0 && col === 0 ? "filled" : ""}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (type === "form") {
    return (
      <div className={"cc-preview-form " + (compact ? "compact" : "")}>
        <strong>
          {template === "feedback"
            ? "意见与建议收集"
            : template === "activity"
            ? "活动报名"
            : "未命名收集表"}
        </strong>
        <div>
          <i />
          <span />
        </div>
        <div>
          <i />
          <span />
        </div>
        <span className="cc-preview-form-submit" aria-hidden="true">
          提交
        </span>
      </div>
    );
  }
  if (type === "mindmap") {
    return (
      <div className={"cc-preview-map " + (compact ? "compact" : "")}>
        <span className="root">
          {template === "project"
            ? "项目规划"
            : template === "study"
            ? "学习计划"
            : "中心主题"}
        </span>
        <i className="line one" />
        <i className="line two" />
        <i className="line three" />
        <span className="branches">
          <b>目标</b>
          <b>任务</b>
          <b>分工</b>
        </span>
      </div>
    );
  }
  if (type === "flowchart") {
    return (
      <div className={"cc-preview-flow " + (compact ? "compact" : "")}>
        <span className="start">开始</span>
        <i />
        <span className="process">处理步骤</span>
        <i />
        <span className="decision">是否通过？</span>
        <i />
        <span className="end">结束</span>
      </div>
    );
  }
  if (type === "folder")
    return (
      <div className="cc-preview-folder">
        <FolderPlus size={compact ? 28 : 46} strokeWidth={1.4} />
      </div>
    );
  return (
    <div className={"cc-preview-board " + (compact ? "compact" : "")}>
      <span className="note a">想法一</span>
      <span className="note b">用户需求</span>
      <span className="note c">下一步</span>
      <span className="note d">待确认</span>
    </div>
  );
}

type Props = {
  open: boolean;
  parentName?: string;
  busy: boolean;
  onClose: () => void;
  onCreateDocument: (name: string, template: string) => Promise<void>;
  onCreateSheet: (name: string, template: string) => Promise<void>;
  onCreateArtifact: (
    type: "form" | "mindmap" | "flowchart" | "whiteboard",
    name: string,
    template: string
  ) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
  onUpload: () => void;
};

export default function CreateCenter({
  open,
  parentName,
  busy,
  onClose,
  onCreateDocument,
  onCreateSheet,
  onCreateArtifact,
  onCreateFolder,
  onUpload,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [nav, setNav] = useState<
    "recommend" | DetailKind | "upload" | "import"
  >("recommend");
  const [detail, setDetail] = useState<DetailKind | null>(null);
  const [template, setTemplate] = useState("blank");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(
      () =>
        dialogRef.current
          ?.querySelector<HTMLElement>("input,button:not([disabled])")
          ?.focus(),
      40
    );
    return () => {
      window.clearTimeout(timer);
      previous?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (detail) {
          setDetail(null);
          setNav("recommend");
        } else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, detail, onClose]);

  const normalizedQuery = query.trim().toLowerCase();
  const matchedTypes = useMemo(
    () =>
      CREATION_TYPES.filter(
        (type) =>
          !normalizedQuery ||
          type.label.includes(normalizedQuery) ||
          type.short.includes(normalizedQuery) ||
          type.description.toLowerCase().includes(normalizedQuery) ||
          type.templates.some((item) =>
            item.label.toLowerCase().includes(normalizedQuery)
          )
      ),
    [normalizedQuery]
  );
  const matchedTemplates = useMemo(
    () =>
      CREATION_TYPES.flatMap((type) =>
        type.templates
          .filter(
            (item) =>
              !normalizedQuery ||
              item.label.toLowerCase().includes(normalizedQuery) ||
              item.hint.toLowerCase().includes(normalizedQuery)
          )
          .map((item) => ({ ...item, type: type.id, typeLabel: type.label }))
      ),
    [normalizedQuery]
  );

  function openDetail(kind: DetailKind, templateId = "blank") {
    setDetail(kind);
    setTemplate(templateId);
    setName(DEFAULT_NAME[kind]);
    setNav(kind === "folder" ? "folder" : kind);
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
  }

  function chooseNav(id: "recommend" | DetailKind | "upload" | "import") {
    setQuery("");
    if (id === "upload") {
      onClose();
      onUpload();
      return;
    }
    if (id === "import") {
      onClose();
      window.location.assign("/import");
      return;
    }
    setDetail(null);
    setNav(id);
  }

  function resolveTemplateName(kind: DetailKind, item: Template) {
    const defaultForTemplate =
      item.id === "blank" ? DEFAULT_NAME[kind] : item.label;
    const prevTemplates =
      kind !== "folder"
        ? CREATION_TYPES.find((t) => t.id === kind)?.templates || []
        : [];
    const isAutoName =
      !name.trim() ||
      name === DEFAULT_NAME[kind] ||
      prevTemplates.some((t) => t.label === name);
    return isAutoName ? defaultForTemplate : name;
  }

  async function performCreate(
    kind: DetailKind,
    targetName: string,
    targetTemplate: string
  ) {
    const trimmed = targetName.trim();
    if (busy || !trimmed) return;
    if (kind === "document") await onCreateDocument(trimmed, targetTemplate);
    else if (kind === "sheet") await onCreateSheet(trimmed, targetTemplate);
    else if (kind === "folder") await onCreateFolder(trimmed);
    else await onCreateArtifact(kind, trimmed, targetTemplate);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!detail) return;
    await performCreate(detail, name, template);
  }

  if (!open) return null;
  const activeType =
    detail && detail !== "folder"
      ? CREATION_TYPES.find((type) => type.id === detail)
      : null;
  const activeTemplate =
    activeType?.templates.find((item) => item.id === template) ||
    activeType?.templates[0];

  return (
    <div
      className="cc-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="create-center"
        role="dialog"
        aria-modal="true"
        aria-label="新建"
      >
        <header className="cc-header">
          <div className="cc-heading">
            <span className="cc-heading-mark">
              <Plus size={19} />
            </span>
            <div>
              <h2>新建</h2>
              <p>
                {parentName
                  ? "将创建在当前文件夹：" + parentName
                  : "选择一个类型，或从模板开始"}
              </p>
            </div>
          </div>
          <label className="cc-search">
            <Search size={17} />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setNav("recommend");
                setDetail(null);
              }}
              placeholder="搜索类型或模板，例如：周报、预算、流程图"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
              >
                <X size={14} />
              </button>
            )}
          </label>
          <button
            type="button"
            className="cc-close"
            aria-label="关闭新建面板"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>

        <div className="cc-body">
          <nav className="cc-nav" aria-label="新建类型">
            {NAV_GROUPS.map((group) => (
              <div className="cc-nav-group" key={group.label}>
                <span>{group.label}</span>
                {group.items.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={
                      nav === item.id && !detail
                        ? "active"
                        : detail === item.id
                        ? "active"
                        : ""
                    }
                    onClick={() => chooseNav(item.id)}
                  >
                    <item.icon size={17} />
                    <span>{item.label}</span>
                    {[
                      "document",
                      "sheet",
                      "form",
                      "mindmap",
                      "flowchart",
                      "whiteboard",
                    ].includes(item.id) && <ChevronRight size={13} />}
                  </button>
                ))}
              </div>
            ))}
            <div className="cc-nav-tip">
              <Sparkles size={15} />
              <p>所有在线内容都会自动保存，并可在团队空间里协作。</p>
            </div>
          </nav>

          <main className={"cc-main" + (detail ? " is-detail" : "")}>
            {detail ? (
              <form className="cc-detail" onSubmit={submit}>
                <div className="cc-detail-scroll">
                  <button
                    type="button"
                    className="cc-back"
                    onClick={() => {
                      setDetail(null);
                      setNav("recommend");
                    }}
                  >
                    <ArrowLeft size={15} />
                    返回全部类型
                  </button>
                  <div className="cc-detail-grid">
                    <div className="cc-detail-form">
                      <div className="cc-detail-title">
                        <span className={"cc-type-icon tone-" + detail}>
                          <TypeIcon type={detail} />
                        </span>
                        <div>
                          <span>
                            {detail === "folder" ? "整理文件" : "新建"}
                          </span>
                          <h3>{TYPE_LABEL[detail]}</h3>
                        </div>
                      </div>
                      <p className="cc-detail-desc">
                        {activeType?.description ||
                          "创建一个文件夹，把同一项目的文件放在一起，后续可以随时移动和重命名。"}
                      </p>
                      <label className="cc-name-field">
                        <span>
                          {detail === "folder" ? "文件夹名称" : "名称"}
                        </span>
                        <input
                          ref={inputRef}
                          value={name}
                          onChange={(event) => setName(event.target.value)}
                          maxLength={180}
                          placeholder={"请输入" + TYPE_LABEL[detail] + "名称"}
                          required
                        />
                      </label>
                      {activeType && (
                        <div className="cc-template-picker">
                          <div className="cc-field-heading">
                            <span>选择模板</span>
                            <small>
                              {activeType.templates.length} 个可用模板 ·
                              双击可直接创建
                            </small>
                          </div>
                          <div className="cc-template-options">
                            {activeType.templates.map((item) => (
                              <button
                                type="button"
                                key={item.id}
                                className={
                                  template === item.id ? "selected" : ""
                                }
                                onClick={() => {
                                  setTemplate(item.id);
                                  setName(resolveTemplateName(detail, item));
                                }}
                                onDoubleClick={() => {
                                  const nextName = resolveTemplateName(
                                    detail,
                                    item
                                  );
                                  setTemplate(item.id);
                                  setName(nextName);
                                  void performCreate(detail, nextName, item.id);
                                }}
                              >
                                <span className="cc-option-thumb">
                                  <PreviewArt
                                    type={detail as TypeId}
                                    template={item.id}
                                    compact
                                  />
                                </span>
                                <span>
                                  <strong>{item.label}</strong>
                                  <small>{item.hint}</small>
                                </span>
                                {template === item.id && (
                                  <i>
                                    <Check size={11} />
                                  </i>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="cc-detail-preview">
                      <span className="cc-preview-label">效果预览</span>
                      <div className={"cc-preview-stage tone-" + detail}>
                        <PreviewArt type={detail} template={template} />
                      </div>
                      <div className="cc-preview-copy">
                        <strong>
                          {detail === "folder"
                            ? "把同一项目的资料收在一起"
                            : activeTemplate?.label || TYPE_LABEL[detail]}
                        </strong>
                        <p>
                          {detail === "folder"
                            ? "文件夹可以包含在线文档、表格、画布和上传的文件，团队成员会按空间权限访问。"
                            : activeTemplate?.hint ||
                              "创建后可随时修改名称和内容。"}
                        </p>
                      </div>
                      <ul className="cc-preview-points">
                        <li>
                          <Check size={14} />
                          自动保存到当前团队空间
                        </li>
                        <li>
                          <Check size={14} />
                          可设置协作权限与分享
                        </li>
                        <li>
                          <Check size={14} />
                          支持电脑与手机浏览器
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
                <div className="cc-detail-actions">
                  <span className="cc-detail-summary">
                    {activeTemplate
                      ? `已选模板：${activeTemplate.label}`
                      : parentName
                      ? `将创建在「${parentName}」`
                      : "将创建在当前工作空间"}
                  </span>
                  <div className="cc-detail-buttons">
                    <button
                      type="button"
                      className="cc-secondary"
                      onClick={() => {
                        setDetail(null);
                        setNav("recommend");
                      }}
                      disabled={busy}
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="cc-primary"
                      disabled={busy || !name.trim()}
                    >
                      {busy ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <Plus size={16} />
                      )}
                      创建并打开
                    </button>
                  </div>
                </div>
              </form>
            ) : (
              <>
                {nav === "recommend" && !normalizedQuery ? (
                  <>
                    <div className="cc-welcome">
                      <div>
                        <span>新建</span>
                        <h3>选择要创建的内容</h3>
                        <p>
                          文档、表格、收集表、思维导图、流程图和白板都会保存在当前空间，可随时设置分享与协作权限。
                        </p>
                      </div>
                      <div className="cc-welcome-art">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                    <section className="cc-section">
                      <div className="cc-section-head">
                        <h3>在线创作</h3>
                        <span>{CREATION_TYPES.length} 种类型</span>
                      </div>
                      <div className="cc-type-grid">
                        {CREATION_TYPES.map((type) => (
                          <button
                            type="button"
                            key={type.id}
                            className="cc-type-card"
                            onClick={() => openDetail(type.id)}
                          >
                            <span className={"cc-type-icon tone-" + type.id}>
                              <TypeIcon type={type.id} />
                            </span>
                            <span>
                              <strong>{type.label}</strong>
                              <small>
                                {type.templates.some(
                                  (item) => item.id !== "blank"
                                )
                                  ? type.templates.length + " 个模板"
                                  : "自由创作"}
                              </small>
                            </span>
                            <ChevronRight size={16} />
                          </button>
                        ))}
                      </div>
                    </section>
                    <section className="cc-section">
                      <div className="cc-section-head">
                        <h3>精选模板</h3>
                        <button
                          type="button"
                          onClick={() => setNav("document")}
                        >
                          查看全部
                          <ChevronRight size={13} />
                        </button>
                      </div>
                      <div className="cc-featured-row">
                        {CREATION_TYPES.flatMap((type) =>
                          type.templates
                            .filter((item) => item.id !== "blank")
                            .slice(0, 1)
                            .map((item) => (
                              <button
                                type="button"
                                className="cc-feature-card"
                                key={type.id}
                                onClick={() => openDetail(type.id, item.id)}
                              >
                                <span
                                  className={
                                    "cc-feature-preview tone-" + type.id
                                  }
                                >
                                  <PreviewArt
                                    type={type.id}
                                    template={item.id}
                                    compact
                                  />
                                </span>
                                <span>
                                  <small>{type.label}</small>
                                  <strong>{item.label}</strong>
                                  <p>{item.hint}</p>
                                </span>
                              </button>
                            ))
                        )}
                      </div>
                    </section>
                    <section className="cc-quick-row">
                      <button
                        type="button"
                        onClick={() => openDetail("folder")}
                      >
                        <span>
                          <FolderPlus size={19} />
                        </span>
                        <div>
                          <strong>新建文件夹</strong>
                          <small>整理项目资料</small>
                        </div>
                        <ChevronRight size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onUpload();
                        }}
                      >
                        <span>
                          <Upload size={19} />
                        </span>
                        <div>
                          <strong>上传本地文件</strong>
                          <small>单个文件最大 20 MB</small>
                        </div>
                        <ChevronRight size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          window.location.assign("/import");
                        }}
                      >
                        <span>
                          <FileUp size={19} />
                        </span>
                        <div>
                          <strong>导入 Word / Markdown</strong>
                          <small>转为可协作的在线文档</small>
                        </div>
                        <ChevronRight size={15} />
                      </button>
                    </section>
                  </>
                ) : (
                  <>
                    {normalizedQuery ? (
                      <div className="cc-results-head">
                        <div>
                          <h3>搜索结果</h3>
                          <p>
                            “{query.trim()}” · 找到 {matchedTypes.length}{" "}
                            种类型、{matchedTemplates.length} 个模板
                          </p>
                        </div>
                        <button type="button" onClick={() => setQuery("")}>
                          清除搜索
                        </button>
                      </div>
                    ) : (
                      <div className="cc-category-head">
                        <div>
                          <span>
                            {nav === "folder" ? "整理文件" : "在线创作"}
                          </span>
                          <h3>
                            {nav === "folder"
                              ? "文件夹"
                              : CREATION_TYPES.find((type) => type.id === nav)
                                  ?.label}
                          </h3>
                          <p>
                            {nav === "folder"
                              ? "把同一项目的文件放在一起，之后可以移动、重命名或移入回收站。"
                              : CREATION_TYPES.find((type) => type.id === nav)
                                  ?.description}
                          </p>
                        </div>
                        {nav !== "folder" && (
                          <button
                            type="button"
                            className="cc-primary"
                            onClick={() => openDetail(nav as TypeId)}
                          >
                            <Plus size={15} />
                            新建空白
                            {TYPE_LABEL[nav as TypeId].replace("在线", "")}
                          </button>
                        )}
                      </div>
                    )}
                    {normalizedQuery && matchedTypes.length > 0 && (
                      <section className="cc-section">
                        <div className="cc-section-head">
                          <h3>类型</h3>
                        </div>
                        <div className="cc-type-grid compact">
                          {matchedTypes.map((type) => (
                            <button
                              type="button"
                              key={type.id}
                              className="cc-type-card"
                              onClick={() => openDetail(type.id)}
                            >
                              <span className={"cc-type-icon tone-" + type.id}>
                                <TypeIcon type={type.id} />
                              </span>
                              <span>
                                <strong>{type.label}</strong>
                                <small>{type.templates.length} 个模板</small>
                              </span>
                              <ChevronRight size={16} />
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                    {nav === "folder" && !normalizedQuery ? (
                      <div className="cc-folder-create">
                        <div className="cc-folder-illustration">
                          <FolderPlus size={56} strokeWidth={1.35} />
                        </div>
                        <h3>用一个清晰的文件夹整理资料</h3>
                        <p>
                          可以把在线文档、表格、白板和上传的附件放进同一个项目文件夹。
                        </p>
                        <button
                          type="button"
                          className="cc-primary"
                          onClick={() => openDetail("folder")}
                        >
                          <Plus size={16} />
                          新建文件夹
                        </button>
                      </div>
                    ) : (normalizedQuery
                        ? matchedTemplates
                        : (
                            CREATION_TYPES.find((type) => type.id === nav)
                              ?.templates || []
                          ).map((item) => ({
                            ...item,
                            type: nav as TypeId,
                            typeLabel: TYPE_LABEL[nav as TypeId],
                          }))
                      ).length > 0 ? (
                      <section className="cc-section">
                        <div className="cc-section-head">
                          <h3>{normalizedQuery ? "模板" : "选择一个模板"}</h3>
                          <span>点击即可继续设置名称</span>
                        </div>
                        <div className="cc-template-grid">
                          {(normalizedQuery
                            ? matchedTemplates
                            : (
                                CREATION_TYPES.find((type) => type.id === nav)
                                  ?.templates || []
                              ).map((item) => ({
                                ...item,
                                type: nav as TypeId,
                                typeLabel: TYPE_LABEL[nav as TypeId],
                              }))
                          ).map((item) => (
                            <button
                              type="button"
                              className="cc-template-card"
                              key={item.type + item.id}
                              onClick={() => openDetail(item.type, item.id)}
                            >
                              <span
                                className={
                                  "cc-template-visual tone-" + item.type
                                }
                              >
                                <PreviewArt
                                  type={item.type}
                                  template={item.id}
                                />
                              </span>
                              <span className="cc-template-info">
                                <span>
                                  <small>{item.typeLabel}</small>
                                  {item.id === "blank" && <em>空白</em>}
                                </span>
                                <strong>{item.label}</strong>
                                <p>{item.hint}</p>
                              </span>
                              <span className="cc-template-go">
                                <Plus size={15} />
                              </span>
                            </button>
                          ))}
                        </div>
                      </section>
                    ) : (
                      <div className="cc-no-results">
                        <Search size={28} />
                        <h3>没有找到匹配的类型或模板</h3>
                        <p>换一个关键词，或从左侧选择一种在线内容开始。</p>
                        <button type="button" onClick={() => setQuery("")}>
                          显示全部
                        </button>
                      </div>
                    )}
                    {!normalizedQuery && nav !== "folder" && (
                      <section className="cc-inline-tools">
                        <button
                          type="button"
                          onClick={() => openDetail("folder")}
                        >
                          <FolderPlus size={17} />
                          <span>
                            <strong>先建一个文件夹</strong>
                            <small>把接下来创建的内容整理到一起</small>
                          </span>
                          <ChevronRight size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onUpload();
                          }}
                        >
                          <Upload size={17} />
                          <span>
                            <strong>上传已有文件</strong>
                            <small>图片、PDF、压缩包或其他附件</small>
                          </span>
                          <ChevronRight size={14} />
                        </button>
                      </section>
                    )}
                  </>
                )}
              </>
            )}
          </main>
        </div>
      </section>
    </div>
  );
}
