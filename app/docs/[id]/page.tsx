"use client";
import {
  lazy,
  Suspense,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Collaboration from "@tiptap/extension-collaboration";
import Placeholder from "@tiptap/extension-placeholder";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  CalendarClock,
  Check,
  CheckCheck,
  Cloud,
  Code,
  Code2,
  Columns3,
  Copy,
  Download,
  FileText,
  Heading,
  Highlighter,
  History,
  Image as ImageIcon,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  LoaderCircle,
  Menu,
  Merge,
  MessageSquare,
  Minus,
  Paintbrush,
  Palette,
  Printer,
  Quote,
  Redo2,
  RefreshCw,
  Rows3,
  Send,
  Search,
  Share2,
  Sparkles,
  Split,
  Strikethrough,
  Table as TableIcon,
  Trash2,
  Underline,
  Undo2,
  Users,
  X,
} from "lucide-react";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TextStyleKit } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import ImageExtension from "@tiptap/extension-image";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
const lowlight = createLowlight(common);

const CODE_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: "", label: "自动检测" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "java", label: "Java" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "xml", label: "HTML / XML" },
  { value: "css", label: "CSS" },
  { value: "scss", label: "SCSS" },
  { value: "bash", label: "Bash / Shell" },
  { value: "yaml", label: "YAML" },
  { value: "markdown", label: "Markdown" },
  { value: "php", label: "PHP" },
  { value: "ruby", label: "Ruby" },
  { value: "swift", label: "Swift" },
  { value: "kotlin", label: "Kotlin" },
  { value: "diff", label: "Diff" },
  { value: "plaintext", label: "纯文本" },
];

type SlashCommand = {
  id: string;
  label: string;
  hint: string;
  keywords: string;
  badge: string;
};

const SLASH_COMMANDS: SlashCommand[] = [
  { id: "h1", label: "一级标题", hint: "大号章节标题", keywords: "h1 heading 标题 一级", badge: "H1" },
  { id: "h2", label: "二级标题", hint: "中号小节标题", keywords: "h2 heading 标题 二级", badge: "H2" },
  { id: "h3", label: "三级标题", hint: "三级子标题", keywords: "h3 heading 标题 三级", badge: "H3" },
  { id: "bullet", label: "无序列表", hint: "项目符号列表", keywords: "ul bullet list 无序 列表", badge: "•" },
  { id: "ordered", label: "有序列表", hint: "数字编号列表", keywords: "ol ordered list 有序 编号 列表", badge: "1." },
  { id: "todo", label: "任务清单", hint: "可勾选的待办事项", keywords: "todo task check 待办 清单 任务", badge: "☑" },
  { id: "code", label: "代码块", hint: "支持多语言语法高亮", keywords: "code codeblock 代码 代码块", badge: "</>" },
  { id: "quote", label: "引用块", hint: "引用一段说明文字", keywords: "quote blockquote 引用", badge: "“”" },
  { id: "callout", label: "提示框", hint: "突出显示重点提示", keywords: "callout tip note 提示 重点", badge: "!" },
  { id: "table", label: "插入表格", hint: "3 × 3 含表头表格", keywords: "table 表格", badge: "⊞" },
  { id: "hr", label: "分割线", hint: "水平分隔章节内容", keywords: "hr divider line 分割线", badge: "—" },
  { id: "image", label: "插入图片", hint: "上传本地图片到正文", keywords: "image img photo 图片", badge: "图" },
  { id: "date", label: "当前日期", hint: "插入今天的中文日期", keywords: "date today 日期 今天", badge: "日" },
];

// 在图片节点上记录宽度与对齐方式，协作同步和导出都会保留这些属性。
const DocumentImage = ImageExtension.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: 100,
        parseHTML: (element: HTMLElement) =>
          Math.min(
            100,
            Math.max(20, Number(element.getAttribute("data-width")) || 100)
          ),
        renderHTML: (attributes: Record<string, unknown>) => {
          const width = Math.min(
            100,
            Math.max(20, Number(attributes.width) || 100)
          );
          return { "data-width": String(width), style: "width:" + width + "%" };
        },
      },
      align: {
        default: "center",
        parseHTML: (element: HTMLElement) =>
          ["left", "center", "right"].includes(
            element.getAttribute("data-align") || ""
          )
            ? element.getAttribute("data-align")
            : "center",
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-align": attributes.align || "center",
        }),
      },
    };
  },
});
// 行距作为全局属性写入段落/标题，协作同步与 HTML 导出都会保留。
const LineHeight = Extension.create({
  name: "lineHeight",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading"],
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element: HTMLElement) =>
              element.style.lineHeight || null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.lineHeight
                ? { style: "line-height:" + String(attributes.lineHeight) }
                : {},
          },
        },
      },
    ];
  },
});

const DOCUMENT_FONTS = [
  { value: "Microsoft YaHei", label: "微软雅黑" },
  { value: "SimSun", label: "宋体" },
  { value: "SimHei", label: "黑体" },
  { value: "KaiTi", label: "楷体" },
  { value: "FangSong", label: "仿宋" },
  { value: "PingFang SC", label: "苹方" },
  { value: "Songti SC", label: "宋体-简" },
  { value: "Arial", label: "Arial" },
  { value: "Georgia", label: "Georgia" },
  { value: "Consolas", label: "Consolas" },
];
const fontFamilyName = (value: unknown) =>
  String(value || "")
    .replace(/["']/g, "")
    .split(",")[0]
    .trim();

import { Plugin } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";
import { apiRequest, DocumentSync, type SyncState } from "../document-sync";
import {
  commentHighlightKey,
  encodeCommentAnchor,
  decodeCommentAnchor,
  buildCommentDecorations,
  type AnchoredComment,
} from "../comment-anchors";
import NotificationBell from "../../NotificationBell";
import RemoteCursors from "../RemoteCursors";
import ActionDialog, { type ActionDialogSpec } from "../../ActionDialog";
import {
  connectRealtime,
  type RealtimeConnection,
  type RealtimeStatus,
} from "../../realtime";
import "../editor.css";
import "../export.css";
const FindReplace = lazy(() => import("../FindReplace"));
const LinkEditor = lazy(() => import("../LinkEditor"));
const ExportDialog = lazy(() => import("../ExportDialog"));
const HistoryPanel = lazy(() => import("../HistoryPanel"));
const SharePanel = lazy(() => import("../SharePanel"));
const AiPanel = lazy(() => import("../AiPanel"));
type Comment = {
  id: string;
  body: string;
  userId: string;
  authorName: string;
  parentId?: string | null;
  resolvedAt?: string | null;
  anchorText?: string | null;
  anchorStart?: string | null;
  anchorEnd?: string | null;
  createdAt: string;
};
// 正文内联批注高亮：装饰位置由 Yjs RelativePosition 解析得到，纯编辑事务时按 ProseMirror 映射跟随移动。
const CommentHighlights = Extension.create<{
  onCommentClick: (commentId: string) => void;
}>({
  name: "commentHighlights",
  addOptions() {
    return { onCommentClick: () => undefined };
  },
  addProseMirrorPlugins() {
    const options = this.options;
    return [
      new Plugin<DecorationSet>({
        key: commentHighlightKey,
        props: {
          decorations(state) {
            return commentHighlightKey.getState(state) ?? DecorationSet.empty;
          },
          handleClick(_view, _pos, event) {
            const host =
              event.target instanceof Element
                ? event.target.closest("[data-comment-id]")
                : null;
            const commentId = host?.getAttribute("data-comment-id");
            if (commentId) options.onCommentClick(commentId);
            return false;
          },
        },
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(commentHighlightKey) as
              | DecorationSet
              | undefined;
            if (meta) return meta;
            return tr.docChanged ? set.map(tr.mapping, tr.doc) : set;
          },
        },
      }),
    ];
  },
});
function ToolbarButton({
  label,
  icon,
  onClick,
  active = false,
  disabled = false,
  more = false,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  more?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={(active ? "active " : "") + (more ? "more-tool" : "")}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
    </button>
  );
}
export default function DocumentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return <DocumentEditor key={id} id={id} />;
}
function DocumentEditor({ id }: { id: string }) {
  const [sync, setSync] = useState<SyncState>({
    ready: false,
    connected: false,
    pending: 0,
    error: "",
    role: "viewer",
    userId: "",
    document: null,
    workspaceId: "",
    workspaceName: "",
    presence: [],
    savedAt: null,
  });
  const [engine] = useState(() => new DocumentSync(id, setSync));
  useEffect(() => {
    void engine.start();
    return () => engine.stop();
  }, [engine]);
  if (!sync.ready)
    return (
      <div className="document-opening">
        <FileText size={35} />
        <h1>云合文档</h1>
        <p>{sync.error || "正在读取文档与协作记录…"}</p>
        {sync.error ? (
          <>
            <button onClick={engine.retry}>重试连接</button>
            <a
              className="login-required"
              href={"/login?return_to=" + encodeURIComponent("/docs/" + id)}
            >
              登录并打开
            </a>
            <a href="/">返回首页</a>
          </>
        ) : (
          <LoaderCircle className="spin" size={22} />
        )}
      </div>
    );
  return <DocumentView id={id} engine={engine} sync={sync} />;
}
function DocumentView({
  id,
  engine,
  sync,
}: {
  id: string;
  engine: DocumentSync;
  sync: SyncState;
}) {
  const [name, setName] = useState(""),
    [naming, setNaming] = useState(false),
    [commentOpen, setCommentOpen] = useState(
      () =>
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).get("comments") === "1"
    ),
    [comments, setComments] = useState<Comment[]>([]),
    [comment, setComment] = useState(""),
    [sending, setSending] = useState(false),
    [share, setShare] = useState(false),
    [notice, setNotice] = useState(""),
    [zoom, setZoom] = useState(100),
    [replyTo, setReplyTo] = useState(""),
    [reply, setReply] = useState(""),
    [sendingReply, setSendingReply] = useState(false),
    [showResolved, setShowResolved] = useState(false),
    [members, setMembers] = useState<
      { id: string; name: string; email: string; role: string }[]
    >([]),
    [mentions, setMentions] = useState<string[]>([]),
    [mentionOpen, setMentionOpen] = useState(false),
    [anchor, setAnchor] = useState(""),
    [anchorRange, setAnchorRange] = useState<{
      anchorStart: string;
      anchorEnd: string;
    } | null>(null),
    [activeCommentId, setActiveCommentId] = useState<string | null>(null),
    [editingComment, setEditingComment] = useState<{
      id: string;
      body: string;
    } | null>(null);
  const [findOpen, setFindOpen] = useState(false),
    [linkOpen, setLinkOpen] = useState(false),
    [exportOpen, setExportOpen] = useState(false),
    [historyOpen, setHistoryOpen] = useState(false),
    [aiOpen, setAiOpen] = useState(false),
    [fileMenuOpen, setFileMenuOpen] = useState(false),
    [outlineOpen, setOutlineOpen] = useState(false),
    [ribbonTab, setRibbonTab] = useState<"home" | "insert" | "page" | "review">(
      "home"
    ),
    [painterArmed, setPainterArmed] = useState(false);
  const [commentsLoadedFor, setCommentsLoadedFor] = useState(""),
    [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("closed"),
    [dialogSpec, setDialogSpec] = useState<ActionDialogSpec | null>(null);
  const commentsLoading = commentOpen && sync.ready && commentsLoadedFor !== id;
  const [docStats, setDocStats] = useState<{
    characters: number;
    paragraphs: number;
    pages: number;
    headings: { level: number; text: string }[];
  }>({ characters: 0, paragraphs: 0, pages: 1, headings: [] });
  const closeFind = useCallback(() => setFindOpen(false), []),
    closeLink = useCallback(() => setLinkOpen(false), []),
    closeExport = useCallback(() => setExportOpen(false), []),
    closeHistory = useCallback(() => setHistoryOpen(false), []),
    closeAi = useCallback(() => setAiOpen(false), []);
  const confirmAction = useCallback(
    (title: string, message: string, confirmLabel = "删除") =>
      new Promise<boolean>((resolve) => {
        setDialogSpec({
          kind: "confirm",
          title,
          message,
          confirmLabel,
          danger: true,
          resolve,
        });
      }),
    []
  );
  const editingTitle = useRef(false),
    skipRename = useRef(false),
    nameRef = useRef<HTMLInputElement>(null),
    imageInput = useRef<HTMLInputElement>(null),
    composerRef = useRef<HTMLTextAreaElement>(null),
    realtimeRef = useRef<RealtimeConnection | null>(null);
  const painterRef = useRef<{
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    color: string;
    highlightColor: string;
    fontFamily: string;
    fontSize: string;
    textAlign: string;
    heading: number;
    lineHeight: string;
  } | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false),
    [replaceImage, setReplaceImage] = useState(false);
  const [slashMenu, setSlashMenu] = useState<{
    from: number;
    to: number;
    query: string;
    top: number;
    left: number;
  } | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [bubbleBar, setBubbleBar] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [codeBar, setCodeBar] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const slashMenuRef = useRef<{
    menu: typeof slashMenu;
    items: SlashCommand[];
    index: number;
    run: (cmd: SlashCommand) => void;
  }>({ menu: null, items: [], index: 0, run: () => {} });
  const editor = useEditor({
    immediatelyRender: false,
    editable: false,
    extensions: [
      StarterKit.configure({
        undoRedo: false,
        link: { openOnClick: false },
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({ lowlight }),
      TextStyleKit.configure({}),
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
      DocumentImage.configure({
        inline: false,
        allowBase64: false,
        HTMLAttributes: { class: "document-image" },
      }),
      LineHeight,
      TaskList,
      TaskItem.configure({ nested: true }),
      Collaboration.configure({ document: engine.doc, field: "default" }),
      Placeholder.configure({ placeholder: "开始输入正文，输入 / 快捷插入内容…" }),
      CommentHighlights.configure({
        onCommentClick: (commentId) => {
          setCommentOpen(true);
          setActiveCommentId(commentId);
        },
      }),
    ],
    editorProps: {
      attributes: {
        class: "document-prose",
        role: "textbox",
        "aria-label": "文档正文",
        "aria-multiline": "true",
      },
      handleKeyDown: (_view, event) => {
        const current = slashMenuRef.current;
        if (!current.menu || event.isComposing) return false;
        if (event.key === "Escape") {
          event.preventDefault();
          setSlashMenu(null);
          return true;
        }
        if (event.key === "ArrowDown" && current.items.length) {
          event.preventDefault();
          setSlashIndex((idx) => (idx + 1) % current.items.length);
          return true;
        }
        if (event.key === "ArrowUp" && current.items.length) {
          event.preventDefault();
          setSlashIndex(
            (idx) => (idx - 1 + current.items.length) % current.items.length
          );
          return true;
        }
        if (
          (event.key === "Enter" || event.key === "Tab") &&
          current.items.length
        ) {
          event.preventDefault();
          const chosen =
            current.items[current.index % current.items.length] ||
            current.items[0];
          if (chosen) current.run(chosen);
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const direct = [...clipboard.files].filter((file) =>
          file.type.startsWith("image/")
        );
        const fromItems = [...clipboard.items]
          .filter(
            (item) => item.kind === "file" && item.type.startsWith("image/")
          )
          .map((item) => item.getAsFile())
          .filter((file): file is File => Boolean(file));
        const images = direct.length ? direct : fromItems;
        if (images.length) {
          event.preventDefault();
          for (const file of images) void insertImage(file);
          return true;
        }
        const html = clipboard.getData("text/html") || "";
        const sources = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)]
          .map((match) => match[1])
          .filter(Boolean);
        if (sources.length) {
          event.preventDefault();
          void (async () => {
            let inserted = false;
            for (const source of sources) {
              try {
                const response = await fetch(source);
                if (!response.ok) throw new Error("fetch failed");
                const blob = await response.blob();
                if (!blob.type.startsWith("image/"))
                  throw new Error("not image");
                const extension =
                  blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
                await insertImage(
                  new File([blob], "粘贴图片-" + Date.now() + "." + extension, {
                    type: blob.type,
                  })
                );
                inserted = true;
              } catch {
                /* 尝试下一张 */
              }
            }
            if (!inserted)
              setNotice(
                "无法读取剪贴板里的图片，请先保存到本地，再用工具栏“插入图片”。"
              );
          })();
          return true;
        }
        const text = html || clipboard.getData("text/plain") || "";
        if (new TextEncoder().encode(text).length > 48_000) {
          setNotice("一次粘贴内容较大，请分成较小段落后粘贴。");
          return true;
        }
        return false;
      },
      handleDrop: (_view, event, _slice, moved) => {
        if (moved) return false;
        const files = [...(event.dataTransfer?.files || [])].filter((file) =>
          file.type.startsWith("image/")
        );
        if (!files.length) return false;
        event.preventDefault();
        for (const file of files) void insertImage(file);
        return true;
      },
    },
  });
  const format = useEditorState({
    editor,
    selector: ({ editor }) => ({
      link: editor?.isActive("link"),
      bold: editor?.isActive("bold"),
      italic: editor?.isActive("italic"),
      underline: editor?.isActive("underline"),
      strike: editor?.isActive("strike"),
      bullet: editor?.isActive("bulletList"),
      ordered: editor?.isActive("orderedList"),
      quote: editor?.isActive("blockquote"),
      code: editor?.isActive("codeBlock"),
      codeLanguage: String(editor?.getAttributes("codeBlock").language || ""),
      inlineCode: editor?.isActive("code"),
      taskList: editor?.isActive("taskList"),
      heading: editor?.isActive("heading", { level: 1 })
        ? 1
        : editor?.isActive("heading", { level: 2 })
        ? 2
        : editor?.isActive("heading", { level: 3 })
        ? 3
        : 0,
      image: editor?.isActive("image"),
      table: editor?.isActive("table"),
      tableHeader: editor?.isActive("tableHeader"),
      color: String(editor?.getAttributes("textStyle").color || ""),
      fontSize: String(editor?.getAttributes("textStyle").fontSize || ""),
      fontFamily: String(editor?.getAttributes("textStyle").fontFamily || ""),
      highlightColor: String(editor?.getAttributes("highlight").color || ""),
      textAlign: String(
        (editor?.isActive("heading")
          ? editor?.getAttributes("heading")
          : editor?.getAttributes("paragraph")
        )?.textAlign || "left"
      ),
      lineHeight: String(
        (editor?.isActive("heading")
          ? editor?.getAttributes("heading")
          : editor?.getAttributes("paragraph")
        )?.lineHeight || ""
      ),
      hasSelection: !editor?.state.selection.empty,
      imageWidth: Math.min(
        100,
        Math.max(20, Number(editor?.getAttributes("image").width) || 100)
      ),
      imageAlign: String(editor?.getAttributes("image").align || "center"),
    }),
  });
  const canEdit = sync.ready && sync.role !== "viewer";
  const slashItems = slashMenu
    ? SLASH_COMMANDS.filter((item) => {
        const q = slashMenu.query.trim().toLowerCase();
        if (!q) return true;
        return (
          item.label.toLowerCase().includes(q) ||
          item.hint.toLowerCase().includes(q) ||
          item.keywords.toLowerCase().includes(q)
        );
      })
    : [];

  const runSlashCommand = useCallback(
    (cmd: SlashCommand) => {
      if (!editor || !slashMenu) return;
      const chain = editor
        .chain()
        .focus()
        .deleteRange({ from: slashMenu.from, to: slashMenu.to });
      switch (cmd.id) {
        case "h1":
          chain.toggleHeading({ level: 1 }).run();
          break;
        case "h2":
          chain.toggleHeading({ level: 2 }).run();
          break;
        case "h3":
          chain.toggleHeading({ level: 3 }).run();
          break;
        case "bullet":
          chain.toggleBulletList().run();
          break;
        case "ordered":
          chain.toggleOrderedList().run();
          break;
        case "todo":
          chain.toggleTaskList().run();
          break;
        case "code":
          chain.toggleCodeBlock().run();
          break;
        case "quote":
          chain.toggleBlockquote().run();
          break;
        case "callout":
          chain
            .insertContent({
              type: "blockquote",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "提示：" }],
                },
              ],
            })
            .run();
          break;
        case "table":
          chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          break;
        case "hr":
          chain.setHorizontalRule().run();
          break;
        case "image":
          chain.run();
          setReplaceImage(false);
          imageInput.current?.click();
          break;
        case "date":
          chain
            .insertContent(
              new Date().toLocaleDateString("zh-CN", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })
            )
            .run();
          break;
      }
      setSlashMenu(null);
      setSlashIndex(0);
    },
    [editor, slashMenu]
  );

  useEffect(() => {
    slashMenuRef.current = {
      menu: slashMenu,
      items: slashItems,
      index: slashIndex,
      run: runSlashCommand,
    };
  });

  // 同步斜杠命令菜单、选中浮动格式条与代码块语言浮条位置
  useEffect(() => {
    if (!editor) return;
    const syncOverlays = () => {
      if (!canEdit) {
        setSlashMenu(null);
        setBubbleBar(null);
        setCodeBar(null);
        return;
      }
      const { selection } = editor.state;
      const { $from, from, to, empty } = selection;

      // 1. 代码块语言选择浮条
      if (editor.isActive("codeBlock")) {
        setSlashMenu(null);
        setBubbleBar(null);
        try {
          const domAtPos = editor.view.domAtPos(from);
          const el =
            domAtPos.node instanceof Element
              ? domAtPos.node
              : domAtPos.node.parentElement;
          const pre = el?.closest("pre");
          if (pre) {
            const rect = pre.getBoundingClientRect();
            if (rect.bottom > 146 && rect.top < window.innerHeight - 40) {
              setCodeBar({
                top: Math.max(150, rect.top + 8),
                left: Math.min(window.innerWidth - 210, Math.max(16, rect.right - 196)),
              });
              return;
            }
          }
        } catch {
          /* ignore */
        }
        setCodeBar(null);
        return;
      }
      setCodeBar(null);

      // 2. 斜杠命令菜单（仅段落空选区）
      if (empty && $from.parent.type.name === "paragraph") {
        const textBefore = $from.parent.textBetween(
          0,
          $from.parentOffset,
          undefined,
          "\ufffc"
        );
        const match = /(?:^|\s)\/([^\s/]{0,20})$/.exec(textBefore);
        if (match) {
          const slashQuery = match[1] || "";
          const slashLen = slashQuery.length + 1;
          const startPos = from - slashLen;
          try {
            const coords = editor.view.coordsAtPos(from);
            const menuHeight = 320;
            const openAbove =
              coords.bottom + menuHeight > window.innerHeight - 36 &&
              coords.top - menuHeight > 148;
            setSlashMenu((prev) => {
              if (prev?.query !== slashQuery) setSlashIndex(0);
              return {
                from: startPos,
                to: from,
                query: slashQuery,
                top: openAbove
                  ? Math.max(150, coords.top - menuHeight - 6)
                  : coords.bottom + 6,
                left: Math.min(
                  window.innerWidth - 280,
                  Math.max(16, coords.left)
                ),
              };
            });
            setBubbleBar(null);
            return;
          } catch {
            /* ignore */
          }
        }
      }
      setSlashMenu(null);

      // 3. 选中文字浮动格式条
      if (!empty && !editor.isActive("image")) {
        try {
          const startCoords = editor.view.coordsAtPos(from);
          const endCoords = editor.view.coordsAtPos(to);
          const midX = (startCoords.left + endCoords.right) / 2;
          const barWidth = 376;
          const clampedLeft = Math.min(
            window.innerWidth - barWidth / 2 - 14,
            Math.max(barWidth / 2 + 14, midX)
          );
          const aboveTop = startCoords.top - 48;
          const top = aboveTop < 148 ? endCoords.bottom + 8 : aboveTop;
          setBubbleBar({ top, left: clampedLeft });
          return;
        } catch {
          /* ignore */
        }
      }
      setBubbleBar(null);
    };

    const onBlur = () => {
      window.setTimeout(() => {
        if (!editor.isFocused) {
          setSlashMenu(null);
          setBubbleBar(null);
        }
      }, 150);
    };

    editor.on("selectionUpdate", syncOverlays);
    editor.on("update", syncOverlays);
    editor.on("blur", onBlur);
    window.addEventListener("scroll", syncOverlays, true);
    window.addEventListener("resize", syncOverlays);
    return () => {
      editor.off("selectionUpdate", syncOverlays);
      editor.off("update", syncOverlays);
      editor.off("blur", onBlur);
      window.removeEventListener("scroll", syncOverlays, true);
      window.removeEventListener("resize", syncOverlays);
    };
  }, [editor, canEdit]);
  useEffect(() => {
    if (!fileMenuOpen) return;
    const close = () => setFileMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [fileMenuOpen]);
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const compute = () => {
      if (editor.isDestroyed) return;
      let characters = 0;
      let paragraphs = 0;
      const headings: { level: number; text: string }[] = [];
      editor.state.doc.descendants((node) => {
        if (node.isText && node.text) {
          characters += node.text.replace(/\s/g, "").length;
        } else if (node.type.name === "paragraph") {
          paragraphs += 1;
        } else if (node.type.name === "heading") {
          headings.push({
            level: Number(node.attrs?.level) || 2,
            text: node.textContent.trim() || "无标题",
          });
        }
      });
      const pages = Math.max(
        1,
        Math.ceil((editor.view.dom.scrollHeight + 120) / 1030)
      );
      setDocStats({ characters, paragraphs, pages, headings });
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(compute, 200);
    };
    compute();
    editor.on("update", schedule);
    return () => {
      clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor]);
  useEffect(() => {
    editor?.setEditable(canEdit);
  }, [editor, canEdit]);
  useEffect(() => {
    if (!sync.ready) return;
    const connection = connectRealtime(
      id,
      () => engine.retry(),
      (status) => {
        setRealtimeStatus(status);
        engine.setRealtimeOpen(status === "open");
      }
    );
    realtimeRef.current = connection;
    return () => {
      engine.setRealtimeOpen(false);
      connection.close();
      realtimeRef.current = null;
    };
  }, [id, sync.ready, engine]);
  useEffect(() => {
    const saved = () => realtimeRef.current?.send();
    window.addEventListener("yunhe:document-saved", saved);
    return () => window.removeEventListener("yunhe:document-saved", saved);
  }, []);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        share ||
        linkOpen ||
        exportOpen ||
        historyOpen
      )
        return;
      if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindOpen(true);
      }
      if (event.key.toLowerCase() === "k" && canEdit && editor?.isFocused) {
        event.preventDefault();
        setLinkOpen(true);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [editor, canEdit, share, linkOpen, exportOpen, historyOpen]);
  useEffect(() => {
    if (sync.document && !editingTitle.current) setName(sync.document.name);
  }, [sync.document]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!sync.ready || !canEdit || !editor) return;
    let saved = editor.getText().replace(/\s+/g, " ").trim();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let saving = false;
    // 编辑静默 30 秒后自动留档一次（连续输入会不断重置计时），比固定 4 分钟间隔更不容易丢失阶段性版本
    const takeSnapshot = async () => {
      if (!editor || editor.isDestroyed || saving) return;
      const text = editor.getText().replace(/\s+/g, " ").trim();
      if (!text || text === saved) return;
      saving = true;
      try {
        const content = JSON.stringify(editor.getJSON());
        await apiRequest(`/api/documents/${id}/versions`, {
          method: "POST",
          body: JSON.stringify({ content, kind: "auto" }),
        });
        saved = text;
      } catch {
        /* 自动版本失败不打扰写作，下一次静默期会重试 */
      } finally {
        saving = false;
      }
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void takeSnapshot(), 30000);
    };
    editor.on("update", schedule);
    return () => {
      clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor, canEdit, id, sync.ready]);
  useEffect(() => {
    if (!sync.ready) return;
    let active = true;
    const load = async (initial = false) => {
      try {
        const rows = await apiRequest<{ comments: Comment[] }>(
          `/api/files/${id}/comments`
        );
        if (active) setComments(rows.comments);
      } catch (error) {
        if (active)
          setNotice(error instanceof Error ? error.message : "评论加载失败");
      } finally {
        if (initial && active) setCommentsLoadedFor(id);
      }
    };
    void load(true);
    const timer = setInterval(() => {
      if (!document.hidden) void load(false);
    }, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, sync.ready]);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !sync.ready) return;
    const decorations = buildCommentDecorations(
      editor,
      comments as AnchoredComment[],
      activeCommentId
    );
    editor.view.dispatch(
      editor.state.tr.setMeta(commentHighlightKey, decorations)
    );
  }, [editor, sync.ready, comments, activeCommentId]);
  useEffect(() => {
    if (!activeCommentId) return;
    document
      .querySelector('[data-comment-card="' + activeCommentId + '"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeCommentId]);
  useEffect(() => {
    if (!editor || !sync.ready) return;
    const report = () => {
      try {
        const { from, to } = editor.state.selection;
        engine.setSelection(from, to);
      } catch {
        /* 编辑器尚未就绪 */
      }
    };
    report();
    editor.on("selectionUpdate", report);
    return () => {
      editor.off("selectionUpdate", report);
    };
  }, [editor, engine, sync.ready]);
  useEffect(() => {
    if (!commentOpen || !sync.ready) return;
    let active = true;
    const memberUrl = sync.workspaceId
      ? `/api/members?spaceId=${encodeURIComponent(sync.workspaceId)}`
      : `/api/members`;
    apiRequest<{
      members: { id: string; name: string; email: string; role: string }[];
    }>(memberUrl)
      .then((rows) => {
        if (active) setMembers(rows.members);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [commentOpen, sync.ready, sync.workspaceId]);
  useEffect(() => {
    if (!share) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShare(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [share]);
  async function rename() {
    editingTitle.current = false;
    if (skipRename.current) {
      skipRename.current = false;
      return;
    }
    if (!canEdit || !sync.document || name.trim() === sync.document.name)
      return;
    if (!name.trim()) {
      setName(sync.document.name);
      return;
    }
    setNaming(true);
    try {
      await apiRequest(`/api/files/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim() }),
      });
      engine.retry();
    } catch (error) {
      setName(sync.document.name);
      setNotice(error instanceof Error ? error.message : "重命名失败");
    } finally {
      setNaming(false);
    }
  }
  function selectionQuote() {
    if (!editor) return "";
    const { from, to } = editor.state.selection;
    if (from === to) return "";
    try {
      return editor.state.doc.textBetween(from, to, " ").trim().slice(0, 200);
    } catch {
      return "";
    }
  }
  function startInlineComment() {
    if (!canEdit || !editor) return;
    const { from, to } = editor.state.selection;
    if (from === to) {
      setNotice("请先选中要批注的文字。");
      return;
    }
    const range = encodeCommentAnchor(editor, from, to);
    setAnchor(selectionQuote());
    setAnchorRange(range);
    setActiveCommentId(null);
    setCommentOpen(true);
    setTimeout(() => composerRef.current?.focus(), 60);
  }
  function focusCommentAnchor(item: Comment) {
    setActiveCommentId(item.id);
    if (!editor) return;
    const range = decodeCommentAnchor(editor, item);
    if (range) {
      editor.chain().focus().setTextSelection(range).scrollIntoView().run();
      return;
    }
    if (item.anchorText) {
      revealAnchor(String(item.anchorText));
      return;
    }
    setNotice("这段文字已被修改，找不到原来的位置。");
  }
  function revealAnchor(text: string) {
    if (!editor || !text) return;
    let hit: { from: number; to: number } | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (hit || !node.isTextblock) return;
      const positions: number[] = [];
      let combined = "";
      node.descendants((child, relPos) => {
        if (child.isText && child.text) {
          for (let idx = 0; idx < child.text.length; idx += 1) {
            combined += child.text[idx];
            positions.push(pos + 1 + relPos + idx);
          }
        } else if (child.type.name === "hardBreak") {
          combined += " ";
          positions.push(pos + 1 + relPos);
        }
      });
      const matchIndex = combined.indexOf(text);
      if (matchIndex >= 0 && positions[matchIndex] !== undefined) {
        const endPos =
          (positions[matchIndex + text.length - 1] ?? positions[matchIndex]) +
          1;
        hit = { from: positions[matchIndex], to: endPos };
      }
      return false;
    });
    if (hit) {
      editor.chain().focus().setTextSelection(hit).scrollIntoView().run();
    } else {
      setNotice("这段文字已被修改，找不到原来的位置。");
    }
  }
  async function saveCommentEdit() {
    if (!editingComment || !editingComment.body.trim()) return;
    try {
      await apiRequest(`/api/files/${id}/comments/${editingComment.id}`, {
        method: "PATCH",
        body: JSON.stringify({ body: editingComment.body.trim() }),
      });
      setEditingComment(null);
      await reloadComments();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "评论保存失败");
    }
  }
  async function removeComment(commentId: string) {
    try {
      await apiRequest(`/api/files/${id}/comments/${commentId}`, {
        method: "DELETE",
      });
      setEditingComment(null);
      await reloadComments();
      setNotice("评论已删除。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "评论删除失败");
    }
  }
  async function sendComment(event: React.FormEvent) {
    event.preventDefault();
    if (!comment.trim() || sending) return;
    setSending(true);
    try {
      await apiRequest(`/api/files/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({
          body: comment.trim(),
          mentions,
          anchorText: anchor || null,
          anchorStart: anchor && anchorRange ? anchorRange.anchorStart : null,
          anchorEnd: anchor && anchorRange ? anchorRange.anchorEnd : null,
        }),
      });
      setComment("");
      setMentions([]);
      setAnchor("");
      setAnchorRange(null);
      setMentionOpen(false);
      await reloadComments();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "发送失败");
    } finally {
      setSending(false);
    }
  }
  async function insertImage(file: File, replace = false) {
    if (!file.size) return;
    if (file.size > 8 * 1024 * 1024) {
      setNotice("图片不能超过 8 MB。");
      return;
    }
    setUploadingImage(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/documents/" + id + "/images", {
        method: "POST",
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as {
        url?: string;
        name?: string;
        error?: string;
      };
      if (!response.ok || !data.url)
        throw new Error(data.error || "图片上传失败，请稍后重试。");
      if (replace && editor?.isActive("image")) {
        editor
          .chain()
          .focus()
          .updateAttributes("image", {
            src: data.url,
            alt: data.name || "图片",
          })
          .run();
        setNotice("图片已替换，宽度和对齐方式保持不变。");
      } else {
        editor
          ?.chain()
          .focus()
          .insertContent({
            type: "image",
            attrs: {
              src: data.url,
              alt: data.name || "图片",
              width: 100,
              align: "center",
            },
          })
          .run();
        setNotice("图片已插入正文，点击图片可以调宽度、对齐或删除。");
      }
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "图片上传失败，请稍后重试。"
      );
    } finally {
      setUploadingImage(false);
      setReplaceImage(false);
      if (imageInput.current) imageInput.current.value = "";
    }
  }
  function exportDocument() {
    setExportOpen(true);
  }
  async function reloadComments() {
    const rows = await apiRequest<{ comments: Comment[] }>(
      `/api/files/${id}/comments`
    );
    setComments(rows.comments);
  }
  async function sendReply(parentId: string) {
    if (!reply.trim() || sendingReply) return;
    setSendingReply(true);
    try {
      await apiRequest(`/api/files/${id}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: reply.trim(), parentId }),
      });
      setReply("");
      setReplyTo("");
      await reloadComments();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "回复失败");
    } finally {
      setSendingReply(false);
    }
  }
  async function resolveComment(commentId: string, resolved: boolean) {
    try {
      await apiRequest(`/api/files/${id}/comments/${commentId}`, {
        method: "PATCH",
        body: JSON.stringify({ resolved }),
      });
      await reloadComments();
      setNotice(resolved ? "讨论已标记为已解决。" : "讨论已重新打开。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "操作失败");
    }
  }
  const rootComments = comments.filter((c) => !c.parentId);
  const repliesOf = (threadId: string) =>
    comments.filter((c) => c.parentId === threadId);
  const resolvedCount = rootComments.filter((c) => c.resolvedAt).length;
  const visibleRoots = rootComments.filter(
    (c) => showResolved || !c.resolvedAt
  );

  function formatPainter() {
    if (!editor || !canEdit) return;
    if (!painterRef.current) {
      painterRef.current = {
        bold: Boolean(format?.bold),
        italic: Boolean(format?.italic),
        underline: Boolean(format?.underline),
        strike: Boolean(format?.strike),
        color: String(format?.color || ""),
        highlightColor: String(format?.highlightColor || ""),
        fontFamily: String(format?.fontFamily || ""),
        fontSize: String(format?.fontSize || ""),
        textAlign: String(format?.textAlign || "left"),
        heading: Number(format?.heading || 0),
        lineHeight: String(format?.lineHeight || ""),
      };
      setPainterArmed(true);
      setNotice("格式已复制。请选中目标文字，再点一次格式刷应用。");
      return;
    }
    const p = painterRef.current;
    const chain = editor.chain().focus();
    if (p.bold) chain.setBold();
    else chain.unsetBold();
    if (p.italic) chain.setItalic();
    else chain.unsetItalic();
    if (p.underline) chain.setUnderline();
    else chain.unsetUnderline();
    if (p.strike) chain.setStrike();
    else chain.unsetStrike();
    if (p.color) chain.setColor(p.color);
    else chain.unsetColor();
    if (p.highlightColor) chain.setHighlight({ color: p.highlightColor });
    else chain.unsetHighlight();
    if (p.fontFamily) chain.setFontFamily(p.fontFamily);
    else chain.unsetFontFamily();
    if (p.fontSize) chain.setFontSize(p.fontSize);
    else chain.unsetFontSize();
    if (p.heading) chain.setHeading({ level: p.heading as 1 | 2 | 3 });
    else chain.setParagraph();
    chain.setTextAlign(p.textAlign);
    if (p.lineHeight)
      chain.updateAttributes(p.heading ? "heading" : "paragraph", {
        lineHeight: p.lineHeight,
      });
    else
      chain.updateAttributes(p.heading ? "heading" : "paragraph", {
        lineHeight: null,
      });
    chain.run();
    painterRef.current = null;
    setPainterArmed(false);
    setNotice("已把复制的格式应用到选中文字。");
  }

  const status = !sync.ready
    ? "正在打开文档"
    : !sync.connected
    ? "连接已中断"
    : sync.pending
    ? sync.role === "viewer"
      ? "存在未同步修改"
      : "正在保存…"
    : naming
    ? "正在保存标题…"
    : "所有更改已保存";
  return (
    <div className={"document-app" + (outlineOpen ? " outline-open" : "")}>
      <div className="document-chrome">
        <header className="document-header">
          <a
            href="/"
            className="document-back"
            title="返回文档首页"
            aria-label="返回文档首页"
          >
            <ArrowLeft size={20} />
          </a>
          <div className="document-file-menu-wrap">
            <button
              type="button"
              className="icon-button document-file-trigger"
              aria-label="打开文件菜单"
              aria-haspopup="menu"
              aria-expanded={fileMenuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setFileMenuOpen((v) => !v);
              }}
            >
              <Menu size={19} />
            </button>
            {fileMenuOpen && (
              <div
                className="document-file-menu"
                role="menu"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    nameRef.current?.focus();
                  }}
                >
                  <FileText size={16} />
                  <span>重命名文档</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    setFindOpen(true);
                  }}
                >
                  <Search size={16} />
                  <span>查找与替换</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    setHistoryOpen(true);
                  }}
                  disabled={!sync.ready}
                >
                  <History size={16} />
                  <span>历史版本与回档</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    setCommentOpen((v) => !v);
                  }}
                >
                  <MessageSquare size={16} />
                  <span>评论与讨论</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    setOutlineOpen((v) => !v);
                  }}
                >
                  <List size={16} />
                  <span>{outlineOpen ? "隐藏文档目录" : "显示文档目录"}</span>
                </button>
                <div className="document-file-menu-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    exportDocument();
                  }}
                  disabled={!sync.ready}
                >
                  <Download size={16} />
                  <span>导出与下载</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
                    window.print();
                  }}
                >
                  <Printer size={16} />
                  <span>打印</span>
                </button>
              </div>
            )}
          </div>
          <span className="document-logo">
            <FileText size={22} />
          </span>
          <div className="document-title-area">
            <input
              ref={nameRef}
              aria-label="文档标题"
              value={name}
              placeholder="正在打开文档…"
              disabled={!canEdit || naming}
              maxLength={180}
              onFocus={() => (editingTitle.current = true)}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void rename()}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") {
                  skipRename.current = true;
                  setName(sync.document?.name || "");
                  editingTitle.current = false;
                  e.currentTarget.blur();
                }
              }}
            />
            <span
              className={
                "document-save " +
                (!sync.connected && sync.ready ? "offline" : "")
              }
              role="status"
            >
              {!sync.ready || sync.pending || naming ? (
                <LoaderCircle size={12} className="spin" />
              ) : sync.connected ? (
                <CheckCheck size={13} />
              ) : (
                <Cloud size={13} />
              )}{" "}
              {status}
            </span>
          </div>
          <div className="document-header-actions">
            <NotificationBell />
            <div
              className="presence-faces"
              role="group"
              aria-label={`${sync.presence.length} 位在线成员`}
            >
              {sync.presence.slice(0, 4).map((p, i) => (
                <span
                  key={p.userId}
                  className={"person-face p" + i}
                  title={p.name + " · " + p.clientCount + " 个窗口"}
                >
                  {p.name.slice(0, 1)}
                </span>
              ))}
              <span className="presence-count">
                <Users size={14} />
                {sync.presence.length}
              </span>
            </div>
            <button
              className="doc-button share"
              disabled={!sync.ready}
              onClick={() => setShare(true)}
            >
              <Share2 size={16} />
              <span>分享</span>
            </button>
          </div>
        </header>
        <nav className="document-ribbon-tabs" aria-label="功能选项卡">
          {(
            [
              ["home", "开始"],
              ["insert", "插入"],
              ["page", "页面"],
              ["review", "审阅"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={ribbonTab === key ? "active" : ""}
              onClick={() => setRibbonTab(key)}
            >
              {key === "review" && <Sparkles size={14} />} {label}
              {key === "review" ? "与 AI" : ""}
            </button>
          ))}
        </nav>
        <div
          className="format-toolbar document-ribbon-panel"
          role="toolbar"
          aria-label={
            (ribbonTab === "home"
              ? "开始"
              : ribbonTab === "insert"
              ? "插入"
              : ribbonTab === "page"
              ? "页面"
              : "审阅") + "功能区"
          }
        >
          {ribbonTab === "home" && (
            <>
              <ToolbarButton
                label="撤销"
                icon={<Undo2 size={17} />}
                disabled={!canEdit}
                onClick={() => editor?.chain().focus().undo().run()}
              />
              <ToolbarButton
                label="重做"
                icon={<Redo2 size={17} />}
                disabled={!canEdit}
                onClick={() => editor?.chain().focus().redo().run()}
              />
              <ToolbarButton
                label={painterArmed ? "应用格式刷" : "格式刷"}
                icon={<Paintbrush size={17} />}
                disabled={!canEdit}
                active={painterArmed}
                onClick={formatPainter}
              />
              <i />
              <select
                aria-label="段落样式"
                disabled={!canEdit}
                value={format?.heading || 0}
                onChange={(e) => {
                  const level = Number(e.target.value);
                  if (level)
                    editor
                      ?.chain()
                      .focus()
                      .toggleHeading({ level: level as 1 | 2 | 3 })
                      .run();
                  else editor?.chain().focus().setParagraph().run();
                }}
              >
                <option value="0">正文</option>
                <option value="1">标题 1</option>
                <option value="2">标题 2</option>
                <option value="3">标题 3</option>
              </select>
              <select
                aria-label="字体"
                title="字体"
                className="font-select"
                disabled={!canEdit}
                value={fontFamilyName(format?.fontFamily)}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value) editor?.chain().focus().setFontFamily(value).run();
                  else editor?.chain().focus().unsetFontFamily().run();
                }}
              >
                <option value="">默认字体</option>
                {DOCUMENT_FONTS.map((font) => (
                  <option key={font.value} value={font.value}>
                    {font.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="字号"
                title="字号"
                disabled={!canEdit}
                value={format?.fontSize || ""}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value) editor?.chain().focus().setFontSize(value).run();
                  else editor?.chain().focus().unsetFontSize().run();
                }}
              >
                <option value="">字号</option>
                <option value="12px">12</option>
                <option value="14px">14</option>
                <option value="16px">16</option>
                <option value="18px">18</option>
                <option value="22px">22</option>
                <option value="28px">28</option>
              </select>
              <i />
              <ToolbarButton
                label="加粗"
                icon={<Bold size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.bold)}
                onClick={() => editor?.chain().focus().toggleBold().run()}
              />
              <ToolbarButton
                label="斜体"
                icon={<Italic size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.italic)}
                onClick={() => editor?.chain().focus().toggleItalic().run()}
              />
              <ToolbarButton
                label="下划线"
                icon={<Underline size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.underline)}
                onClick={() => editor?.chain().focus().toggleUnderline().run()}
              />
              <ToolbarButton
                label="删除线"
                icon={<Strikethrough size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.strike)}
                onClick={() => editor?.chain().focus().toggleStrike().run()}
              />
              <label className="color-tool" title="文字颜色">
                <Palette size={16} />
                <input
                  type="color"
                  aria-label="文字颜色"
                  disabled={!canEdit}
                  value={format?.color || "#2f3d36"}
                  onChange={(e) =>
                    editor?.chain().focus().setColor(e.target.value).run()
                  }
                />
              </label>
              <label className="color-tool" title="高亮颜色">
                <Highlighter size={16} />
                <input
                  type="color"
                  aria-label="高亮颜色"
                  disabled={!canEdit}
                  value={format?.highlightColor || "#fff3a3"}
                  onChange={(e) =>
                    editor
                      ?.chain()
                      .focus()
                      .toggleHighlight({ color: e.target.value })
                      .run()
                  }
                />
              </label>
              <i />
              <ToolbarButton
                label="无序列表"
                icon={<List size={18} />}
                disabled={!canEdit}
                active={Boolean(format?.bullet)}
                onClick={() => editor?.chain().focus().toggleBulletList().run()}
              />
              <ToolbarButton
                label="有序列表"
                icon={<ListOrdered size={18} />}
                disabled={!canEdit}
                active={Boolean(format?.ordered)}
                onClick={() =>
                  editor?.chain().focus().toggleOrderedList().run()
                }
              />
              <ToolbarButton
                label="任务清单"
                icon={<ListTodo size={18} />}
                disabled={!canEdit}
                active={Boolean(format?.taskList)}
                onClick={() => editor?.chain().focus().toggleTaskList().run()}
              />
              <i />
              <ToolbarButton
                label="左对齐"
                icon={<AlignLeft size={17} />}
                disabled={!canEdit}
                active={format?.textAlign === "left"}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("left").run()
                }
              />
              <ToolbarButton
                label="居中"
                icon={<AlignCenter size={17} />}
                disabled={!canEdit}
                active={format?.textAlign === "center"}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("center").run()
                }
              />
              <ToolbarButton
                label="右对齐"
                icon={<AlignRight size={17} />}
                disabled={!canEdit}
                active={format?.textAlign === "right"}
                onClick={() =>
                  editor?.chain().focus().setTextAlign("right").run()
                }
              />
              <ToolbarButton
                label="清除文字格式"
                icon={<X size={16} />}
                disabled={!canEdit}
                onClick={() =>
                  editor
                    ?.chain()
                    .focus()
                    .unsetColor()
                    .unsetHighlight()
                    .unsetFontSize()
                    .unsetFontFamily()
                    .unsetAllMarks()
                    .run()
                }
              />
            </>
          )}
          {ribbonTab === "insert" && (
            <>
              <ToolbarButton
                label="插入或编辑链接"
                icon={<Link2 size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.link)}
                onClick={() => setLinkOpen(true)}
              />
              <ToolbarButton
                label={uploadingImage ? "正在上传图片…" : "插入图片"}
                icon={<ImageIcon size={17} />}
                disabled={!canEdit}
                onClick={() => imageInput.current?.click()}
              />
              <input
                ref={imageInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void insertImage(file, replaceImage);
                }}
              />
              <ToolbarButton
                label="插入表格"
                icon={<TableIcon size={17} />}
                disabled={!canEdit}
                onClick={() =>
                  editor
                    ?.chain()
                    .focus()
                    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                    .run()
                }
              />
              <ToolbarButton
                label="插入分割线"
                icon={<Minus size={17} />}
                disabled={!canEdit}
                onClick={() =>
                  editor?.chain().focus().setHorizontalRule().run()
                }
              />
              <ToolbarButton
                label="引用"
                icon={<Quote size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.quote)}
                onClick={() => editor?.chain().focus().toggleBlockquote().run()}
              />
              <ToolbarButton
                label="插入提示框"
                icon={<Lightbulb size={17} />}
                disabled={!canEdit}
                onClick={() =>
                  editor
                    ?.chain()
                    .focus()
                    .insertContent({
                      type: "blockquote",
                      content: [
                        {
                          type: "paragraph",
                          content: [{ type: "text", text: "提示：" }],
                        },
                      ],
                    })
                    .run()
                }
              />
              <ToolbarButton
                label="插入当前日期"
                icon={<CalendarClock size={17} />}
                disabled={!canEdit}
                onClick={() =>
                  editor
                    ?.chain()
                    .focus()
                    .insertContent(
                      new Date().toLocaleDateString("zh-CN", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      })
                    )
                    .run()
                }
              />
              <ToolbarButton
                label="代码块"
                icon={<Code size={18} />}
                disabled={!canEdit}
                active={Boolean(format?.code)}
                onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
              />
              <ToolbarButton
                label="行内代码"
                icon={<Code2 size={17} />}
                disabled={!canEdit}
                active={Boolean(format?.inlineCode)}
                onClick={() => editor?.chain().focus().toggleCode().run()}
              />
              {format?.table && (
                <>
                  <i />
                  <span className="ribbon-group-label">表格</span>
                  <ToolbarButton
                    label="下方加行"
                    icon={<Rows3 size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().addRowAfter().run()}
                  />
                  <ToolbarButton
                    label="右侧加列"
                    icon={<Columns3 size={16} />}
                    disabled={!canEdit}
                    onClick={() =>
                      editor?.chain().focus().addColumnAfter().run()
                    }
                  />
                  <ToolbarButton
                    label="删除行"
                    icon={<Rows3 size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().deleteRow().run()}
                  />
                  <ToolbarButton
                    label="删除列"
                    icon={<Columns3 size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().deleteColumn().run()}
                  />
                  <ToolbarButton
                    label="合并单元格"
                    icon={<Merge size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().mergeCells().run()}
                  />
                  <ToolbarButton
                    label="拆分单元格"
                    icon={<Split size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().splitCell().run()}
                  />
                  <ToolbarButton
                    label="切换表头"
                    icon={<Heading size={15} />}
                    disabled={!canEdit}
                    onClick={() =>
                      editor?.chain().focus().toggleHeaderRow().run()
                    }
                  />
                  <ToolbarButton
                    label="删除表格"
                    icon={<Trash2 size={16} />}
                    disabled={!canEdit}
                    onClick={() => editor?.chain().focus().deleteTable().run()}
                  />
                </>
              )}
            </>
          )}
          {ribbonTab === "page" && (
            <>
              <span className="ribbon-group-label">显示比例</span>
              <ToolbarButton
                label="缩小页面"
                icon={<span>−</span>}
                disabled={zoom <= 85}
                onClick={() => setZoom((z) => Math.max(85, z - 5))}
              />
              <select
                className="toolbar-zoom"
                aria-label="页面缩放"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
              >
                <option value={85}>85%</option>
                <option value={90}>90%</option>
                <option value={100}>100%</option>
                <option value={110}>110%</option>
                <option value={115}>115%</option>
                <option value={125}>125%</option>
              </select>
              <ToolbarButton
                label="放大页面"
                icon={<span>＋</span>}
                disabled={zoom >= 125}
                onClick={() => setZoom((z) => Math.min(125, z + 5))}
              />
              <i />
              <span className="ribbon-group-label">段落</span>
              <select
                aria-label="行距"
                title="行距"
                disabled={!canEdit}
                value={format?.lineHeight || ""}
                onChange={(e) => {
                  const value = e.target.value;
                  const type = editor?.isActive("heading")
                    ? "heading"
                    : "paragraph";
                  editor
                    ?.chain()
                    .focus()
                    .updateAttributes(type, { lineHeight: value || null })
                    .run();
                }}
              >
                <option value="">默认行距</option>
                <option value="1.0">1.0</option>
                <option value="1.3">1.3</option>
                <option value="1.5">1.5</option>
                <option value="1.8">1.8</option>
                <option value="2.0">2.0</option>
              </select>
              <button
                type="button"
                className="ribbon-text-button"
                onClick={() => {
                  if (document.fullscreenElement)
                    void document.exitFullscreen();
                  else void document.documentElement.requestFullscreen();
                }}
              >
                切换全屏
              </button>
            </>
          )}
          {ribbonTab === "review" && (
            <>
              <button
                type="button"
                className="ai-toolbar-button"
                disabled={!canEdit}
                onClick={() => setAiOpen(true)}
              >
                <Sparkles size={17} />
                <span>AI 助手</span>
                <small>润色 · 翻译 · 总结 · 公式</small>
              </button>
              <ToolbarButton
                label="为选中文字添加批注"
                icon={<MessageSquare size={17} />}
                disabled={!canEdit || !format?.hasSelection}
                onClick={startInlineComment}
              />
              <ToolbarButton
                label="查找与替换"
                icon={<Search size={17} />}
                active={findOpen}
                onClick={() => setFindOpen((v) => !v)}
              />
              <button
                type="button"
                className="ribbon-text-button"
                onClick={() => setCommentOpen((v) => !v)}
              >
                <MessageSquare size={15} />
                评论与讨论
              </button>
              <button
                type="button"
                className="ribbon-text-button"
                onClick={() => setHistoryOpen(true)}
                disabled={!sync.ready}
              >
                <History size={15} />
                历史版本
              </button>
              <span className="ribbon-review-stats">
                约 {docStats.pages} 页 · {docStats.characters} 字 ·{" "}
                {docStats.paragraphs} 段
              </span>
            </>
          )}
        </div>
      </div>
      {format?.image && (
        <div className="image-toolbar" role="toolbar" aria-label="图片设置">
          <span className="image-toolbar-label">图片</span>
          <div className="image-toolbar-group">
            <button
              type="button"
              aria-label="图片居左"
              title="居左"
              className={format.imageAlign === "left" ? "active" : ""}
              onClick={() =>
                editor
                  ?.chain()
                  .focus()
                  .updateAttributes("image", { align: "left" })
                  .run()
              }
            >
              <AlignLeft size={15} />
            </button>
            <button
              type="button"
              aria-label="图片居中"
              title="居中"
              className={format.imageAlign === "center" ? "active" : ""}
              onClick={() =>
                editor
                  ?.chain()
                  .focus()
                  .updateAttributes("image", { align: "center" })
                  .run()
              }
            >
              <AlignCenter size={15} />
            </button>
            <button
              type="button"
              aria-label="图片居右"
              title="居右"
              className={format.imageAlign === "right" ? "active" : ""}
              onClick={() =>
                editor
                  ?.chain()
                  .focus()
                  .updateAttributes("image", { align: "right" })
                  .run()
              }
            >
              <AlignRight size={15} />
            </button>
          </div>
          <div className="image-toolbar-group">
            <span>宽度</span>
            <input
              type="range"
              min={20}
              max={100}
              step={5}
              value={format.imageWidth}
              aria-label="图片宽度"
              onChange={(e) =>
                editor
                  ?.chain()
                  .focus()
                  .updateAttributes("image", { width: Number(e.target.value) })
                  .run()
              }
            />
            <b>{format.imageWidth}%</b>
          </div>
          <button
            type="button"
            aria-label="替换图片"
            onClick={() => {
              setReplaceImage(true);
              imageInput.current?.click();
            }}
          >
            <RefreshCw size={14} />
            替换
          </button>
          <button
            type="button"
            aria-label="删除图片"
            onClick={() => editor?.chain().focus().deleteSelection().run()}
          >
            <Trash2 size={14} />
            删除
          </button>
          <button
            type="button"
            aria-label="取消选中图片"
            title="取消选中"
            onClick={() => editor?.commands.blur()}
          >
            <X size={14} />
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        {findOpen && (
          <FindReplace editor={editor} canEdit={canEdit} onClose={closeFind} />
        )}
        {linkOpen && (
          <LinkEditor editor={editor} canEdit={canEdit} onClose={closeLink} />
        )}
        {exportOpen && (
          <ExportDialog
            editor={editor}
            id={id}
            title={name || "未命名文档"}
            pending={sync.pending}
            onClose={closeExport}
          />
        )}
        {historyOpen && (
          <HistoryPanel
            id={id}
            editor={editor}
            canEdit={canEdit}
            canRestore={sync.role === "owner"}
            onNotice={setNotice}
            onClose={closeHistory}
          />
        )}
        {aiOpen && (
          <AiPanel
            editor={editor}
            id={id}
            workspaceId={sync.workspaceId}
            canEdit={canEdit}
            onClose={closeAi}
            onNotice={setNotice}
          />
        )}
      </Suspense>
      {sync.error && (
        <div className="document-warning" role="alert">
          <Cloud size={16} />
          <span>{sync.error}</span>
          <button onClick={engine.retry}>
            <RefreshCw size={13} />
            重试
          </button>
          {!sync.ready && (
            <a
              className="login-required"
              href={"/login?return_to=" + encodeURIComponent("/docs/" + id)}
            >
              登录
            </a>
          )}
        </div>
      )}
      <div
        className={"document-workarea " + (commentOpen ? "with-comments" : "")}
      >
        <aside className="document-outline">
          <h3>文档目录</h3>
          {docStats.headings.length ? (
            docStats.headings.map((h, i) => (
              <button
                key={i}
                className={"outline-level-" + h.level}
                onClick={() =>
                  editor?.view.dom
                    .querySelectorAll("h1,h2,h3")
                    [i]?.scrollIntoView({ behavior: "smooth", block: "center" })
                }
              >
                {h.text}
              </button>
            ))
          ) : (
            <p>
              添加标题后
              <br />
              将在这里生成目录
            </p>
          )}
          <div className="outline-footer">
            <FileText size={15} />
            在线文档<span>自动同步 · 团队共创</span>
          </div>
        </aside>
        <main className="document-canvas">
          <div
            className="document-paper"
            style={{ fontSize: (17 * zoom) / 100 + "px" }}
          >
            <div className="paper-title">{name || "未命名文档"}</div>
            {!sync.ready && (
              <div className="document-loading">
                <LoaderCircle className="spin" size={24} />
                <p>正在读取文档与协作记录…</p>
              </div>
            )}
            <div style={{ visibility: sync.ready ? "visible" : "hidden" }}>
              <EditorContent editor={editor} />
            </div>
            {canEdit && codeBar && format?.code && (
              <div
                className="doc-code-bar"
                style={{ top: codeBar.top + "px", left: codeBar.left + "px" }}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <select
                  aria-label="代码块语言"
                  value={format.codeLanguage || ""}
                  onChange={(event) => {
                    editor
                      ?.chain()
                      .focus()
                      .updateAttributes("codeBlock", {
                        language: event.target.value || null,
                      })
                      .run();
                  }}
                >
                  {CODE_LANGUAGES.map((lang) => (
                    <option key={lang.value || "auto"} value={lang.value}>
                      {lang.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  title="复制当前代码块"
                  aria-label="复制当前代码块"
                  onClick={() => {
                    const codeText =
                      editor?.state.selection.$from.parent.textContent || "";
                    if (!codeText) return;
                    void navigator.clipboard
                      ?.writeText(codeText)
                      .then(() => setNotice("已复制代码块内容。"))
                      .catch(() => setNotice("复制失败，请手动选中复制。"));
                  }}
                >
                  <Copy size={13} />
                  复制
                </button>
              </div>
            )}
            {canEdit && bubbleBar && !slashMenu && (
              <div
                className="doc-bubble-bar"
                role="toolbar"
                aria-label="快捷格式工具条"
                style={{
                  top: bubbleBar.top + "px",
                  left: bubbleBar.left + "px",
                }}
                onMouseDown={(event) => event.preventDefault()}
              >
                <button
                  type="button"
                  className={format?.bold ? "active" : ""}
                  title="加粗（Ctrl+B）"
                  onClick={() => editor?.chain().focus().toggleBold().run()}
                >
                  <Bold size={15} />
                </button>
                <button
                  type="button"
                  className={format?.italic ? "active" : ""}
                  title="斜体（Ctrl+I）"
                  onClick={() => editor?.chain().focus().toggleItalic().run()}
                >
                  <Italic size={15} />
                </button>
                <button
                  type="button"
                  className={format?.underline ? "active" : ""}
                  title="下划线（Ctrl+U）"
                  onClick={() =>
                    editor?.chain().focus().toggleUnderline().run()
                  }
                >
                  <Underline size={15} />
                </button>
                <button
                  type="button"
                  className={format?.strike ? "active" : ""}
                  title="删除线"
                  onClick={() => editor?.chain().focus().toggleStrike().run()}
                >
                  <Strikethrough size={15} />
                </button>
                <button
                  type="button"
                  className={format?.inlineCode ? "active" : ""}
                  title="行内代码"
                  onClick={() => editor?.chain().focus().toggleCode().run()}
                >
                  <Code2 size={15} />
                </button>
                <i />
                <button
                  type="button"
                  className={format?.highlightColor ? "active" : ""}
                  title="高亮标记"
                  onClick={() =>
                    editor
                      ?.chain()
                      .focus()
                      .toggleHighlight({ color: "#fff09c" })
                      .run()
                  }
                >
                  <Highlighter size={15} />
                </button>
                <button
                  type="button"
                  className={format?.link ? "active" : ""}
                  title="插入或编辑链接（Ctrl+K）"
                  onClick={() => setLinkOpen(true)}
                >
                  <Link2 size={15} />
                </button>
                <i />
                <button
                  type="button"
                  className="bubble-text-btn"
                  title="为选中文字添加批注"
                  onClick={startInlineComment}
                >
                  <MessageSquare size={14} />
                  批注
                </button>
                <button
                  type="button"
                  className="bubble-text-btn ai"
                  title="AI 润色 / 翻译选中文字"
                  onClick={() => setAiOpen(true)}
                >
                  <Sparkles size={14} />
                  AI
                </button>
              </div>
            )}
            {canEdit && slashMenu && (
              <div
                className="doc-slash-menu"
                role="listbox"
                aria-label="快捷插块菜单"
                style={{
                  top: slashMenu.top + "px",
                  left: slashMenu.left + "px",
                }}
                onMouseDown={(event) => event.preventDefault()}
              >
                <div className="doc-slash-head">
                  <span>快捷插入</span>
                  <small>↑↓ 选择 · Enter 确认</small>
                </div>
                {slashItems.length ? (
                  <div className="doc-slash-list">
                    {slashItems.map((cmd, idx) => (
                      <button
                        type="button"
                        key={cmd.id}
                        role="option"
                        aria-selected={idx === slashIndex % slashItems.length}
                        className={
                          idx === slashIndex % slashItems.length ? "active" : ""
                        }
                        onMouseEnter={() => setSlashIndex(idx)}
                        onClick={() => runSlashCommand(cmd)}
                      >
                        <span className="doc-slash-badge">{cmd.badge}</span>
                        <span className="doc-slash-meta">
                          <strong>{cmd.label}</strong>
                          <small>{cmd.hint}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="doc-slash-empty">没有匹配的插块命令</div>
                )}
              </div>
            )}
            <RemoteCursors
              editor={editor}
              presence={sync.presence}
              userId={sync.userId}
            />
          </div>
          <div className="paper-bottom">
            <Check size={12} />
            {sync.pending
              ? `${sync.pending} 项修改等待同步`
              : sync.connected
              ? "文档已与服务器同步"
              : "等待重新连接"}
          </div>
        </main>
        {commentOpen && (
          <aside className="document-comments">
            <header>
              <h2>
                评论与讨论 <span>{rootComments.length}</span>
              </h2>
              <div className="comments-head-actions">
                {resolvedCount > 0 && (
                  <button
                    type="button"
                    className="comments-resolved-toggle"
                    aria-pressed={showResolved}
                    onClick={() => setShowResolved(!showResolved)}
                  >
                    {showResolved ? "隐藏已解决" : "已解决 " + resolvedCount}
                  </button>
                )}
                <button
                  onClick={() => setCommentOpen(false)}
                  aria-label="关闭评论"
                >
                  <X size={18} />
                </button>
              </div>
            </header>
            <div className="doc-comments-list">
              {commentsLoading && !comments.length ? (
                <div className="doc-comments-empty" role="status">
                  <LoaderCircle className="spin" size={24} />
                  <p>正在加载评论…</p>
                </div>
              ) : visibleRoots.length ? (
                visibleRoots.map((c) => {
                  const replies = repliesOf(c.id);
                  return (
                    <article
                      key={c.id}
                      data-comment-card={c.id}
                      className={
                        (c.resolvedAt ? "resolved " : "") +
                        (activeCommentId === c.id ? "active" : "")
                      }
                    >
                      <div>
                        <span className="comment-avatar">
                          {c.authorName.slice(0, 1)}
                        </span>
                        <strong>{c.authorName}</strong>
                        <time>
                          {new Date(c.createdAt).toLocaleString("zh-CN", {
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                        {c.resolvedAt && (
                          <em className="comment-resolved-tag">已解决</em>
                        )}
                      </div>
                      {c.anchorText && (
                        <button
                          type="button"
                          className="comment-anchor"
                          title="定位到引用的文字"
                          onClick={() => focusCommentAnchor(c)}
                        >
                          “{c.anchorText}”
                        </button>
                      )}
                      {editingComment?.id === c.id ? (
                        <div className="comment-edit">
                          <textarea
                            aria-label="编辑评论"
                            value={editingComment.body}
                            maxLength={4000}
                            onChange={(e) =>
                              setEditingComment((current) =>
                                current
                                  ? { ...current, body: e.target.value }
                                  : current
                              )
                            }
                          />
                          <div>
                            <button
                              type="button"
                              disabled={!editingComment.body.trim()}
                              onClick={() => void saveCommentEdit()}
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingComment(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p>{c.body}</p>
                      )}
                      <div className="comment-actions">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setReplyTo(replyTo === c.id ? "" : c.id);
                              setReply("");
                            }}
                          >
                            {replyTo === c.id
                              ? "取消回复"
                              : replies.length
                              ? "回复（" + replies.length + "）"
                              : "回复"}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              void resolveComment(c.id, !c.resolvedAt)
                            }
                          >
                            {c.resolvedAt ? "重新打开" : "解决"}
                          </button>
                        )}
                        {c.userId === sync.userId && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditingComment({ id: c.id, body: c.body })
                            }
                          >
                            编辑
                          </button>
                        )}
                        {(c.userId === sync.userId ||
                          sync.role === "owner") && (
                          <button
                            type="button"
                            onClick={() => {
                              void confirmAction(
                                "删除这条评论？",
                                "删除后这条讨论及其回复将无法恢复。"
                              ).then((ok) => {
                                if (ok) void removeComment(c.id);
                              });
                            }}
                          >
                            删除
                          </button>
                        )}
                      </div>
                      {replies.length > 0 && (
                        <div className="comment-replies">
                          {replies.map((r) => (
                            <article key={r.id} className="comment-reply">
                              <div>
                                <span className="comment-avatar small">
                                  {r.authorName.slice(0, 1)}
                                </span>
                                <strong>{r.authorName}</strong>
                                <time>
                                  {new Date(r.createdAt).toLocaleString(
                                    "zh-CN",
                                    {
                                      month: "numeric",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    }
                                  )}
                                </time>
                              </div>
                              {r.anchorText && (
                                <button
                                  type="button"
                                  className="comment-anchor"
                                  onClick={() => focusCommentAnchor(r)}
                                >
                                  “{r.anchorText}”
                                </button>
                              )}
                              {editingComment?.id === r.id ? (
                                <div className="comment-edit">
                                  <textarea
                                    aria-label="编辑回复"
                                    value={editingComment.body}
                                    maxLength={4000}
                                    onChange={(e) =>
                                      setEditingComment((current) =>
                                        current
                                          ? { ...current, body: e.target.value }
                                          : current
                                      )
                                    }
                                  />
                                  <div>
                                    <button
                                      type="button"
                                      disabled={!editingComment.body.trim()}
                                      onClick={() => void saveCommentEdit()}
                                    >
                                      保存
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingComment(null)}
                                    >
                                      取消
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <p>{r.body}</p>
                              )}
                              {(r.userId === sync.userId ||
                                sync.role === "owner") && (
                                <div className="comment-actions">
                                  {r.userId === sync.userId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingComment({
                                          id: r.id,
                                          body: r.body,
                                        })
                                      }
                                    >
                                      编辑
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void confirmAction(
                                        "删除这条回复？",
                                        "删除后将无法恢复。"
                                      ).then((ok) => {
                                        if (ok) void removeComment(r.id);
                                      });
                                    }}
                                  >
                                    删除
                                  </button>
                                </div>
                              )}
                            </article>
                          ))}
                        </div>
                      )}
                      {canEdit && replyTo === c.id && (
                        <form
                          className="comment-reply-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void sendReply(c.id);
                          }}
                        >
                          <textarea
                            aria-label="回复这条讨论"
                            placeholder="回复这条讨论…"
                            value={reply}
                            onChange={(e) => setReply(e.target.value)}
                            maxLength={4000}
                          />
                          <button
                            type="submit"
                            disabled={sendingReply || !reply.trim()}
                          >
                            {sendingReply ? "发送中…" : "发送回复"}
                          </button>
                        </form>
                      )}
                    </article>
                  );
                })
              ) : (
                <div className="doc-comments-empty">
                  <MessageSquare size={30} />
                  <h3>{resolvedCount ? "没有未解决的讨论" : "还没有评论"}</h3>
                  <p>
                    {resolvedCount
                      ? "已解决的讨论默认收起，可在右上角显示。"
                      : "选中正文或点击输入框，即可添加评论。"}
                  </p>
                </div>
              )}
            </div>
            {canEdit ? (
              <form onSubmit={sendComment} className="comment-composer">
                <div className="comment-mentions">
                  <button
                    type="button"
                    className="mention-trigger"
                    aria-label="提及成员"
                    aria-expanded={mentionOpen}
                    onClick={() => setMentionOpen((value) => !value)}
                  >
                    ＠提及
                  </button>
                  {mentions.map((mentionId) => {
                    const member = members.find(
                      (item) => item.id === mentionId
                    );
                    return member ? (
                      <span key={mentionId} className="mention-chip">
                        @{member.name}
                        <button
                          type="button"
                          aria-label={"移除提及 " + member.name}
                          onClick={() =>
                            setMentions((list) =>
                              list.filter((value) => value !== mentionId)
                            )
                          }
                        >
                          ×
                        </button>
                      </span>
                    ) : null;
                  })}
                  {mentionOpen && (
                    <div className="mention-menu" role="menu">
                      {members
                        .filter((item) => item.id !== sync.userId)
                        .map((item) => (
                          <button
                            type="button"
                            key={item.id}
                            role="menuitem"
                            onClick={() => {
                              setComment(
                                (current) =>
                                  current +
                                  (!current || current.endsWith(" ")
                                    ? ""
                                    : " ") +
                                  "@" +
                                  item.name +
                                  " "
                              );
                              setMentions((list) =>
                                list.includes(item.id)
                                  ? list
                                  : [...list, item.id]
                              );
                              setMentionOpen(false);
                            }}
                          >
                            <span className="mention-avatar">
                              {item.name.slice(0, 1)}
                            </span>
                            <span className="mention-name">
                              <strong>{item.name}</strong>
                              <small>{item.email}</small>
                            </span>
                          </button>
                        ))}
                      {members.filter((item) => item.id !== sync.userId)
                        .length === 0 && (
                        <p className="mention-empty">空间里还没有其他成员</p>
                      )}
                    </div>
                  )}
                </div>
                {anchor && (
                  <div className="comment-quote">
                    <span>“{anchor}”</span>
                    {anchorRange && (
                      <em title="已锚定正文选区，文字移动后批注会跟随">
                        已锚定
                      </em>
                    )}
                    <button
                      type="button"
                      aria-label="取消引用"
                      onClick={() => {
                        setAnchor("");
                        setAnchorRange(null);
                      }}
                    >
                      ×
                    </button>
                  </div>
                )}
                <textarea
                  ref={composerRef}
                  aria-label="添加文档评论"
                  placeholder="分享你的想法…（输入 @ 可提及成员）"
                  value={comment}
                  onChange={(e) => {
                    const value = e.target.value;
                    setComment(value);
                    if (value.endsWith("@") || value.endsWith("＠"))
                      setMentionOpen(true);
                  }}
                  maxLength={4000}
                />
                <div className="comment-composer-actions">
                  <button
                    type="button"
                    className="comment-anchor-button"
                    disabled={!format?.hasSelection}
                    onClick={() => {
                      setAnchor(selectionQuote());
                      const sel = editor?.state.selection;
                      setAnchorRange(
                        editor && sel && sel.to > sel.from
                          ? encodeCommentAnchor(editor, sel.from, sel.to)
                          : null
                      );
                    }}
                  >
                    引用选中文字
                  </button>
                  <span>空间成员可见</span>
                  <button disabled={sending || !comment.trim()}>
                    <Send size={14} />
                    发送
                  </button>
                </div>
              </form>
            ) : (
              <p className="comment-readonly">你有阅读权限，可查看成员讨论。</p>
            )}
          </aside>
        )}
      </div>
      <footer className="document-statusbar">
        <span>约 {docStats.pages} 页</span>
        <span>{docStats.characters} 字</span>
        <span>{docStats.paragraphs} 段</span>
        <span>{canEdit ? "编辑权限" : "查看权限"}</span>
        <div />
        <button
          type="button"
          className="status-ai-button"
          onClick={() => setAiOpen(true)}
        >
          <Sparkles size={13} />
          AI 助手
        </button>
        <span>
          <span
            className={"connection-light " + (!sync.connected ? "offline" : "")}
          />
          {!sync.connected
            ? "连接已中断"
            : realtimeStatus === "open"
            ? "实时协作已连接"
            : "云端已同步"}
        </span>
        <div className="status-zoom">
          <button
            type="button"
            aria-label="缩小页面"
            onClick={() => setZoom((z) => Math.max(85, z - 5))}
          >
            −
          </button>
          <input
            type="range"
            min={85}
            max={125}
            step={5}
            value={zoom}
            aria-label="状态栏缩放"
            onChange={(e) => setZoom(Number(e.target.value))}
          />
          <button
            type="button"
            aria-label="放大页面"
            onClick={() => setZoom((z) => Math.min(125, z + 5))}
          >
            ＋
          </button>
          <span>{zoom}%</span>
        </div>
      </footer>
      {notice && (
        <div className="document-notice" role="status">
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            <X size={15} />
          </button>
        </div>
      )}
      <Suspense fallback={null}>
        {share && (
          <SharePanel
            id={id}
            name={name}
            onClose={() => setShare(false)}
            onNotice={setNotice}
          />
        )}
      </Suspense>
      <ActionDialog spec={dialogSpec} onDone={() => setDialogSpec(null)} />
    </div>
  );
}
