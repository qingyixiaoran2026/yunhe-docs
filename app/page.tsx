"use client";
import "./home.css";
import "./file-preview.css";
import FilePreview, { previewModeFor } from "./FilePreview";
import NotificationBell from "./NotificationBell";
import CreateCenter from "./CreateCenter";
import TeamDialog from "./TeamDialog";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Cloud,
  CloudUpload,
  Contact,
  FileArchive,
  FileImage,
  FileText,
  Folder,
  FolderClosed,
  FolderOpen,
  Grid2X2,
  HardDrive,
  LayoutGrid,
  List,
  LoaderCircle,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Palette,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Star,
  Table,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";

type FileItem = {
  id: string;
  name: string;
  kind: "folder" | "file";
  mime: string;
  size: number;
  parentId: string | null;
  updatedAt: string;
  createdAt: string;
  ownerName: string;
  ownerId: string;
  starred: boolean;
  trashed: boolean;
  version: number;
};
type Member = {
  id: string;
  name: string;
  email: string;
  username: string;
  role: string;
  avatarStyle: string;
  avatarUrl: string | null;
};
type State = {
  user: {
    id: string;
    name: string;
    email: string;
    username: string;
    avatarStyle: string;
    bio: string;
    avatarUrl: string | null;
  };
  workspace: {
    id: string;
    name: string;
    role: string;
    personal: boolean;
    description?: string;
    colorStyle?: string;
    iconUrl?: string | null;
  };
  workspaces: {
    id: string;
    name: string;
    description: string;
    colorStyle: string;
    iconUrl: string | null;
    role: string;
  }[];
  files: FileItem[];
  members: Member[];
  activities: {
    id: string;
    actor: string;
    action: string;
    target: string;
    createdAt: string;
  }[];
  storageBytes: number;
  friendUnread: number;
  friendRequests: number;
};
type Comment = {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
};
type GlobalSearchResult = {
  id: string;
  name: string;
  mime: string;
  snippet: string;
  updatedAt: string;
  location?: string;
  href?: string;
};
type Dialog =
  | { kind: "team" }
  | { kind: "rename" | "detail"; file: FileItem }
  | {
      kind: "trash-confirm";
      mode: "all" | "selected";
      count: number;
      ids?: string[];
    }
  | { kind: "move"; ids: string[] }
  | null;
type Nav = "all" | "recent" | "starred" | "shared" | "trash";
const navs = [
  { id: "all", label: "全部文件", icon: FolderClosed },
  { id: "recent", label: "最近使用", icon: Clock3 },
  { id: "starred", label: "星标文件", icon: Star },
  { id: "shared", label: "与我共享", icon: Users },
  { id: "trash", label: "回收站", icon: Trash2 },
] as const;
const types = [
  { id: "all", label: "全部", icon: LayoutGrid },
  { id: "document", label: "文档", icon: FileText },
  { id: "sheet", label: "表格", icon: Table },
  { id: "image", label: "图片", icon: FileImage },
  { id: "video", label: "视频", icon: Video },
  { id: "other", label: "其他", icon: FileArchive },
];
function bytes(n: number) {
  if (!n) return "0 B";
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 3);
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + " " + ["B", "KB", "MB", "GB"][i];
}
function date(v: string) {
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? "刚刚"
    : d
        .toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" })
        .replace("/", "月") + "日";
}
function ago(v: string) {
  const m = Math.max(
    0,
    Math.floor((Date.now() - new Date(v).getTime()) / 60000)
  );
  return m < 1
    ? "刚刚"
    : m < 60
    ? m + " 分钟前"
    : m < 1440
    ? Math.floor(m / 60) + " 小时前"
    : date(v);
}
const onlineDocument = (f: FileItem) =>
  f.mime === "application/vnd.yunhe.document";
const onlineSheet = (f: FileItem) => f.mime === "application/vnd.yunhe.sheet";
const onlineArtifact = (f: FileItem) =>
  [
    "application/vnd.yunhe.form",
    "application/vnd.yunhe.mindmap",
    "application/vnd.yunhe.flowchart",
    "application/vnd.yunhe.whiteboard",
  ].includes(f.mime);
const artifactLabel = (f: FileItem) =>
  f.mime === "application/vnd.yunhe.form"
    ? "在线收集表"
    : f.mime === "application/vnd.yunhe.mindmap"
    ? "思维导图"
    : f.mime === "application/vnd.yunhe.flowchart"
    ? "流程图"
    : "智能白板";
function kind(f: FileItem) {
  if (f.kind === "folder") return "folder";
  if (onlineSheet(f)) return "sheet";
  if (onlineDocument(f)) return "document";
  if (onlineArtifact(f)) return "artifact";
  if (f.mime?.startsWith("image/")) return "image";
  if (f.mime?.startsWith("video/")) return "video";
  if (
    /pdf|text|document|spreadsheet|presentation|json/.test(f.mime || "") ||
    /\.(md|txt|pdf|docx?|xlsx?|pptx?|csv)$/i.test(f.name)
  )
    return "document";
  return "other";
}
function folderPath(file: FileItem, all: FileItem[]) {
  const names = [file.name],
    seen = new Set([file.id]);
  let current = all.find((item) => item.id === file.parentId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = all.find((item) => item.id === current!.parentId);
  }
  return names.join(" / ");
}
function FileIcon({
  file,
  large = false,
}: {
  file: FileItem;
  large?: boolean;
}) {
  const k = kind(file),
    Icon =
      k === "folder"
        ? Folder
        : k === "image"
        ? FileImage
        : k === "video"
        ? Video
        : k === "sheet"
        ? Table
        : k === "document" || k === "artifact"
        ? FileText
        : FileArchive;
  return (
    <span className={"file-icon " + k + (large ? " large" : "")}>
      <Icon size={large ? 30 : 21} strokeWidth={1.65} />
    </span>
  );
}
function Avatar({
  name,
  tiny = false,
  index = 0,
  style = "blue",
  src = null,
}: {
  name: string;
  tiny?: boolean;
  index?: number;
  style?: string;
  src?: string | null;
}) {
  return (
    <span
      className={
        "avatar " +
        (tiny ? "tiny " : "") +
        "color-" +
        (index % 4) +
        " avatar-style-" +
        (style || "blue")
      }
      title={name}
    >
      {src ? (
        <img src={src} alt={name + " 的头像"} />
      ) : (
        (name || "云").slice(0, 1).toUpperCase()
      )}
    </span>
  );
}
function subscribeContactsActive(onStoreChange: () => void) {
  window.addEventListener("yunhe:messenger-state", onStoreChange);
  return () =>
    window.removeEventListener("yunhe:messenger-state", onStoreChange);
}
function getContactsActiveSnapshot() {
  return (
    document.body.classList.contains("messenger-contacts-module") ||
    document.body.classList.contains("messenger-expanded") ||
    document.body.classList.contains("messenger-full")
  );
}
function getContactsActiveServerSnapshot() {
  return false;
}
export default function Home({ spaceId }: { spaceId?: string } = {}) {
  const contactsActive = useSyncExternalStore(
    subscribeContactsActive,
    getContactsActiveSnapshot,
    getContactsActiveServerSnapshot
  );
  const [data, setData] = useState<State | null>(null),
    [auth, setAuth] = useState(false),
    [loading, setLoading] = useState(true),
    [refreshing, setRefreshing] = useState(false);
  const [nav, setNav] = useState<Nav>("all"),
    [parent, setParent] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [sort, setSort] = useState("updated"),
    [view, setView] = useState("list");
  const [dialog, setDialog] = useState<Dialog>(null),
    [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState<{ text: string; error?: boolean } | null>(
      null
    ),
    [drag, setDrag] = useState(false),
    [dragIds, setDragIds] = useState<string[]>([]),
    [dropTarget, setDropTarget] = useState<string | null>(null),
    [menu, setMenu] = useState<string | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [mobile, setMobile] = useState(false),
    [accountMenuOpen, setAccountMenuOpen] = useState(false),
    [createOpen, setCreateOpen] = useState(false),
    [searchOpen, setSearchOpen] = useState(false),
    [searchLoading, setSearchLoading] = useState(false),
    [searchError, setSearchError] = useState(""),
    [searchResults, setSearchResults] = useState<GlobalSearchResult[]>([]);
  const [comments, setComments] = useState<Comment[]>([]),
    [comment, setComment] = useState(""),
    [synced, setSynced] = useState<Date | null>(null);
  const [preview, setPreview] = useState<FileItem | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    done: number;
    total: number;
    name: string;
  } | null>(null);
  const [connection, setConnection] = useState<
    "connecting" | "connected" | "disconnected"
  >("connecting");
  const [loggingOut, setLoggingOut] = useState(false);
  const requestVersion = useRef(0),
    activeLoad = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const uploadRef = useRef<HTMLInputElement>(null),
    openRef = useRef<HTMLInputElement>(null),
    searchRef = useRef<HTMLInputElement>(null),
    modalRef = useRef<HTMLDivElement>(null);
  const canEdit = !!data && data.workspace.role !== "viewer",
    owner = data?.workspace.role === "owner";
  const notify = useCallback(
    (text: string, error = false) => setToast({ text, error }),
    []
  );
  const closePreview = useCallback(() => setPreview(null), []);
  const load = useCallback(
    async (silent = false, poll = false) => {
      // A polling tick must never invalidate a slow request. User actions may
      // replace it so a mutation is followed by a fresh read of server state.
      if (poll && activeLoad.current) return;
      activeLoad.current?.abort();
      const controller = new AbortController();
      activeLoad.current = controller;
      const version = ++requestVersion.current;
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 15000);
      if (!silent) setRefreshing(true);
      try {
        const res = await fetch(
          "/api/state" +
            (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : ""),
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );
        if (version !== requestVersion.current) return;
        if (res.status === 401) {
          setData(null);
          setSynced(null);
          setAuth(true);
          setConnection("disconnected");
          return;
        }
        const body = (await res.json()) as State & { error?: string };
        if (version !== requestVersion.current) return;
        if (!res.ok) throw Error(body.error || "暂时无法加载文件，请重试");
        setData(body);
        setAuth(false);
        setSynced(new Date());
        setConnection("connected");
      } catch (e) {
        if (version !== requestVersion.current) return;
        setConnection("disconnected");
        if (!silent)
          notify(
            timedOut
              ? "连接超时，请重试"
              : e instanceof Error
              ? e.message
              : "连接失败",
            true
          );
      } finally {
        clearTimeout(timeout);
        if (activeLoad.current === controller) activeLoad.current = null;
        if (version === requestVersion.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [notify, spaceId]
  );
  const isSignedIn = Boolean(data);
  useEffect(() => {
    const versionRef = requestVersion;
    queueMicrotask(() => void load());
    return () => {
      versionRef.current++;
      activeLoad.current?.abort();
      activeLoad.current = null;
    };
  }, [load]);
  useEffect(() => {
    if (auth || !isSignedIn) return;
    const timer = setInterval(() => {
      if (!document.hidden) void load(true, true);
    }, 12000);
    return () => clearInterval(timer);
  }, [auth, isSignedIn, load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    const close = () => {
      setMenu(null);
      setAccountMenuOpen(false);
      setSearchOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAccountMenuOpen(false);
        setSearchOpen(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (auth) {
        setSearchResults([]);
        setSearchError("登录后才能搜索文档正文和表格内容。");
        setSearchLoading(false);
        return;
      }
      setSearchLoading(true);
      setSearchError("");
      try {
        const response = await fetch(
          "/api/search?q=" + encodeURIComponent(trimmed) + "&scope=all",
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );
        const body = (await response.json().catch(() => ({}))) as {
          results?: GlobalSearchResult[];
          error?: string;
        };
        if (!response.ok)
          throw new Error(body.error || "搜索失败，请稍后重试。");
        setSearchResults(body.results || []);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError")
          return;
        setSearchResults([]);
        setSearchError(
          cause instanceof Error ? cause.message : "搜索失败，请稍后重试。"
        );
      } finally {
        if (!controller.signal.aborted) setSearchLoading(false);
      }
    }, 320);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, auth, data?.workspace.id]);
  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setDrag(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("blur", reset);
    };
  }, []);
  const hasData = !!data;
  useEffect(() => {
    if (!hasData) return;
    const params = new URLSearchParams(window.location.search);
    const fileParam = params.get("file");
    if (fileParam && data) {
      const target = data.files.find((f) => f.id === fileParam);
      if (target) {
        window.history.replaceState({}, "", window.location.pathname);
        queueMicrotask(() => {
          setComments([]);
          setComment("");
          setDialog({ kind: "detail", file: target });
        });
      }
    }
    const token = params.get("invite");
    if (!token) return;
    window.history.replaceState({}, "", window.location.pathname);
    fetch("/api/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const b = (await res.json()) as {
          error?: string;
          workspace?: { id: string; name: string };
        };
        if (!res.ok) throw Error(b.error || "无法加入工作空间");
        notify("已加入团队工作空间");
        if (b.workspace?.id) {
          window.location.assign(
            "/spaces/" + encodeURIComponent(b.workspace.id)
          );
          return;
        }
        await load();
      })
      .catch((e) => notify(e.message, true));
  }, [hasData, data, load, notify]);
  const dialogKind = dialog?.kind;
  useEffect(() => {
    if (!dialogKind) return;
    const previous = document.activeElement as HTMLElement;
    const t = setTimeout(
      () =>
        modalRef.current
          ?.querySelector<HTMLElement>("input,button,textarea,select")
          ?.focus(),
      40
    );
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDialog(null);
      if (e.key === "Tab") {
        const els = modalRef.current?.querySelectorAll<HTMLElement>(
          "button:not([disabled]),input,textarea,select,a[href]"
        );
        if (!els?.length) return;
        const first = els[0],
          last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [dialogKind]);
  useEffect(() => {
    if (dialog?.kind !== "detail") return;
    let active = true;
    fetch("/api/files/" + dialog.file.id + "/comments")
      .then(async (r) => {
        const b = (await r.json()) as { error?: string; comments?: Comment[] };
        if (!r.ok) throw Error(b.error || "评论加载失败");
        if (active) setComments(Array.isArray(b) ? b : b.comments || []);
      })
      .catch((e) => {
        if (active) notify(e.message, true);
      });
    return () => {
      active = false;
    };
  }, [dialog, notify]);
  async function mutate(url: string, method: string, body?: unknown) {
    const r = await fetch(url, {
      method,
      headers:
        body instanceof FormData
          ? undefined
          : { "Content-Type": "application/json" },
      body:
        body instanceof FormData
          ? body
          : body === undefined
          ? undefined
          : JSON.stringify(body),
    });
    const b = (await r.json().catch(() => ({}))) as {
      error?: string;
      token: string;
      id: string;
    };
    if (r.status === 401) setAuth(true);
    if (!r.ok) throw Error(b.error || "操作失败，请重试");
    return b;
  }
  async function patch(file: FileItem, body: object, message?: string) {
    try {
      await mutate("/api/files/" + file.id, "PATCH", body);
      await load(true);
      if (message) notify(message);
    } catch (e) {
      notify(e instanceof Error ? e.message : "操作失败", true);
    }
  }
  function goLogin() {
    window.location.assign(
      "/login?return_to=" +
        encodeURIComponent(window.location.pathname + window.location.search)
    );
  }
  function login() {
    if (auth) {
      goLogin();
      return true;
    }
    return false;
  }
  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      /* 即使请求失败也刷新，让界面回到真实会话状态 */
    }
    window.location.reload();
  }
  function team() {
    window.dispatchEvent(new CustomEvent("yunhe:leave-contacts"));
    setMobile(false);
    if (!login()) setDialog({ kind: "team" });
  }
  function create() {
    if (login() || !canEdit) return;
    setCreateOpen(true);
  }
  function navigate(n: Nav) {
    window.dispatchEvent(new CustomEvent("yunhe:leave-contacts"));
    setNav(n);
    setParent(null);
    setSelected([]);
    setQuery("");
    setFilter("all");
    setMobile(false);
  }
  function openDetail(file: FileItem) {
    setComments([]);
    setComment("");
    setDialog({ kind: "detail", file });
  }
  function open(file: FileItem) {
    if (!file.trashed && onlineDocument(file)) {
      window.location.assign("/docs/" + file.id);
      return;
    }
    if (!file.trashed && onlineSheet(file)) {
      window.location.assign("/sheets/" + file.id);
      return;
    }
    if (!file.trashed && onlineArtifact(file)) {
      window.location.assign("/artifacts/" + file.id);
      return;
    }
    if (!file.trashed && file.kind === "folder") {
      setParent(file.id);
      setNav("all");
      setSelected([]);
      setQuery("");
    } else if (!file.trashed && file.kind === "file") {
      setMenu(null);
      setPreview(file);
    } else openDetail(file);
  }
  async function upload(files: FileList | File[]) {
    if (login() || !canEdit || !files.length) return;
    if (busy) {
      notify("正在处理其他操作，请稍后再上传", true);
      return;
    }
    const all = Array.from(files),
      MAX = 20 * 1024 * 1024,
      valid = all.filter((file) => file.size <= MAX),
      rejected = all.length - valid.length;
    if (rejected)
      notify(
        "有 " + rejected + " 个文件超过 20 MB，单个文件不能超过 20 MB",
        true
      );
    if (!valid.length) {
      if (uploadRef.current) uploadRef.current.value = "";
      return;
    }
    setBusy(true);
    setUploadProgress({ done: 0, total: valid.length, name: valid[0].name });
    let done = 0;
    try {
      for (const file of valid) {
        setUploadProgress({ done, total: valid.length, name: file.name });
        const form = new FormData();
        form.append("file", file);
        if (parent) form.append("parentId", parent);
        if (spaceId) form.append("spaceId", spaceId);
        await mutate("/api/files", "POST", form);
        done++;
        setUploadProgress({ done, total: valid.length, name: file.name });
      }
      notify(
        "已上传 " +
          done +
          " 个文件" +
          (rejected ? "，另有 " + rejected + " 个文件超过 20 MB 未上传" : "")
      );
    } catch (e) {
      notify(
        (done ? "已上传 " + done + " 个文件；" : "") +
          (e instanceof Error ? e.message : "上传失败") +
          (rejected ? "；另有 " + rejected + " 个文件超过 20 MB" : ""),
        true
      );
    } finally {
      setBusy(false);
      setUploadProgress(null);
      await load(true);
      if (uploadRef.current) uploadRef.current.value = "";
    }
  }
  async function openLocalFile(file: File) {
    if (login() || !canEdit || busy) return;
    if (file.size > 20 * 1024 * 1024) {
      notify("单个文件不能超过 20 MB", true);
      if (openRef.current) openRef.current.value = "";
      return;
    }
    setBusy(true);
    setUploadProgress({ done: 0, total: 1, name: file.name });
    try {
      const form = new FormData();
      form.append("file", file);
      if (parent) form.append("parentId", parent);
      if (spaceId) form.append("spaceId", spaceId);
      const created = await mutate("/api/files", "POST", form);
      const now = new Date().toISOString();
      setPreview({
        id: created.id,
        name: file.name,
        kind: "file",
        mime: file.type || "application/octet-stream",
        size: file.size,
        parentId: parent,
        updatedAt: now,
        createdAt: now,
        ownerName: data?.user.name || "我",
        ownerId: data?.user.id || "",
        starred: false,
        trashed: false,
        version: 1,
      });
      await load(true);
      notify("已打开本地文件，并保存到当前协作空间");
    } catch (e) {
      notify(e instanceof Error ? e.message : "打开文件失败", true);
    } finally {
      setBusy(false);
      setUploadProgress(null);
      if (openRef.current) openRef.current.value = "";
    }
  }
  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy || dialog?.kind !== "rename") return;
    setBusy(true);
    try {
      await mutate("/api/files/" + dialog.file.id, "PATCH", {
        name: name.trim(),
      });
      setDialog(null);
      await load(true);
      notify("名称已更新");
    } catch (e) {
      notify(e instanceof Error ? e.message : "操作失败", true);
    } finally {
      setBusy(false);
    }
  }
  async function createFromCenter(
    kind:
      | "document"
      | "sheet"
      | "form"
      | "mindmap"
      | "flowchart"
      | "whiteboard"
      | "folder",
    title: string,
    template: string
  ) {
    if (busy) return;
    setBusy(true);
    try {
      if (kind === "document") {
        const created = await mutate("/api/documents", "POST", {
          name: title,
          parentId: parent,
          spaceId,
          template,
        });
        window.location.assign("/docs/" + created.id);
        return;
      }
      if (kind === "sheet") {
        const created = await mutate("/api/sheets", "POST", {
          name: title,
          parentId: parent,
          spaceId,
          template,
        });
        window.location.assign("/sheets/" + created.id);
        return;
      }
      if (kind === "folder") {
        await mutate("/api/files", "POST", {
          kind: "folder",
          name: title,
          parentId: parent,
          spaceId,
        });
        setCreateOpen(false);
        await load(true);
        notify("文件夹已创建");
        return;
      }
      const created = await mutate("/api/artifacts", "POST", {
        name: title,
        parentId: parent,
        spaceId,
        type: kind,
        template,
      });
      window.location.assign("/artifacts/" + created.id);
    } catch (e) {
      notify(e instanceof Error ? e.message : "创建失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }
  async function sendComment(e: React.FormEvent) {
    e.preventDefault();
    if (!comment.trim() || dialog?.kind !== "detail") return;
    setBusy(true);
    try {
      await mutate("/api/files/" + dialog.file.id + "/comments", "POST", {
        body: comment.trim(),
      });
      const r = await fetch("/api/files/" + dialog.file.id + "/comments"),
        b = (await r.json()) as { comments?: Comment[] };
      setComments(Array.isArray(b) ? b : b.comments || []);
      setComment("");
      await load(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "发送失败", true);
    } finally {
      setBusy(false);
    }
  }
  async function bulk() {
    setBusy(true);
    try {
      for (const id of selected)
        await mutate("/api/files/" + id, "PATCH", { trashed: nav !== "trash" });
      notify(nav === "trash" ? "已恢复所选文件" : "已移至回收站");
      setSelected([]);
      await load(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "操作失败", true);
    } finally {
      setBusy(false);
    }
  }
  async function purgeAll() {
    if (busy || !data) return;
    const trashed = (data.files || []).filter((f) => f.trashed);
    if (!trashed.length) {
      notify("回收站已经是空的");
      return;
    }
    const roots = trashed.filter(
      (f) => !f.parentId || !trashed.some((p) => p.id === f.parentId)
    );
    setBusy(true);
    const removed: string[] = [];
    let firstError = "";
    try {
      for (const file of roots) {
        try {
          await mutate("/api/files/" + file.id, "DELETE");
          removed.push(file.id);
        } catch (e) {
          if (!firstError)
            firstError = e instanceof Error ? e.message : "删除失败";
        }
      }
      setSelected([]);
      await load(true);
      if (firstError)
        notify(
          "已永久删除 " +
            removed.length +
            " 项；部分项目未能删除：" +
            firstError,
          true
        );
      else notify("回收站已清空，永久删除了 " + trashed.length + " 个项目");
    } catch (e) {
      notify(e instanceof Error ? e.message : "清空回收站失败", true);
    } finally {
      setBusy(false);
    }
  }
  async function purgeSelected(ids: string[]) {
    if (busy || !ids.length) return;
    setBusy(true);
    const removed: string[] = [];
    let firstError = "";
    try {
      for (const id of ids) {
        try {
          await mutate("/api/files/" + id, "DELETE");
          removed.push(id);
        } catch (e) {
          if (!firstError)
            firstError = e instanceof Error ? e.message : "删除失败";
        }
      }
      const failed = ids.filter((id) => !removed.includes(id));
      setSelected(failed);
      await load(true);
      if (failed.length)
        notify(
          "已永久删除 " +
            removed.length +
            " 个文件；" +
            failed.length +
            " 个未能删除：" +
            firstError,
          true
        );
      else notify("已永久删除 " + removed.length + " 个文件");
    } catch (e) {
      notify(e instanceof Error ? e.message : "永久删除失败", true);
    } finally {
      setBusy(false);
    }
  }
  async function moveSelected(targetId: string | null, ids: string[]) {
    if (busy || !data || !ids.length) return;
    const target = targetId
      ? data.files.find((f) => f.id === targetId) || null
      : null;
    const label = target ? target.name : "全部文件";
    const occupied = new Set(
      (data.files || [])
        .filter(
          (f) =>
            !f.trashed &&
            (f.parentId || null) === targetId &&
            !ids.includes(f.id)
        )
        .map((f) => f.name.toLowerCase())
    );
    const stays: string[] = [],
      conflicts: FileItem[] = [],
      moving: FileItem[] = [];
    for (const id of ids) {
      const file = data.files.find((f) => f.id === id);
      if (!file) continue;
      if ((file.parentId || null) === targetId) stays.push(file.id);
      else if (occupied.has(file.name.toLowerCase())) conflicts.push(file);
      else moving.push(file);
    }
    setDialog(null);
    if (!moving.length) {
      if (conflicts.length)
        notify(
          "无法移动：目标文件夹中已存在同名文件（" +
            conflicts.map((f) => f.name).join("、") +
            "）",
          true
        );
      else {
        setSelected([]);
        notify("所选文件已在当前文件夹中，无需移动");
      }
      return;
    }
    setBusy(true);
    const moved: string[] = [];
    const failed: FileItem[] = [];
    let firstError = "";
    try {
      for (const file of moving) {
        try {
          await mutate("/api/files/" + file.id, "PATCH", {
            parentId: targetId,
          });
          moved.push(file.id);
        } catch (e) {
          failed.push(file);
          if (!firstError)
            firstError = e instanceof Error ? e.message : "移动失败";
        }
      }
      setSelected([
        ...stays,
        ...conflicts.map((f) => f.id),
        ...failed.map((f) => f.id),
      ]);
      await load(true);
      let text = "已移动 " + moved.length + " 个文件到「" + label + "」";
      if (conflicts.length) text += "；" + conflicts.length + " 个因同名未移动";
      if (stays.length) text += "；" + stays.length + " 个已在当前文件夹";
      if (failed.length)
        text += "；" + failed.length + " 个移动失败：" + firstError;
      notify(text, failed.length > 0 || conflicts.length > 0);
    } catch (e) {
      notify(e instanceof Error ? e.message : "移动失败", true);
    } finally {
      setBusy(false);
    }
  }
  function confirmPurge() {
    if (dialog?.kind !== "trash-confirm" || busy) return;
    const mode = dialog.mode;
    const ids = dialog.ids || [];
    setDialog(null);
    if (mode === "all") void purgeAll();
    else void purgeSelected(ids);
  }
  const visible = useMemo(() => {
    let list = (data?.files || []).filter((f) =>
      nav === "trash" ? f.trashed : !f.trashed
    );
    if (nav === "starred") list = list.filter((f) => f.starred);
    if (nav === "all" && !query)
      list = list.filter((f) => (f.parentId || null) === parent);
    if (nav === "recent") list = list.filter((f) => f.kind === "file");
    if (nav === "shared")
      list = list.filter((f) => f.ownerId !== data?.user.id);
    if (query)
      list = list.filter((f) =>
        f.name.toLowerCase().includes(query.toLowerCase())
      );
    if (filter !== "all") list = list.filter((f) => kind(f) === filter);
    return list.sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name, "zh-CN")
        : sort === "size"
        ? b.size - a.size
        : new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }, [data, nav, parent, query, filter, sort]);
  const folders = visible.filter((f) => f.kind === "folder"),
    files = visible.filter((f) => f.kind === "file"),
    activeCount = data?.files.filter((f) => !f.trashed).length || 0,
    currentFolder = data?.files.find((f) => f.id === parent);
  const searchNameMatches = query.trim()
    ? (data?.files || [])
        .filter(
          (file) =>
            !file.trashed &&
            file.name.toLowerCase().includes(query.trim().toLowerCase())
        )
        .slice(0, 6)
    : [];
  const contentSearchResults = searchResults.filter(
    (result) => !searchNameMatches.some((file) => file.id === result.id)
  );
  const moveFolders = (data?.files || [])
      .filter((f) => f.kind === "folder" && !f.trashed)
      .sort((a, b) =>
        folderPath(a, data?.files || []).localeCompare(
          folderPath(b, data?.files || []),
          "zh-CN"
        )
      ),
    trashedCount = (data?.files || []).filter((f) => f.trashed).length;
  const crumbs: FileItem[] = [];
  let crumb = currentFolder;
  const visited = new Set<string>();
  while (crumb && !visited.has(crumb.id)) {
    visited.add(crumb.id);
    crumbs.unshift(crumb);
    const parentId = crumb.parentId;
    crumb = data?.files.find((f) => f.id === parentId);
  }
  const heading =
    currentFolder?.name ||
    (nav === "all"
      ? data?.workspace.personal
        ? "全部文件"
        : data?.workspace.name || "团队共享空间"
      : navs.find((n) => n.id === nav)?.label);
  const emptyTitle = query
    ? "没有找到相关文件"
    : nav === "trash"
    ? "回收站是空的"
    : nav === "starred"
    ? "还没有星标文件"
    : nav === "shared"
    ? "还没有他人共享的文件"
    : !data?.workspace.personal
    ? "这个空间还没有文件"
    : "还没有文件";
  const emptyText = query
    ? "试试其他关键词，或切换文件类型。"
    : nav === "starred"
    ? "为文件加上星标，下次就能更快找到。"
    : nav === "trash"
    ? "删除的文件会保留在这里，随时可以恢复。"
    : nav === "shared"
    ? "其他成员上传或创建的文件会显示在这里。"
    : !data?.workspace.personal
    ? "新建文档、表格，或上传文件，空间成员都会看到。"
    : "新建文档、表格，或直接上传文件。";
  function itemMenu(f: FileItem) {
    return (
      <div className="item-menu" role="menu">
        <button role="menuitem" onClick={() => open(f)}>
          <FolderOpen size={15} />
          {f.kind === "folder"
            ? f.trashed
              ? "详情与评论"
              : "打开文件夹"
            : onlineSheet(f)
            ? f.trashed
              ? "详情与评论"
              : "打开表格"
            : onlineDocument(f)
            ? f.trashed
              ? "详情与评论"
              : "打开文档"
            : onlineArtifact(f)
            ? f.trashed
              ? "详情与评论"
              : "打开" + artifactLabel(f)
            : f.trashed
            ? "详情与评论"
            : "预览文件"}
        </button>
        {f.kind === "file" && !f.trashed && (
          <button role="menuitem" onClick={() => openDetail(f)}>
            <MessageSquare size={15} />
            详情与评论
          </button>
        )}
        {f.kind === "file" &&
          !f.trashed &&
          !onlineSheet(f) &&
          !onlineDocument(f) &&
          !onlineArtifact(f) && (
            <a role="menuitem" href={"/api/files/" + f.id} download>
              <ArrowDownToLine size={15} />
              下载文件
            </a>
          )}
        {!f.trashed && (
          <button
            role="menuitem"
            onClick={() => void patch(f, { starred: !f.starred })}
          >
            <Star size={15} />
            {f.starred ? "取消星标" : "添加星标"}
          </button>
        )}
        {canEdit && (
          <>
            {!f.trashed && (
              <button
                role="menuitem"
                onClick={() => setDialog({ kind: "move", ids: [f.id] })}
              >
                <FolderOpen size={15} />
                移动到文件夹
              </button>
            )}
            <button
              role="menuitem"
              onClick={() => {
                setName(f.name);
                setDialog({ kind: "rename", file: f });
              }}
            >
              <FileText size={15} />
              重命名
            </button>
            <button
              role="menuitem"
              className={f.trashed ? "" : "danger-text"}
              onClick={() =>
                void patch(
                  f,
                  { trashed: !f.trashed },
                  f.trashed ? "文件已恢复" : "已移至回收站"
                )
              }
            >
              <Trash2 size={15} />
              {f.trashed ? "恢复文件" : "移至回收站"}
            </button>
          </>
        )}
      </div>
    );
  }

  const INTERNAL_DRAG_MIME = "application/x-yunhe-move";
  function hasFiles(e: React.DragEvent) {
    return (
      !e.dataTransfer.types.includes(INTERNAL_DRAG_MIME) &&
      e.dataTransfer.types.includes("Files")
    );
  }
  function isDescendantFolder(
    targetFolderId: string | null,
    ancestorId: string
  ): boolean {
    if (!targetFolderId || !data) return false;
    let cursor: string | null = targetFolderId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      if (cursor === ancestorId) return true;
      seen.add(cursor);
      const found = data.files.find((item) => item.id === cursor);
      cursor = found?.parentId || null;
    }
    return false;
  }
  function canAcceptInternalDrop(targetFolderId: string | null, ids: string[]) {
    if (!canEdit || busy || !ids.length) return false;
    if (targetFolderId !== null && ids.includes(targetFolderId)) return false;
    for (const id of ids) {
      const item = data?.files.find((entry) => entry.id === id);
      if (item?.kind === "folder" && isDescendantFolder(targetFolderId, id)) {
        return false;
      }
    }
    return true;
  }
  function startItemDrag(e: React.DragEvent, f: FileItem) {
    if (!canEdit || f.trashed || busy) return;
    const ids = selected.includes(f.id) ? [...selected] : [f.id];
    e.dataTransfer.setData(INTERNAL_DRAG_MIME, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = "move";
    setDragIds(ids);
    setMenu(null);
  }
  function endItemDrag() {
    setDragIds([]);
    setDropTarget(null);
  }
  function folderDragOver(
    e: React.DragEvent,
    targetFolderId: string | null,
    targetKey: string
  ) {
    if (!e.dataTransfer.types.includes(INTERNAL_DRAG_MIME)) return;
    if (!canAcceptInternalDrop(targetFolderId, dragIds)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (dropTarget !== targetKey) setDropTarget(targetKey);
  }
  function folderDragLeave(e: React.DragEvent, targetKey: string) {
    if (
      dropTarget === targetKey &&
      !e.currentTarget.contains(e.relatedTarget as Node | null)
    ) {
      setDropTarget(null);
    }
  }
  function folderDrop(e: React.DragEvent, targetFolderId: string | null) {
    if (!e.dataTransfer.types.includes(INTERNAL_DRAG_MIME)) return;
    e.preventDefault();
    e.stopPropagation();
    let ids = dragIds;
    try {
      const parsed = JSON.parse(e.dataTransfer.getData(INTERNAL_DRAG_MIME));
      if (Array.isArray(parsed)) {
        ids = parsed.filter((v): v is string => typeof v === "string");
      }
    } catch {
      // fallback to state
    }
    setDragIds([]);
    setDropTarget(null);
    if (!canAcceptInternalDrop(targetFolderId, ids)) return;
    void moveSelected(targetFolderId, ids);
  }
  function dragEnter(e: React.DragEvent) {
    if (!hasFiles(e) || !(canEdit || auth)) return;
    e.preventDefault();
    dragDepth.current += 1;
    if (!drag) setDrag(true);
  }
  function dragOver(e: React.DragEvent) {
    if (!hasFiles(e) || !(canEdit || auth)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!drag) setDrag(true);
  }
  function dragLeave(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDrag(false);
  }
  function cancelDrag() {
    dragDepth.current = 0;
    setDrag(false);
  }
  function dropUpload(e: React.DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDrag(false);
    if (!canEdit) {
      notify("当前工作空间为只读权限，无法上传文件", true);
      return;
    }
    if (busy) {
      notify("正在处理其他操作，请稍后拖入文件", true);
      return;
    }
    if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
  }
  return (
    <div
      className="app-shell docs-home"
      onDragEnter={dragEnter}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={dropUpload}
    >
      <input
        ref={uploadRef}
        type="file"
        multiple
        hidden
        onChange={(e) => e.target.files && void upload(e.target.files)}
      />
      <input
        ref={openRef}
        type="file"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void openLocalFile(file);
        }}
      />
      {mobile && (
        <button
          className="sidebar-scrim"
          aria-label="关闭侧栏"
          onClick={() => setMobile(false)}
        />
      )}
      <aside className={"sidebar " + (mobile ? "mobile-open" : "")}>
        <button
          className="brand"
          onClick={() => navigate("all")}
          aria-label="云合首页"
        >
          <span className="brand-mark">
            <img src="/favicon.svg" alt="" />
          </span>
          <span>
            云合文档<span className="brand-en">YUNHE DOCS</span>
          </span>
        </button>
        <div className="space-tree" aria-label="空间导航">
          <a
            className={
              "space-root-item" + (data?.workspace.personal ? " active" : "")
            }
            href="/"
          >
            <span className="space-root-avatar">
              {data?.user.avatarUrl ? (
                <img src={data.user.avatarUrl} alt="我的空间" />
              ) : (
                "我"
              )}
            </span>
            <span>
              <strong>我的空间</strong>
              <small>个人文件与文件夹</small>
            </span>
          </a>
          <div className="space-tree-head">
            <span className="nav-caption">团队空间</span>
            <a href="/spaces" title="管理团队空间" aria-label="管理团队空间">
              <Plus size={15} />
            </a>
          </div>
          <div className="space-tree-list">
            {data?.workspaces.map((space) => {
              const active = data.workspace.id === space.id;
              return (
                <div
                  className={"space-tree-row" + (active ? " active" : "")}
                  key={space.id}
                >
                  <a
                    className="space-tree-main"
                    href={"/spaces/" + encodeURIComponent(space.id)}
                  >
                    <span
                      className={
                        "space-tree-avatar workspace-style-" +
                        (space.colorStyle || "blue")
                      }
                    >
                      {space.iconUrl ? (
                        <img src={space.iconUrl} alt={space.name} />
                      ) : (
                        <Folder size={16} strokeWidth={1.8} />
                      )}
                    </span>
                    <span>
                      <strong>{space.name}</strong>
                      <small>
                        {space.role === "owner"
                          ? "我管理"
                          : space.role === "editor"
                          ? "成员 · 可编辑"
                          : "成员 · 只读"}
                      </small>
                    </span>
                  </a>
                  <a
                    className="space-tree-gear"
                    href={
                      "/settings/space?spaceId=" + encodeURIComponent(space.id)
                    }
                    aria-label={space.name + " 空间设置"}
                    title="空间设置"
                  >
                    <Settings size={14} />
                  </a>
                </div>
              );
            })}
            {data && data.workspaces.length === 0 && (
              <a className="space-tree-empty" href="/spaces">
                创建或加入团队空间
              </a>
            )}
          </div>
        </div>
        <span className="nav-caption">文件与协作</span>
        <nav>
          {navs.map((n) => (
            <button
              key={n.id}
              className={
                "nav-item " + (!contactsActive && nav === n.id ? "active" : "")
              }
              onClick={() => navigate(n.id)}
            >
              <n.icon size={19} strokeWidth={1.7} />
              <span>{n.label}</span>
            </button>
          ))}
          <button
            className={
              "nav-item friends-nav-item " + (contactsActive ? "active" : "")
            }
            onClick={() => {
              setMobile(false);
              window.dispatchEvent(
                new CustomEvent("yunhe:messenger", {
                  detail: {
                    open: true,
                    view: "list",
                    contactsPage: true,
                    source: "nav",
                  },
                })
              );
            }}
          >
            <Contact size={19} strokeWidth={1.7} />
            <span>联系人</span>
            {data && data.friendUnread + data.friendRequests > 0 && (
              <span className="nav-count friends-count">
                {data.friendUnread + data.friendRequests > 99
                  ? "99+"
                  : data.friendUnread + data.friendRequests}
              </span>
            )}
          </button>
        </nav>
        <div className="sidebar-line" />
        <div className="sidebar-bottom">
          <div className="storage-head">
            <span>
              <HardDrive size={16} />
              存储空间
            </span>
            <span>{bytes(data?.storageBytes || 0)}</span>
          </div>
          <div className="storage-track">
            <span
              style={{
                width:
                  Math.min(100, ((data?.storageBytes || 0) / 1024 ** 3) * 100) +
                  "%",
              }}
            />
          </div>
          <button
            className="help-button"
            onClick={() => window.location.assign("/guide")}
          >
            <CircleHelp size={17} />
            使用指南
            <ArrowRight size={15} />
          </button>
          <div className="sidebar-foot">
            <span
              className={
                "status-dot " +
                (connection === "connected" ? "" : "disconnected")
              }
            />
            {connection === "connected"
              ? "云端已连接"
              : auth
              ? "登录后开启同步"
              : connection === "disconnected"
              ? "连接已中断"
              : "正在连接云端"}
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-path">
            <button
              className="icon-button mobile-menu"
              aria-label="打开菜单"
              onClick={() => setMobile(true)}
            >
              <Menu size={21} />
            </button>
            <Cloud size={18} />
            <a className="topbar-home-link" href="/">
              我的空间
            </a>
            {data && !data.workspace.personal && (
              <>
                <ChevronRight size={14} />
                <a
                  className="topbar-space-context"
                  href={"/spaces/" + encodeURIComponent(data.workspace.id)}
                  title={data.workspace.name}
                >
                  <span
                    className={
                      "topbar-space-avatar workspace-style-" +
                      (data.workspace.colorStyle || "blue")
                    }
                  >
                    {data.workspace.iconUrl ? (
                      <img
                        src={data.workspace.iconUrl}
                        alt={data.workspace.name}
                      />
                    ) : (
                      <Folder size={14} strokeWidth={1.8} />
                    )}
                  </span>
                  <span className="topbar-team-name">
                    {data.workspace.name}
                  </span>
                </a>
              </>
            )}
            <ChevronRight size={14} />
            <strong>
              {currentFolder
                ? "全部文件"
                : nav === "all" && !data?.workspace.personal
                ? "共享空间"
                : navs.find((n) => n.id === nav)?.label}
            </strong>
          </div>
          <div className="topbar-actions">
            <div
              className="global-search-wrap"
              onClick={(e) => e.stopPropagation()}
            >
              <label
                className={"global-search " + (searchOpen ? "focused" : "")}
              >
                <Search size={17} />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => {
                    setAccountMenuOpen(false);
                    const value = e.target.value;
                    setQuery(value);
                    if (value.trim()) {
                      setSearchOpen(true);
                    } else {
                      setSearchOpen(false);
                      setSearchResults([]);
                      setSearchError("");
                      setSearchLoading(false);
                    }
                  }}
                  onFocus={() => {
                    setAccountMenuOpen(false);
                    if (query.trim()) setSearchOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && query.trim()) {
                      e.preventDefault();
                      setSearchOpen(true);
                    }
                  }}
                  placeholder="搜索文件名称或正文内容…"
                  aria-label="搜索文件"
                />
                {query ? (
                  <button
                    type="button"
                    className="global-search-clear"
                    aria-label="清空搜索"
                    onClick={() => {
                      setQuery("");
                      setSearchOpen(false);
                      setSearchResults([]);
                      setSearchError("");
                      setSearchLoading(false);
                      searchRef.current?.focus();
                    }}
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <span>⌘ K</span>
                )}
              </label>
              {searchOpen && query.trim() && (
                <div
                  className="global-search-panel"
                  role="region"
                  aria-label="搜索结果"
                >
                  <div className="global-search-panel-head">
                    <strong>搜索“{query.trim()}”</strong>
                    <span>
                      {searchNameMatches.length + contentSearchResults.length}{" "}
                      条结果
                    </span>
                  </div>
                  <div className="global-search-panel-body">
                    {searchNameMatches.length > 0 && (
                      <section>
                        <h3>文件名称匹配</h3>
                        {searchNameMatches.map((file) => (
                          <button
                            type="button"
                            className="global-search-item"
                            key={file.id}
                            onClick={() => {
                              setSearchOpen(false);
                              open(file);
                            }}
                          >
                            <span className="global-search-item-icon">
                              {file.kind === "folder" ? (
                                <Folder size={17} />
                              ) : onlineSheet(file) ? (
                                <Table size={17} />
                              ) : (
                                <FileText size={17} />
                              )}
                            </span>
                            <span>
                              <strong>{file.name}</strong>
                              <small>
                                {file.kind === "folder"
                                  ? "文件夹"
                                  : bytes(file.size) +
                                    " · " +
                                    date(file.updatedAt)}
                              </small>
                            </span>
                            <ChevronRight size={14} />
                          </button>
                        ))}
                      </section>
                    )}
                    {searchLoading ? (
                      <div className="global-search-state">
                        <LoaderCircle size={18} className="spin" />
                        <span>正在搜索文档正文、表格和附件…</span>
                      </div>
                    ) : searchError ? (
                      <div className="global-search-state error">
                        <CircleHelp size={18} />
                        <span>{searchError}</span>
                      </div>
                    ) : contentSearchResults.length > 0 ? (
                      <section>
                        <h3>内容匹配</h3>
                        {contentSearchResults.map((result) => (
                          <a
                            className="global-search-item"
                            key={result.id + (result.location || "")}
                            href={
                              result.href ||
                              (result.mime === "application/vnd.yunhe.sheet"
                                ? "/sheets/"
                                : "/docs/") + result.id
                            }
                            onClick={() => setSearchOpen(false)}
                          >
                            <span className="global-search-item-icon">
                              {result.mime === "application/vnd.yunhe.sheet" ? (
                                <Table size={17} />
                              ) : (
                                <FileText size={17} />
                              )}
                            </span>
                            <span>
                              <strong>{result.name}</strong>
                              <small>
                                {result.snippet ||
                                  result.location ||
                                  "匹配到正文内容"}
                              </small>
                            </span>
                            {result.location && <em>{result.location}</em>}
                            <ChevronRight size={14} />
                          </a>
                        ))}
                      </section>
                    ) : searchNameMatches.length > 0 ? (
                      <div className="global-search-state">
                        <Check size={17} />
                        <span>
                          名称匹配已完成；文档正文、表格和附件中没有更多内容。
                        </span>
                      </div>
                    ) : (
                      <div className="global-search-state empty">
                        <Search size={22} />
                        <div>
                          <strong>没有找到“{query.trim()}”</strong>
                          <span>
                            检查关键词是否正确，或换一个更短的词再试。
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="global-search-panel-foot">
                    <span>搜索你有权访问的全部空间文档、表格与附件</span>
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        setSearchOpen(false);
                      }}
                    >
                      清除搜索
                    </button>
                  </div>
                </div>
              )}
            </div>
            {data && <NotificationBell />}
            <span className="topbar-divider" />
            {data ? (
              <div className="account-actions">
                <div className="account-menu-wrap">
                  <button
                    className="profile-button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAccountMenuOpen((v) => !v);
                    }}
                    aria-label="打开账号菜单"
                    aria-haspopup="menu"
                    aria-expanded={accountMenuOpen}
                    title={data.user.name + " · " + data.user.email}
                  >
                    <Avatar
                      name={data.user.name}
                      style={data.user.avatarStyle}
                      src={data.user.avatarUrl}
                    />
                    <span className="account-email">{data.user.name}</span>
                    <ChevronDown size={13} />
                  </button>
                  {accountMenuOpen && (
                    <div
                      className="account-menu"
                      role="menu"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="account-menu-head">
                        <Avatar
                          name={data.user.name}
                          style={data.user.avatarStyle}
                          src={data.user.avatarUrl}
                        />
                        <span>
                          <strong>{data.user.name}</strong>
                          <small>
                            @{data.user.username} · {data.user.email}
                          </small>
                        </span>
                      </div>
                      <a role="menuitem" href="/account#profile">
                        <Settings size={16} />
                        <span>公共资料</span>
                      </a>
                      <a role="menuitem" href="/settings/app">
                        <Palette size={16} />
                        <span>软件设置</span>
                      </a>
                      <a role="menuitem" href="/account#account">
                        <Mail size={16} />
                        <span>邮箱与账号</span>
                      </a>
                      <a role="menuitem" href="/account#security">
                        <ShieldCheck size={16} />
                        <span>密码、两步验证与安全</span>
                      </a>
                      <a role="menuitem" href="/account#sessions">
                        <Users size={16} />
                        <span>登录设备</span>
                      </a>
                      <button
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          window.dispatchEvent(
                            new CustomEvent("yunhe:messenger", {
                              detail: {
                                open: true,
                                view: "list",
                                contactsPage: true,
                                source: "nav",
                              },
                            })
                          );
                        }}
                      >
                        <MessageSquare size={16} />
                        <span>
                          消息与通知
                          {data.friendUnread + data.friendRequests > 0
                            ? " · " + (data.friendUnread + data.friendRequests)
                            : ""}
                        </span>
                      </button>
                      <a role="menuitem" href="/spaces">
                        <Cloud size={16} />
                        <span>团队空间</span>
                      </a>
                      <a
                        role="menuitem"
                        href={
                          data.workspace.personal
                            ? "/settings/space"
                            : "/settings/space?spaceId=" +
                              encodeURIComponent(data.workspace.id)
                        }
                      >
                        <Settings size={16} />
                        <span>空间设置</span>
                      </a>
                      {!data.workspace.personal && (
                        <button
                          role="menuitem"
                          type="button"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            window.location.assign(
                              "/settings/space?spaceId=" +
                                encodeURIComponent(data.workspace.id)
                            );
                          }}
                        >
                          <Users size={16} />
                          <span>成员与权限</span>
                        </button>
                      )}
                      <a
                        role="menuitem"
                        href="/about"
                        onClick={() => setAccountMenuOpen(false)}
                      >
                        <CircleHelp size={16} />
                        <span>关于云合文档</span>
                      </a>
                      <div className="account-menu-divider" />
                      <button
                        role="menuitem"
                        type="button"
                        className="danger"
                        onClick={() => void logout()}
                        disabled={loggingOut}
                      >
                        {loggingOut ? (
                          <LoaderCircle className="spin" size={16} />
                        ) : (
                          <LogOut size={16} />
                        )}
                        <span>退出登录</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <button className="login-link" onClick={goLogin}>
                登录 / 注册
              </button>
            )}
          </div>
        </header>
        <main className="workspace-main">
          <div
            className={"page-heading " + (nav === "trash" ? "trash-mode" : "")}
          >
            <div>
              <h1>
                {heading}
                <span>
                  {nav === "all" && !parent ? activeCount : visible.length}{" "}
                  个项目
                </span>
              </h1>
              <p>
                {nav === "trash"
                  ? "删除的文件会保留在这里，可以恢复或永久删除。"
                  : nav === "starred"
                  ? "已加星标的文件会集中显示在这里。"
                  : data && !data.workspace.personal
                  ? "团队成员会按各自权限查看和编辑这里的文件。"
                  : "新建文档、表格，或上传本地文件。"}
              </p>
            </div>
            <div className="heading-actions">
              {(canEdit || auth) && (
                <>
                  {nav !== "trash" && (
                    <div className="quick-create-pair">
                      <button
                        className="button primary new-document-button"
                        onClick={() => create()}
                        disabled={busy}
                      >
                        <Plus size={17} />
                        新建
                      </button>
                      <button
                        className="button secondary open-local-button"
                        onClick={() => {
                          if (!login()) openRef.current?.click();
                        }}
                        disabled={busy}
                        title="打开本地文件并保存到当前协作空间"
                      >
                        <FolderOpen size={17} />
                        打开
                      </button>
                    </div>
                  )}
                  {nav === "trash" && owner && (
                    <button
                      className="button danger clear-trash-button"
                      onClick={() =>
                        setDialog({
                          kind: "trash-confirm",
                          mode: "all",
                          count: trashedCount,
                        })
                      }
                      disabled={busy || !trashedCount}
                      title={
                        trashedCount
                          ? "永久删除回收站中的所有项目"
                          : "回收站已经是空的"
                      }
                    >
                      <Trash2 size={17} />
                      <span>清空回收站</span>
                    </button>
                  )}
                </>
              )}
              {data && !canEdit && (
                <span className="role-label">
                  <ShieldCheck size={16} />
                  只读访问
                </span>
              )}
            </div>
          </div>
          {auth && (
            <div className="auth-banner">
              <ShieldCheck size={18} />
              <span>
                <strong>你的团队空间，即刻就绪。</strong>{" "}
                登录后即可安全保存文件、邀请成员，一起协作。
              </span>
              <button onClick={goLogin}>
                开始使用
                <ArrowRight size={15} />
              </button>
            </div>
          )}
          {connection === "disconnected" && !auth && (
            <div className="connection-banner" role="status">
              <Cloud size={18} />
              <span>
                暂时无法连接云端，当前显示上次同步的内容。连接恢复后将自动更新。
              </span>
              <button onClick={() => void load()} disabled={refreshing}>
                <RefreshCw size={14} className={refreshing ? "spin" : ""} />
                重新连接
              </button>
            </div>
          )}
          {uploadProgress && (
            <div className="upload-progress" role="status" aria-live="polite">
              <span className="upload-progress-icon">
                <LoaderCircle className="spin" size={18} />
              </span>
              <div className="upload-progress-copy">
                <strong>
                  正在上传 · 已完成 {uploadProgress.done}/{uploadProgress.total}
                </strong>
                <span title={uploadProgress.name}>{uploadProgress.name}</span>
              </div>
              <div className="upload-progress-track" aria-hidden="true">
                <span
                  style={{
                    width:
                      Math.max(
                        6,
                        Math.round(
                          (uploadProgress.done / uploadProgress.total) * 100
                        )
                      ) + "%",
                  }}
                />
              </div>
            </div>
          )}
          <div className="content-grid">
            <section className="files-column">
              {nav === "all" &&
                !parent &&
                !query &&
                !!data?.files.some((f) => onlineDocument(f) && !f.trashed) && (
                  <section className="continue-section">
                    <div className="hub-title">
                      <h2>继续编辑</h2>
                      <span>最近更新的在线文档</span>
                    </div>
                    <div className="recent-documents">
                      {data.files
                        .filter((f) => onlineDocument(f) && !f.trashed)
                        .slice(0, 3)
                        .map((f) => (
                          <button
                            className="recent-document"
                            key={f.id}
                            onClick={() => open(f)}
                          >
                            <span
                              className="recent-doc-sheet"
                              aria-hidden="true"
                            >
                              <FileText size={23} />
                              <i />
                              <i />
                              <i />
                            </span>
                            <strong>{f.name}</strong>
                            <span>
                              <Avatar tiny name={f.ownerName} />
                              {f.ownerId === data.user.id ? "我" : f.ownerName}
                              <small>{ago(f.updatedAt)}</small>
                            </span>
                          </button>
                        ))}
                    </div>
                  </section>
                )}

              <div className="file-controls">
                <div className="type-tabs" role="tablist" aria-label="文件类型">
                  {types.map((t) => (
                    <button
                      key={t.id}
                      role="tab"
                      aria-selected={filter === t.id}
                      className={filter === t.id ? "selected" : ""}
                      onClick={() => setFilter(t.id)}
                    >
                      <t.icon size={15} />
                      {t.label}
                    </button>
                  ))}
                </div>
                <div className="view-toggle">
                  <button
                    className={view === "grid" ? "selected" : ""}
                    onClick={() => setView("grid")}
                    aria-label="网格视图"
                  >
                    <Grid2X2 size={17} />
                  </button>
                  <button
                    className={view === "list" ? "selected" : ""}
                    onClick={() => setView("list")}
                    aria-label="列表视图"
                  >
                    <List size={18} />
                  </button>
                </div>
              </div>
              {parent && (
                <div className="folder-breadcrumb">
                  <button
                    className={
                      dropTarget === "__root__" ? "is-drop-target" : ""
                    }
                    onClick={() => setParent(null)}
                    onDragOver={(e) => folderDragOver(e, null, "__root__")}
                    onDragLeave={(e) => folderDragLeave(e, "__root__")}
                    onDrop={(e) => folderDrop(e, null)}
                  >
                    全部文件
                  </button>
                  {crumbs.map((f) => (
                    <span key={f.id}>
                      <ChevronRight size={13} />
                      <button
                        className={dropTarget === f.id ? "is-drop-target" : ""}
                        onClick={() => setParent(f.id)}
                        onDragOver={(e) => folderDragOver(e, f.id, f.id)}
                        onDragLeave={(e) => folderDragLeave(e, f.id)}
                        onDrop={(e) => folderDrop(e, f.id)}
                      >
                        {f.name}
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {folders.length > 0 && (
                <section className="folder-section">
                  <div className="section-heading">
                    <h2>
                      文件夹 <span>{folders.length}</span>
                    </h2>
                    <span>
                      {dragIds.length
                        ? `拖到目标文件夹即可移动（${dragIds.length} 项）`
                        : "一起整理，有条不紊"}
                    </span>
                  </div>
                  <div className="folder-grid">
                    {folders.map((f, i) => (
                      <div
                        className={
                          "folder-card tone-" +
                          (i % 3) +
                          (dragIds.includes(f.id) ? " is-dragging-item" : "") +
                          (dropTarget === f.id ? " is-drop-target" : "")
                        }
                        key={f.id}
                        draggable={canEdit && !f.trashed}
                        onDragStart={(e) => startItemDrag(e, f)}
                        onDragEnd={endItemDrag}
                        onDragOver={(e) => folderDragOver(e, f.id, f.id)}
                        onDragLeave={(e) => folderDragLeave(e, f.id)}
                        onDrop={(e) => folderDrop(e, f.id)}
                      >
                        <button className="folder-main" onClick={() => open(f)}>
                          <div className="folder-card-icon">
                            <Folder
                              size={37}
                              strokeWidth={1.15}
                              fill="currentColor"
                            />
                          </div>
                          <h3>{f.name}</h3>
                          <p>
                            {data?.files.filter(
                              (x) => x.parentId === f.id && !x.trashed
                            ).length || 0}{" "}
                            个项目<span>·</span>
                            {date(f.updatedAt)}
                          </p>
                        </button>
                        <div className="folder-menu-wrap">
                          <button
                            className="icon-button small"
                            aria-label={f.name + " 更多操作"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenu(menu === f.id ? null : f.id);
                            }}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                          {menu === f.id && itemMenu(f)}
                        </div>
                        {f.starred && (
                          <Star
                            className="folder-star"
                            size={13}
                            fill="currentColor"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <section className="file-section">
                <div className="section-heading file-section-heading">
                  <h2>
                    {query
                      ? "搜索结果"
                      : nav === "trash"
                      ? "已删除文件"
                      : "文件"}
                    <span>{files.length}</span>
                  </h2>
                  <div className="file-sort">
                    <label>
                      <select
                        value={sort}
                        onChange={(e) => setSort(e.target.value)}
                        aria-label="文件排序"
                      >
                        <option value="updated">最近更新 ↓</option>
                        <option value="name">文件名称 ↓</option>
                        <option value="size">文件大小 ↓</option>
                      </select>
                    </label>
                    <button
                      className={
                        "icon-button small " + (refreshing ? "spin" : "")
                      }
                      aria-label="刷新文件"
                      onClick={() => void load()}
                    >
                      <RefreshCw size={14} />
                    </button>
                  </div>
                </div>
                {selected.length > 0 && (
                  <div className="selection-bar">
                    <span className="selection-count">
                      已选择 {selected.length} 个文件
                    </span>
                    <div className="selection-actions">
                      {nav !== "trash" && canEdit && (
                        <button
                          className="selection-move"
                          onClick={() =>
                            setDialog({ kind: "move", ids: [...selected] })
                          }
                          disabled={busy}
                        >
                          <FolderOpen size={14} />
                          移动到文件夹
                        </button>
                      )}
                      {canEdit && (
                        <button onClick={() => void bulk()} disabled={busy}>
                          <Trash2 size={14} />
                          {nav === "trash" ? "恢复" : "移至回收站"}
                        </button>
                      )}
                      {nav === "trash" && owner && (
                        <button
                          className="danger-text selection-purge"
                          onClick={() =>
                            setDialog({
                              kind: "trash-confirm",
                              mode: "selected",
                              count: selected.length,
                              ids: [...selected],
                            })
                          }
                          disabled={busy}
                        >
                          <Trash2 size={14} />
                          永久删除所选
                        </button>
                      )}
                      <button
                        className="selection-cancel"
                        onClick={() => setSelected([])}
                      >
                        取消选择
                      </button>
                    </div>
                  </div>
                )}
                {loading ? (
                  <div className="loading-state">
                    <LoaderCircle className="spin" size={24} />
                    <span>正在加载文件…</span>
                  </div>
                ) : files.length === 0 ? (
                  <div
                    className={
                      "empty-state " + (folders.length ? "compact" : "")
                    }
                  >
                    <div className="empty-illustration">
                      <span />
                      <FolderOpen size={42} strokeWidth={1.25} />
                      <i>
                        <Plus size={14} />
                      </i>
                    </div>
                    <h3>{emptyTitle}</h3>
                    <p>{emptyText}</p>
                    {(canEdit || auth) && !query && nav === "all" && (
                      <button
                        className="button secondary"
                        onClick={() => {
                          if (!login()) uploadRef.current?.click();
                        }}
                      >
                        <Upload size={15} />
                        上传第一份文件
                      </button>
                    )}
                    <span className="empty-hint">
                      {nav === "all" && !query ? "也可以将文件拖拽到这里" : ""}
                    </span>
                  </div>
                ) : view === "list" ? (
                  <div className="table-wrap">
                    <table className="files-table">
                      <thead>
                        <tr>
                          <th className="checkbox-cell">
                            <input
                              type="checkbox"
                              aria-label="选择全部文件"
                              checked={files.every((f) =>
                                selected.includes(f.id)
                              )}
                              onChange={(e) =>
                                setSelected(
                                  e.target.checked ? files.map((f) => f.id) : []
                                )
                              }
                            />
                          </th>
                          <th>文件名称</th>
                          <th className="owner-col">所有者</th>
                          <th className="date-col">最近更新</th>
                          <th className="size-col">大小</th>
                          <th className="actions-cell" />
                        </tr>
                      </thead>
                      <tbody>
                        {files.map((f) => (
                          <tr
                            key={f.id}
                            draggable={canEdit && !f.trashed}
                            onDragStart={(e) => startItemDrag(e, f)}
                            onDragEnd={endItemDrag}
                            className={
                              (selected.includes(f.id) ? "row-selected" : "") +
                              (dragIds.includes(f.id)
                                ? " is-dragging-item"
                                : "")
                            }
                          >
                            <td className="checkbox-cell">
                              <input
                                type="checkbox"
                                aria-label={"选择 " + f.name}
                                checked={selected.includes(f.id)}
                                onChange={(e) =>
                                  setSelected(
                                    e.target.checked
                                      ? [...selected, f.id]
                                      : selected.filter((id) => id !== f.id)
                                  )
                                }
                              />
                            </td>
                            <td>
                              <button
                                className="file-name"
                                onClick={() => open(f)}
                              >
                                <FileIcon file={f} />
                                <span>
                                  {f.name}
                                  {onlineDocument(f) && (
                                    <small className="online-badge">
                                      在线文档
                                    </small>
                                  )}
                                  {onlineSheet(f) && (
                                    <small className="online-badge sheet">
                                      在线表格
                                    </small>
                                  )}
                                  {onlineArtifact(f) && (
                                    <small className="online-badge artifact">
                                      {artifactLabel(f)}
                                    </small>
                                  )}
                                  {!onlineDocument(f) &&
                                    !onlineSheet(f) &&
                                    !onlineArtifact(f) &&
                                    f.version > 1 && (
                                      <small>v{f.version}</small>
                                    )}
                                </span>
                                {f.starred && (
                                  <Star
                                    className="star-filled"
                                    size={13}
                                    fill="currentColor"
                                  />
                                )}
                              </button>
                            </td>
                            <td className="owner-col">
                              <div className="owner-cell">
                                <Avatar name={f.ownerName} tiny />
                                {f.ownerId === data?.user.id
                                  ? "我"
                                  : f.ownerName}
                              </div>
                            </td>
                            <td className="date-col muted">
                              {date(f.updatedAt)}
                            </td>
                            <td className="size-col muted">{bytes(f.size)}</td>
                            <td className="actions-cell">
                              <div className="row-actions">
                                {!f.trashed && (
                                  <button
                                    className={
                                      "icon-button small star-action " +
                                      (f.starred ? "is-starred" : "")
                                    }
                                    aria-label={
                                      f.starred
                                        ? "取消 " + f.name + " 星标"
                                        : "为 " + f.name + " 添加星标"
                                    }
                                    onClick={() =>
                                      void patch(f, { starred: !f.starred })
                                    }
                                  >
                                    <Star
                                      size={15}
                                      fill={f.starred ? "currentColor" : "none"}
                                    />
                                  </button>
                                )}
                                <button
                                  className="icon-button small"
                                  aria-label={f.name + " 更多操作"}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMenu(menu === f.id ? null : f.id);
                                  }}
                                >
                                  <MoreHorizontal size={18} />
                                </button>
                                {menu === f.id && itemMenu(f)}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="file-grid">
                    {files.map((f) => (
                      <div
                        className={
                          "file-card" +
                          (dragIds.includes(f.id) ? " is-dragging-item" : "")
                        }
                        key={f.id}
                        draggable={canEdit && !f.trashed}
                        onDragStart={(e) => startItemDrag(e, f)}
                        onDragEnd={endItemDrag}
                      >
                        <button
                          className="file-card-main"
                          onClick={() => open(f)}
                        >
                          <div
                            className={
                              "file-card-preview " +
                              kind(f) +
                              ((kind(f) === "image" || kind(f) === "video") &&
                              !f.trashed
                                ? " has-cover"
                                : "")
                            }
                          >
                            {!f.trashed && kind(f) === "image" && (
                              <img
                                className="file-card-cover"
                                src={"/api/files/" + f.id + "?inline=1"}
                                alt={f.name + " 封面"}
                                loading="lazy"
                                onError={(event) => {
                                  event.currentTarget.style.display = "none";
                                }}
                              />
                            )}
                            {!f.trashed && kind(f) === "video" && (
                              <video
                                className="file-card-cover"
                                src={"/api/files/" + f.id + "?inline=1"}
                                muted
                                playsInline
                                preload="metadata"
                                aria-label={f.name + " 视频封面"}
                                onLoadedMetadata={(event) => {
                                  const video = event.currentTarget;
                                  if (video.duration > 0.1)
                                    video.currentTime = 0.1;
                                }}
                                onError={(event) => {
                                  event.currentTarget.style.display = "none";
                                }}
                              />
                            )}
                            <FileIcon file={f} large />
                          </div>
                          <strong>{f.name}</strong>
                          <p>
                            {bytes(f.size)}
                            <span>·</span>
                            {date(f.updatedAt)}
                          </p>
                        </button>
                        <div className="file-card-menu">
                          <button
                            className="icon-button small"
                            aria-label={f.name + " 更多操作"}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenu(menu === f.id ? null : f.id);
                            }}
                          >
                            <MoreHorizontal size={18} />
                          </button>
                          {menu === f.id && itemMenu(f)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="table-footer">
                  <span>
                    {visible.length} 个项目
                    {selected.length
                      ? " · 已选择 " + selected.length + " 个"
                      : ""}
                  </span>
                  <span>
                    <CheckCheck size={14} />
                    {connection === "connected"
                      ? "所有更改已同步至云端"
                      : auth
                      ? "登录后安全保存至云端"
                      : connection === "disconnected"
                      ? "连接中断，等待重新同步"
                      : "正在连接云端"}
                  </span>
                </div>
              </section>
              <div className="bottom-note">
                <ShieldCheck size={14} />
                文件仅对空间成员可见<span>自动保存</span>
              </div>
            </section>
            <aside className="right-rail">
              <section className="team-card">
                <div className="section-heading">
                  <h2>团队空间</h2>
                  <Users size={17} />
                </div>
                {data?.workspace.personal || !data ? (
                  <div className="team-launch-card">
                    <div className="team-launch-art">
                      <Folder size={26} />
                      <span>
                        <Users size={14} />
                      </span>
                    </div>
                    <strong>需要多人协作？</strong>
                    <p>创建或加入团队空间，共享文件并分配成员权限。</p>
                    <button
                      className="invite-button"
                      onClick={() => window.location.assign("/spaces")}
                    >
                      <Users size={15} />
                      打开团队空间
                    </button>
                  </div>
                ) : (
                  <>
                    <p>{data.workspace.name}</p>
                    <div className="team-faces">
                      {data.members.slice(0, 4).map((m, i) => (
                        <Avatar
                          key={m.id}
                          name={m.name}
                          index={i}
                          style={m.avatarStyle}
                          src={m.avatarUrl}
                        />
                      ))}
                      <button aria-label="邀请伙伴" onClick={team}>
                        <Plus size={16} />
                      </button>
                      <span>{data.members.length} 位团队成员</span>
                    </div>
                    {data.members.length > 0 && (
                      <div className="team-card-roster">
                        {data.members.slice(0, 3).map((member, index) => (
                          <button key={member.id} type="button" onClick={team}>
                            <Avatar
                              name={member.name}
                              tiny
                              index={index}
                              style={member.avatarStyle}
                              src={member.avatarUrl}
                            />
                            <span>
                              <strong>
                                {member.name}
                                {member.id === data.user.id ? "（我）" : ""}
                              </strong>
                              <small>
                                {member.role === "owner"
                                  ? "队长"
                                  : member.role === "editor"
                                  ? "成员 · 可编辑"
                                  : "成员 · 只读"}
                              </small>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <button className="invite-button" onClick={team}>
                      <UserPlus size={15} />
                      {owner || auth ? "管理团队与邀请" : "查看团队成员"}
                    </button>
                  </>
                )}
              </section>
              <section className="activity-card" id="activity-panel">
                <div className="section-heading">
                  <h2>协作动态</h2>
                  <span
                    className={
                      "live-label " +
                      (connection === "disconnected" ? "offline" : "")
                    }
                  >
                    <i />
                    {connection === "connected"
                      ? "自动同步"
                      : connection === "disconnected"
                      ? "同步中断"
                      : "正在连接"}
                  </span>
                </div>
                <div className="activity-rule" />
                {data?.activities.length ? (
                  <div className="activity-list">
                    {data.activities.slice(0, 6).map((a, i) => (
                      <div className="activity-item" key={a.id}>
                        <span className={"activity-marker color-" + (i % 4)}>
                          {/上传|upload/i.test(a.action) ? (
                            <Upload size={13} />
                          ) : /评论|comment/i.test(a.action) ? (
                            <MessageSquare size={13} />
                          ) : (
                            <Folder size={13} />
                          )}
                        </span>
                        <div>
                          <p>
                            <strong>
                              {a.actor === data.user.name ? "你" : a.actor}
                            </strong>{" "}
                            {a.action}
                          </p>
                          <span className="activity-target">{a.target}</span>
                          <time>{ago(a.createdAt)}</time>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="activity-empty">
                    <span>
                      <Clock3 size={23} strokeWidth={1.4} />
                    </span>
                    <h3>还没有动态</h3>
                    <p>文件上传、编辑和评论记录会显示在这里。</p>
                    <div className="activity-placeholder">
                      <i />
                      <span />
                      <span />
                    </div>
                  </div>
                )}
                <div className="sync-foot">
                  <span
                    className={
                      "status-dot " +
                      (connection === "connected" ? "" : "disconnected")
                    }
                  />
                  {synced
                    ? "上次成功同步 " +
                      synced.toLocaleTimeString("zh-CN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "正在等待同步"}
                </div>
              </section>
              <section className="tip-card">
                <span className="tip-icon">
                  <CheckCheck size={17} />
                </span>
                <div>
                  <h3>协作编辑自动保存</h3>
                  <p>
                    成员可以同时编辑同一份文档，保存状态会显示更改是否已同步。
                  </p>
                  <button onClick={() => window.location.assign("/guide")}>
                    查看完整使用指南
                    <ArrowRight size={13} />
                  </button>
                </div>
              </section>
            </aside>
          </div>
        </main>
      </div>
      {drag && (
        <div className="drop-overlay">
          <div className="docs-drop-panel">
            <span className="docs-drop-badge">
              <CloudUpload size={40} strokeWidth={1.4} />
            </span>
            <h2>释放以上传文件</h2>
            <p>上传至 {currentFolder?.name || "全部文件"}</p>
            <span className="docs-drop-limit">
              单个文件不超过 20 MB · 支持多选
            </span>
            <button className="button secondary" onClick={cancelDrag}>
              取消上传
            </button>
          </div>
        </div>
      )}
      {toast && (
        <div className={"toast " + (toast.error ? "error" : "")} role="status">
          {toast.error ? <CircleHelp size={18} /> : <Check size={18} />}
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={15} />
          </button>
        </div>
      )}

      {preview && (
        <FilePreview
          file={preview}
          items={visible.filter(
            (item) =>
              !item.trashed &&
              item.kind === "file" &&
              previewModeFor(item) === "image"
          )}
          onSelect={(next) => {
            const found = visible.find((item) => item.id === next.id);
            if (found) setPreview(found);
          }}
          onClose={closePreview}
        />
      )}
      {dialog && dialog.kind !== "team" && (
        <div
          className="modal-overlay"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDialog(null);
          }}
        >
          <div
            ref={modalRef}
            className={
              "modal " +
              (dialog.kind === "detail" || dialog.kind === "move"
                ? "modal-wide"
                : "")
            }
            role="dialog"
            aria-modal="true"
            aria-labelledby="dialog-title"
          >
            <button
              className="modal-close icon-button"
              aria-label="关闭弹窗"
              onClick={() => setDialog(null)}
            >
              <X size={20} />
            </button>
            {dialog.kind === "rename" && (
              <form onSubmit={saveName}>
                <span className="modal-symbol">
                  <FileText size={25} />
                </span>
                <h2 id="dialog-title">重命名文件</h2>
                <p>一个清晰的名字，让文件更容易被找到。</p>
                <label className="form-label">
                  文件名称
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="输入新的名称"
                    maxLength={180}
                    required
                  />
                </label>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setDialog(null)}
                  >
                    取消
                  </button>
                  <button
                    className="button primary"
                    disabled={busy || !name.trim()}
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <Check size={16} />
                    )}{" "}
                    保存名称
                  </button>
                </div>
              </form>
            )}
            {dialog.kind === "detail" && (
              <>
                <div className="detail-heading">
                  <FileIcon file={dialog.file} large />
                  <div>
                    <h2 id="dialog-title">{dialog.file.name}</h2>
                    <p>
                      {bytes(dialog.file.size)} · {dialog.file.ownerName} · v
                      {dialog.file.version || 1}
                    </p>
                  </div>
                </div>
                <div className="detail-info">
                  <span>
                    最后更新
                    <strong>
                      {new Date(dialog.file.updatedAt).toLocaleString("zh-CN")}
                    </strong>
                  </span>
                  <span>
                    文件类型
                    <strong>
                      {dialog.file.kind === "folder"
                        ? "文件夹"
                        : onlineArtifact(dialog.file)
                        ? artifactLabel(dialog.file)
                        : dialog.file.mime || "文件"}
                    </strong>
                  </span>
                </div>
                {dialog.file.kind === "file" &&
                  !dialog.file.trashed &&
                  !onlineSheet(dialog.file) &&
                  !onlineDocument(dialog.file) &&
                  !onlineArtifact(dialog.file) && (
                    <a
                      className="button secondary download-button"
                      href={"/api/files/" + dialog.file.id}
                      download
                    >
                      <ArrowDownToLine size={16} />
                      下载文件
                    </a>
                  )}
                <div className="comments-heading">
                  <h3>
                    <MessageSquare size={17} />
                    围绕文件，展开协作
                  </h3>
                  <span>{comments.length} 条评论</span>
                </div>
                <div className="comments-list">
                  {comments.length ? (
                    comments.map((c) => (
                      <div className="comment" key={c.id}>
                        <Avatar name={c.authorName || "成员"} tiny />
                        <div>
                          <strong>
                            {c.authorName || "团队成员"}
                            <time>{ago(c.createdAt)}</time>
                          </strong>
                          <p>{c.body}</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="comment-empty">
                      <MessageSquare size={24} strokeWidth={1.3} />
                      <p>还没有评论。</p>
                    </div>
                  )}
                </div>
                {canEdit && !dialog.file.trashed && (
                  <form className="comment-form" onSubmit={sendComment}>
                    <textarea
                      aria-label="评论内容"
                      placeholder="输入评论…"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      maxLength={4000}
                    />
                    <div>
                      <span>对工作空间成员可见</span>
                      <button
                        className="button primary"
                        disabled={busy || !comment.trim()}
                      >
                        <Send size={15} />
                        发送评论
                      </button>
                    </div>
                  </form>
                )}
              </>
            )}
            {dialog.kind === "trash-confirm" && (
              <>
                <span className="modal-symbol danger">
                  <Trash2 size={25} />
                </span>
                <h2 id="dialog-title">
                  {dialog.mode === "all"
                    ? "清空回收站？"
                    : "永久删除所选文件？"}
                </h2>
                <p>
                  {dialog.mode === "all"
                    ? "回收站中的 " +
                      dialog.count +
                      " 个项目将被永久删除，无法恢复。"
                    : "选中的 " +
                      dialog.count +
                      " 个文件将被永久删除，无法恢复。"}
                </p>
                <div className="danger-note">
                  <CircleHelp size={16} />
                  此操作不可撤销，请确认这些文件不再需要。
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setDialog(null)}
                    disabled={busy}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="button danger-solid"
                    onClick={() => void confirmPurge()}
                    disabled={busy}
                  >
                    {busy ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <Trash2 size={16} />
                    )}
                    永久删除
                  </button>
                </div>
              </>
            )}
            {dialog.kind === "move" && (
              <>
                <span className="modal-symbol">
                  <FolderOpen size={25} />
                </span>
                <h2 id="dialog-title">移动到文件夹</h2>
                <p>
                  选择一个目标文件夹，将 {dialog.ids.length} 个文件移动过去。
                </p>
                <div
                  className="move-folder-list"
                  role="listbox"
                  aria-label="目标文件夹"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={parent === null}
                    className={
                      "move-folder-option " + (parent === null ? "current" : "")
                    }
                    disabled={busy}
                    onClick={() => void moveSelected(null, dialog.ids)}
                  >
                    <span className="move-folder-icon">
                      <FolderOpen size={18} />
                    </span>
                    <span>
                      <strong>全部文件</strong>
                      <small>
                        根目录{parent === null ? " · 当前目录" : ""}
                      </small>
                    </span>
                    {busy ? (
                      <LoaderCircle className="spin" size={16} />
                    ) : (
                      <ChevronRight size={16} />
                    )}
                  </button>
                  {moveFolders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      role="option"
                      aria-selected={parent === f.id}
                      className={
                        "move-folder-option " +
                        (parent === f.id ? "current" : "")
                      }
                      disabled={busy}
                      onClick={() => void moveSelected(f.id, dialog.ids)}
                    >
                      <span className="move-folder-icon">
                        <Folder size={18} />
                      </span>
                      <span>
                        <strong>{f.name}</strong>
                        <small>
                          {folderPath(f, data?.files || [])}
                          {parent === f.id ? " · 当前目录" : ""}
                        </small>
                      </span>
                      {busy ? (
                        <LoaderCircle className="spin" size={16} />
                      ) : (
                        <ChevronRight size={16} />
                      )}
                    </button>
                  ))}
                  {!moveFolders.length && (
                    <div className="move-empty">
                      还没有可用的文件夹，请先在首页新建一个文件夹。
                    </div>
                  )}
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => setDialog(null)}
                    disabled={busy}
                  >
                    取消
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {createOpen && (
        <CreateCenter
          open
          parentName={currentFolder?.name}
          busy={busy}
          onClose={() => setCreateOpen(false)}
          onCreateDocument={(title, template) =>
            createFromCenter("document", title, template)
          }
          onCreateSheet={(title, template) =>
            createFromCenter("sheet", title, template)
          }
          onCreateArtifact={(type, title, template) =>
            createFromCenter(type, title, template)
          }
          onCreateFolder={(title) => createFromCenter("folder", title, "blank")}
          onUpload={() => uploadRef.current?.click()}
        />
      )}
      {dialog?.kind === "team" && data && (
        <TeamDialog
          spaceId={data.workspace.id}
          workspaceName={data.workspace.name}
          members={data.members}
          currentUserId={data.user.id}
          isOwner={!!owner}
          onClose={() => setDialog(null)}
          onRefresh={async () => {
            await load(true);
          }}
          onNotice={notify}
        />
      )}
    </div>
  );
}
