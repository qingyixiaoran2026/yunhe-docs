"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  BellOff,
  Bot,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  Contact,
  Download,
  FileText,
  FileUp,
  FolderOpen,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  Megaphone,
  MessageSquare,
  Minimize2,
  PanelRightOpen,
  Paperclip,
  PanelRightClose,
  Play,
  Search,
  SearchCheck,
  Send,
  Settings2,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { TOPBAR_SELECTOR } from "./topbar-selectors";
import "./messenger-dock.css";

type User = {
  id: string;
  name: string;
  email: string | null;
  username?: string;
  avatarStyle: string;
  avatarUrl: string | null;
};
type Friend = User & {
  since: string;
  lastMessage: string;
  lastMessageAt: string;
  unread: number;
  muted?: boolean;
};
type RequestUser = User & { requestedAt: string };
type SearchUser = Omit<User, "email"> & {
  email: string | null;
  relation: "none" | "friend" | "incoming" | "outgoing";
};
type FriendData = {
  friends: Friend[];
  assistant: Friend | null;
  notice: Friend | null;
  incoming: RequestUser[];
  outgoing: RequestUser[];
  search: SearchUser[];
  unread: number;
  pending: number;
};
type Message = {
  id: string;
  senderId: string;
  receiverId: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  actionLabel?: string | null;
  actionUrl?: string | null;
  attachments?: MessageAttachment[];
};
type MessageAttachment = {
  id: string;
  kind: "image" | "video" | "file";
  name: string;
  mime: string;
  size: number;
  url: string;
  inlineUrl: string | null;
};
type PendingLocal = { id: string; file: File; previewUrl: string | null };
type AvailableFile = {
  id: string;
  name: string;
  mime: string;
  size: number;
  updatedAt: string;
  workspaceName: string;
};
type ChatGroup = {
  id: string;
  name: string;
  ownerId: string;
  announcement?: string;
  createdAt?: string;
  updatedAt?: string;
  lastMessage: string;
  lastMessageAt: string;
  unread: number;
  members: User[];
};
type GroupMessage = {
  id: string;
  groupId: string;
  senderId: string;
  body: string;
  createdAt: string;
};
type PanelMode = "closed" | "expanded" | "compact" | "full";
type PanelView = "list" | "add" | "chat" | "group-create" | "group-chat";

const EMPTY: FriendData = {
  friends: [],
  assistant: null,
  notice: null,
  incoming: [],
  outgoing: [],
  search: [],
  unread: 0,
  pending: 0,
};
const ASSISTANT_ID = "system_yunhe_assistant";
const NOTICE_ID = "system_yunhe_notice";

function Avatar({
  user,
  size = "normal",
}: {
  user: Pick<User, "name" | "avatarStyle" | "avatarUrl">;
  size?: "normal" | "small" | "large";
}) {
  return (
    <span
      className={
        "md-avatar " + size + " md-style-" + (user.avatarStyle || "blue")
      }
    >
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt={user.name + " 的头像"} />
      ) : (
        (user.name || "云").slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

function clock(iso: string) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function formatFileSize(size: number) {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  const index = Math.min(Math.floor(Math.log(size) / Math.log(1024)), 3);
  return (
    (size / 1024 ** index).toFixed(index ? 1 : 0) +
    " " +
    ["B", "KB", "MB", "GB"][index]
  );
}

function messageTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function dayLabel(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "今天";
  if (
    date.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()
  )
    return "昨天";
  return date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
}

export default function MessengerDock() {
  const pathname = usePathname();
  const hiddenPage = pathname === "/login" || pathname.startsWith("/share/");
  const [me, setMe] = useState<User | null>(null);
  const [data, setData] = useState<FriendData>(EMPTY);
  const [mode, setMode] = useState<PanelMode>(() =>
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("messenger") === "1"
      ? "expanded"
      : "closed"
  );
  const [view, setView] = useState<PanelView>("list");
  const [contactsModule, setContactsModule] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("messenger") === "1"
  );
  const [activeId, setActiveId] = useState("");
  const [leftTab, setLeftTab] = useState<"friends" | "requests" | "groups">(
    "friends"
  );
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [activeGroupId, setActiveGroupId] = useState("");
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [groupMessagesLoading, setGroupMessagesLoading] = useState(false);
  const [groupReply, setGroupReply] = useState("");
  const [groupSending, setGroupSending] = useState(false);
  const [groupSendFailed, setGroupSendFailed] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState("");
  const [groupSelected, setGroupSelected] = useState<string[]>([]);
  const [groupCreating, setGroupCreating] = useState(false);
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const [groupNameEdit, setGroupNameEdit] = useState("");
  const [groupAnnouncementEdit, setGroupAnnouncementEdit] = useState("");
  const [groupOwnerEdit, setGroupOwnerEdit] = useState("");
  const [groupSaving, setGroupSaving] = useState(false);
  const [boxQuery, setBoxQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageSearchOpen, setMessageSearchOpen] = useState(false);
  const [messageQuery, setMessageQuery] = useState("");
  const [sendFailed, setSendFailed] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingLocal, setPendingLocal] = useState<PendingLocal[]>([]);
  const [sourceAttachments, setSourceAttachments] = useState<AvailableFile[]>(
    []
  );
  const [availableFiles, setAvailableFiles] = useState<AvailableFile[]>([]);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [messageDragActive, setMessageDragActive] = useState(false);
  const localInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [acting, setActing] = useState("");
  const [feedback, setFeedback] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const activeIdRef = useRef(activeId);
  const activeGroupIdRef = useRef(activeGroupId);
  const viewRef = useRef(view);
  const messageEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(() => {
    activeGroupIdRef.current = activeGroupId;
  }, [activeGroupId]);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  const refreshFriends = useCallback(
    async (query = "") => {
      if (!me) return;
      try {
        const response = await fetch(
          "/api/friends" + (query ? "?q=" + encodeURIComponent(query) : ""),
          { cache: "no-store" }
        );
        if (response.status === 401) return;
        const body = (await response
          .json()
          .catch(() => ({}))) as Partial<FriendData> & { error?: string };
        if (!response.ok) throw new Error(body.error || "好友列表加载失败。");
        const active = activeIdRef.current;
        const activeChat = viewRef.current === "chat" ? active : "";
        const zeroUnread = <T extends Friend | null>(item: T): T =>
          item && item.id === activeChat ? { ...item, unread: 0 } : item;
        const friends = (body.friends || []).map((friend) =>
          friend.id === activeChat ? { ...friend, unread: 0 } : friend
        );
        const assistant = zeroUnread(body.assistant || null);
        const notice = zeroUnread(body.notice || null);
        const activeUnread =
          [...(body.friends || []), body.assistant, body.notice].find(
            (item) => item?.id === activeChat
          )?.unread || 0;
        setData({
          friends,
          assistant,
          notice,
          incoming: body.incoming || [],
          outgoing: body.outgoing || [],
          search: body.search || [],
          unread: Math.max(0, (body.unread || 0) - activeUnread),
          pending: body.pending || 0,
        });
        if (query) setSearchResults(body.search || []);
      } catch (cause) {
        setFeedback({
          text: cause instanceof Error ? cause.message : "好友列表加载失败。",
          error: true,
        });
      }
    },
    [me]
  );

  const refreshGroups = useCallback(async () => {
    if (!me) return;
    try {
      const response = await fetch("/api/groups", { cache: "no-store" });
      if (!response.ok) return;
      const payload = (await response.json().catch(() => ({}))) as {
        groups?: ChatGroup[];
      };
      const activeGroup = activeGroupIdRef.current;
      setGroups(
        (payload.groups || []).map((group) =>
          group.id === activeGroup ? { ...group, unread: 0 } : group
        )
      );
    } catch {
      // 群聊列表轮询失败不打断当前对话，下一轮自动重试。
    }
  }, [me]);

  useEffect(() => {
    if (hiddenPage) return;
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(
        async (response) => (await response.json()) as { user?: User | null }
      )
      .then((body) => {
        if (active && body.user) setMe(body.user);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [hiddenPage]);

  useEffect(() => {
    if (!me) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("messenger") === "1") {
      params.delete("messenger");
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname +
          (query ? "?" + query : "") +
          window.location.hash
      );
    }
    const open = (event: Event) => {
      const detail =
        (
          event as CustomEvent<{
            open?: boolean;
            view?: PanelView;
            contactsPage?: boolean;
            source?: "nav" | "edge";
          }>
        ).detail || {};
      if (detail.open === false) {
        setMode("closed");
        setContactsModule(false);
        setView("list");
        setActiveId("");
        return;
      }
      if (detail.source === "edge") {
        setMode((current) => (current === "closed" ? "compact" : current));
        setContactsModule(false);
        setView("list");
      } else {
        setMode((current) =>
          current === "closed"
            ? "expanded"
            : current === "compact"
            ? "expanded"
            : current
        );
        setContactsModule(true);
        setView(detail.view || "list");
      }
      void refreshFriends(searchQuery.trim());
    };
    const leaveContacts = () => {
      setMode((current) => {
        if (current === "expanded" || current === "full") {
          setContactsModule(false);
          setView("list");
          setActiveId("");
          setMessages([]);
          return "closed";
        }
        if (current === "compact") {
          setContactsModule(false);
        }
        return current;
      });
    };
    window.addEventListener("yunhe:messenger", open);
    window.addEventListener("yunhe:leave-contacts", leaveContacts);
    return () => {
      window.removeEventListener("yunhe:messenger", open);
      window.removeEventListener("yunhe:leave-contacts", leaveContacts);
    };
  }, [me, refreshFriends, searchQuery]);

  useEffect(() => {
    if (!me || mode === "closed") return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshFriends(searchQuery.trim());
    }, 4000);
    return () => window.clearInterval(timer);
  }, [me, mode, refreshFriends, searchQuery]);

  useEffect(() => {
    if (!me) return;
    const timer = window.setTimeout(() => void refreshFriends(""), 0);
    return () => window.clearTimeout(timer);
  }, [me, refreshFriends]);

  useEffect(() => {
    if (!me) return;
    const timer = window.setTimeout(() => void refreshGroups(), 0);
    return () => window.clearTimeout(timer);
  }, [me, refreshGroups]);

  useEffect(() => {
    if (!me || mode === "closed") return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshGroups();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [me, mode, refreshGroups]);

  useEffect(() => {
    if (mode === "closed") return;
    const timer = window.setTimeout(
      () => void refreshFriends(searchQuery.trim()),
      0
    );
    return () => window.clearTimeout(timer);
  }, [mode, refreshFriends, searchQuery]);

  useEffect(() => {
    if (searchQuery.trim().length < 2) return;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const response = await fetch(
          "/api/friends?q=" + encodeURIComponent(searchQuery.trim()),
          { cache: "no-store" }
        );
        const body = (await response.json().catch(() => ({}))) as {
          search?: SearchUser[];
          error?: string;
        };
        if (!response.ok) throw new Error(body.error || "搜索失败。");
        setSearchResults(body.search || []);
      } catch (cause) {
        setFeedback({
          text: cause instanceof Error ? cause.message : "搜索失败。",
          error: true,
        });
      } finally {
        setSearching(false);
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const root = document.documentElement;
    document.body.classList.toggle("messenger-active", mode !== "closed");
    document.body.classList.toggle("messenger-expanded", mode === "expanded");
    document.body.classList.toggle("messenger-compact", mode === "compact");
    document.body.classList.toggle(
      "messenger-contacts-module",
      mode !== "closed" && contactsModule
    );
    document.body.classList.toggle("messenger-sidepanel", mode === "compact");
    document.body.classList.toggle("messenger-full", mode === "full");
    document.body.classList.toggle("messenger-home", pathname === "/");
    root.classList.toggle("messenger-active", mode !== "closed");
    window.dispatchEvent(
      new CustomEvent("yunhe:messenger-state", {
        detail: {
          mode,
          open: mode !== "closed",
          expanded: mode === "expanded" || mode === "full",
          contactsActive:
            mode === "expanded" ||
            mode === "full" ||
            (mode === "compact" && contactsModule),
        },
      })
    );
    return () => {
      document.body.classList.remove(
        "messenger-active",
        "messenger-expanded",
        "messenger-compact",
        "messenger-contacts-module",
        "messenger-sidepanel",
        "messenger-full",
        "messenger-home"
      );
      root.classList.remove("messenger-active");
    };
  }, [mode, contactsModule, pathname]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const loadConversation = useCallback(
    async (userId: string, silent = false) => {
      if (!userId) return;
      if (!silent) setMessagesLoading(true);
      try {
        const response = await fetch("/api/messages/" + userId, {
          cache: "no-store",
        });
        const body = (await response.json().catch(() => ({}))) as {
          messages?: Message[];
          error?: string;
        };
        if (!response.ok) throw new Error(body.error || "消息加载失败。");
        if (activeIdRef.current === userId && viewRef.current === "chat")
          setMessages(body.messages || []);
        setData((current) => {
          const contact =
            current.friends.find((friend) => friend.id === userId) ||
            (current.assistant?.id === userId ? current.assistant : null) ||
            (current.notice?.id === userId ? current.notice : null);
          const cleared = contact?.unread || 0;
          if (!cleared) return current;
          return {
            ...current,
            unread: Math.max(0, current.unread - cleared),
            friends: current.friends.map((friend) =>
              friend.id === userId ? { ...friend, unread: 0 } : friend
            ),
            assistant:
              current.assistant?.id === userId
                ? { ...current.assistant, unread: 0 }
                : current.assistant,
            notice:
              current.notice?.id === userId
                ? { ...current.notice, unread: 0 }
                : current.notice,
          };
        });
      } catch (cause) {
        if (!silent)
          setFeedback({
            text: cause instanceof Error ? cause.message : "消息加载失败。",
            error: true,
          });
      } finally {
        if (!silent) setMessagesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (mode === "closed" || view !== "chat" || !activeId) return;
    const initial = window.setTimeout(() => void loadConversation(activeId), 0);
    const timer = window.setInterval(() => {
      if (
        !document.hidden &&
        activeIdRef.current === activeId &&
        viewRef.current === "chat"
      )
        void loadConversation(activeId, true);
    }, 3000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [mode, view, activeId, loadConversation]);

  useEffect(() => {
    if (messages.length)
      messageEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, activeId]);

  useEffect(() => {
    const root = document.documentElement;
    if (mode === "closed" || !(mode === "compact" || contactsModule)) {
      root.style.removeProperty("--messenger-top-offset");
      return;
    }
    let frame = 0;
    let observer: ResizeObserver | null = null;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const header = Array.from(
          document.querySelectorAll<HTMLElement>(TOPBAR_SELECTOR)
        ).find((element) => {
          if (element.closest(".messenger-panel")) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (!header) {
          root.style.setProperty("--messenger-top-offset", "0px");
          return;
        }
        root.style.setProperty(
          "--messenger-top-offset",
          Math.round(header.getBoundingClientRect().bottom) + "px"
        );
        observer?.disconnect();
        observer = new ResizeObserver(update);
        observer.observe(header);
      });
    };
    update();
    const timers = [
      window.setTimeout(update, 120),
      window.setTimeout(update, 500),
    ];
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(window.clearTimeout);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty("--messenger-top-offset");
    };
  }, [mode, contactsModule, pathname]);

  const refreshGroupConversation = useCallback(
    async (groupId: string, silent = false) => {
      if (!groupId) return;
      if (!silent) setGroupMessagesLoading(true);
      try {
        const response = await fetch("/api/groups/" + groupId, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => ({}))) as {
          group?: {
            id: string;
            name: string;
            ownerId: string;
            announcement?: string;
            members: User[];
          };
          messages?: GroupMessage[];
          error?: string;
        };
        if (!response.ok) throw new Error(payload.error || "群聊加载失败。");
        if (activeGroupIdRef.current !== groupId) return;
        setGroupMessages(payload.messages || []);
        if (payload.group) {
          setGroups((current) =>
            current.map((group) =>
              group.id === groupId
                ? {
                    ...group,
                    name: payload.group!.name,
                    ownerId: payload.group!.ownerId,
                    announcement: payload.group!.announcement || "",
                    members: payload.group!.members,
                    unread: 0,
                  }
                : group
            )
          );
        }
      } catch (cause) {
        if (!silent)
          setFeedback({
            text: cause instanceof Error ? cause.message : "群聊加载失败。",
            error: true,
          });
      } finally {
        if (!silent) setGroupMessagesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (mode === "closed" || view !== "group-chat" || !activeGroupId) return;
    const initial = window.setTimeout(
      () => void refreshGroupConversation(activeGroupId),
      0
    );
    const timer = window.setInterval(() => {
      if (!document.hidden && activeGroupIdRef.current === activeGroupId)
        void refreshGroupConversation(activeGroupId, true);
    }, 3000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [mode, view, activeGroupId, refreshGroupConversation]);

  const activeFriend =
    data.friends.find((friend) => friend.id === activeId) ||
    (data.assistant?.id === activeId ? data.assistant : null) ||
    (data.notice?.id === activeId ? data.notice : null);
  const activeGroup =
    groups.find((group) => group.id === activeGroupId) || null;
  const groupUnread = groups.reduce((sum, group) => sum + group.unread, 0);
  const totalUnread = data.unread + groupUnread;
  const filteredFriends = useMemo(() => {
    const query = boxQuery.trim().toLowerCase();
    return data.friends.filter(
      (friend) =>
        !query ||
        friend.name.toLowerCase().includes(query) ||
        (friend.username || "").toLowerCase().includes(query) ||
        (friend.email || "").toLowerCase().includes(query)
    );
  }, [data.friends, boxQuery]);
  const visibleMessages = useMemo(() => {
    const query = messageQuery.trim().toLowerCase();
    if (!query) return messages;
    return messages.filter(
      (message) =>
        message.body.toLowerCase().includes(query) ||
        message.attachments?.some((attachment) =>
          attachment.name.toLowerCase().includes(query)
        )
    );
  }, [messages, messageQuery]);
  const latestUnread =
    [
      ...data.friends.filter((friend) => friend.unread > 0 && !friend.muted),
      ...(data.assistant && data.assistant.unread > 0 && !data.assistant.muted
        ? [data.assistant]
        : []),
      ...(data.notice && data.notice.unread > 0 && !data.notice.muted
        ? [data.notice]
        : []),
    ].sort(
      (left, right) =>
        new Date(right.lastMessageAt || 0).getTime() -
        new Date(left.lastMessageAt || 0).getTime()
    )[0] || null;
  const latestGroup =
    groups
      .filter((group) => group.unread > 0)
      .sort(
        (left, right) =>
          new Date(right.lastMessageAt || right.updatedAt || 0).getTime() -
          new Date(left.lastMessageAt || left.updatedAt || 0).getTime()
      )[0] || null;
  const groupIsLatest =
    Boolean(latestGroup) &&
    (!latestUnread ||
      new Date(
        latestGroup!.lastMessageAt || latestGroup!.updatedAt || 0
      ).getTime() >= new Date(latestUnread.lastMessageAt || 0).getTime());

  function openCompactPanel() {
    setMode((current) => (current === "closed" ? "compact" : current));
    setContactsModule(false);
    setView("list");
    void refreshFriends(searchQuery.trim());
  }
  function expandFromCompact() {
    setMode("expanded");
    setContactsModule(true);
    setView("list");
    setActiveId("");
    setMessages([]);
    setMessageQuery("");
    setMessageSearchOpen(false);
    setSendFailed(false);
  }
  function resetAttachments() {
    pendingLocal.forEach((item) => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    });
    setPendingLocal([]);
    setSourceAttachments([]);
    setFilePickerOpen(false);
    setMessageDragActive(false);
  }
  function closePanel() {
    setMode("closed");
    setContactsModule(false);
    setView("list");
    setActiveId("");
    setMessages([]);
    setReply("");
    setMessageQuery("");
    setMessageSearchOpen(false);
    setSendFailed(false);
    setSearchQuery("");
    setSearchResults([]);
    resetAttachments();
  }
  function openChat(friend: Friend) {
    resetAttachments();
    setMessages([]);
    setReply("");
    setMessageQuery("");
    setMessageSearchOpen(false);
    setSendFailed(false);
    setActiveId(friend.id);
    setView("chat");
    setFeedback(null);
  }
  function addLocalFiles(files: File[]) {
    if (!files.length) return;
    const currentCount = pendingLocal.length + sourceAttachments.length;
    const room = Math.max(0, 5 - currentCount);
    const accepted: PendingLocal[] = [];
    let rejected = "";
    for (const file of files) {
      if (accepted.length >= room) {
        rejected = "单条消息最多发送 5 个附件。";
        break;
      }
      if (file.size > 25 * 1024 * 1024) {
        rejected = "单个附件不能超过 25 MB：" + file.name;
        continue;
      }
      const previewUrl =
        file.type.startsWith("image/") || file.type.startsWith("video/")
          ? URL.createObjectURL(file)
          : null;
      accepted.push({ id: crypto.randomUUID(), file, previewUrl });
    }
    if (accepted.length)
      setPendingLocal((current) => [...current, ...accepted]);
    if (rejected) setFeedback({ text: rejected, error: true });
  }
  function removePendingLocal(id: string) {
    setPendingLocal((current) => {
      const target = current.find((item) => item.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((item) => item.id !== id);
    });
  }
  function toggleSourceAttachment(file: AvailableFile) {
    setSourceAttachments((current) => {
      if (current.some((item) => item.id === file.id)) {
        return current.filter((item) => item.id !== file.id);
      }
      if (current.length + pendingLocal.length >= 5) {
        setFeedback({ text: "单条消息最多发送 5 个附件。", error: true });
        return current;
      }
      return [...current, file];
    });
  }
  async function openFilePicker() {
    setFilePickerOpen(true);
    setFilesLoading(true);
    try {
      const response = await fetch("/api/messages/attachments/available", {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        files?: AvailableFile[];
        error?: string;
      };
      if (!response.ok) throw new Error(payload.error || "文件列表加载失败。");
      setAvailableFiles(payload.files || []);
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "文件列表加载失败。",
        error: true,
      });
      setFilePickerOpen(false);
    } finally {
      setFilesLoading(false);
    }
  }
  function backToList() {
    setActiveId("");
    setMessages([]);
    setMessageQuery("");
    setMessageSearchOpen(false);
    setSendFailed(false);
    setView("list");
    void refreshFriends(searchQuery.trim());
  }
  function openAddFriend() {
    setLeftTab("friends");
    setSearchQuery("");
    setSearchResults([]);
    setView("add");
    setFeedback(null);
  }

  async function sendMessage() {
    if (
      !activeId ||
      (!reply.trim() && !pendingLocal.length && !sourceAttachments.length) ||
      sending
    )
      return;
    const text = reply.trim();
    setSending(true);
    setSendFailed(false);
    try {
      const form = new FormData();
      form.append("body", text);
      pendingLocal.forEach((item) =>
        form.append("files", item.file, item.file.name)
      );
      sourceAttachments.forEach((item) =>
        form.append("sourceFileIds", item.id)
      );
      const response = await fetch("/api/messages/" + activeId, {
        method: "POST",
        body: form,
      });
      const body = (await response.json().catch(() => ({}))) as {
        message?: Message;
        reply?: Message | null;
        error?: string;
      };
      if (!response.ok || !body.message)
        throw new Error(body.error || "消息发送失败。");
      setMessages((current) => [
        ...current,
        body.message!,
        ...(body.reply ? [body.reply] : []),
      ]);
      setReply("");
      resetAttachments();
      void refreshFriends();
    } catch (cause) {
      setSendFailed(true);
      setFeedback({
        text: cause instanceof Error ? cause.message : "消息发送失败。",
        error: true,
      });
    } finally {
      setSending(false);
    }
  }

  async function toggleMute() {
    if (!activeFriend || acting) return;
    const nextMuted = !activeFriend.muted;
    setActing("mute:" + activeFriend.id);
    setData((current) => ({
      ...current,
      friends: current.friends.map((friend) =>
        friend.id === activeFriend.id ? { ...friend, muted: nextMuted } : friend
      ),
      assistant:
        current.assistant?.id === activeFriend.id
          ? { ...current.assistant, muted: nextMuted }
          : current.assistant,
      notice:
        current.notice?.id === activeFriend.id
          ? { ...current.notice, muted: nextMuted }
          : current.notice,
    }));
    try {
      const response = await fetch(
        "/api/messages/" + activeFriend.id + "/settings",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ muted: nextMuted }),
        }
      );
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "免打扰设置失败。");
      setFeedback({
        text: nextMuted
          ? "已开启免打扰，不再显示该联系人的未读角标。"
          : "已关闭免打扰，未读消息会重新显示。",
      });
      void refreshFriends();
    } catch (cause) {
      setData((current) => ({
        ...current,
        friends: current.friends.map((friend) =>
          friend.id === activeFriend.id
            ? { ...friend, muted: !nextMuted }
            : friend
        ),
        assistant:
          current.assistant?.id === activeFriend.id
            ? { ...current.assistant, muted: !nextMuted }
            : current.assistant,
        notice:
          current.notice?.id === activeFriend.id
            ? { ...current.notice, muted: !nextMuted }
            : current.notice,
      }));
      setFeedback({
        text: cause instanceof Error ? cause.message : "免打扰设置失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  async function clearConversation() {
    if (!activeFriend || acting) return;
    if (
      !window.confirm(
        "确定清空与 " +
          activeFriend.name +
          " 的聊天记录吗？只会删除你这一侧的显示，对方仍可保留自己的记录。"
      )
    )
      return;
    setActing("clear:" + activeFriend.id);
    try {
      const response = await fetch("/api/messages/" + activeFriend.id, {
        method: "DELETE",
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "清空聊天记录失败。");
      setMessages([]);
      setMessageQuery("");
      setMessageSearchOpen(false);
      setData((current) => ({
        ...current,
        friends: current.friends.map((friend) =>
          friend.id === activeFriend.id
            ? { ...friend, lastMessage: "", lastMessageAt: "", unread: 0 }
            : friend
        ),
        assistant:
          current.assistant?.id === activeFriend.id
            ? {
                ...current.assistant,
                lastMessage: "",
                lastMessageAt: "",
                unread: 0,
              }
            : current.assistant,
        notice:
          current.notice?.id === activeFriend.id
            ? {
                ...current.notice,
                lastMessage: "",
                lastMessageAt: "",
                unread: 0,
              }
            : current.notice,
        unread: Math.max(0, current.unread - (activeFriend.unread || 0)),
      }));
      setFeedback({ text: "已清空你这一侧的聊天记录。" });
      void refreshFriends();
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "清空聊天记录失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  function openGroupCreate() {
    setGroupNameDraft("");
    setGroupSelected([]);
    setLeftTab("groups");
    setView("group-create");
    setFeedback(null);
  }

  function openGroupChat(group: ChatGroup) {
    resetAttachments();
    setActiveGroupId(group.id);
    setGroupMessages([]);
    setGroupReply("");
    setGroupSendFailed(false);
    setGroupSettingsOpen(false);
    setLeftTab("groups");
    setView("group-chat");
    setFeedback(null);
    setGroups((current) =>
      current.map((item) =>
        item.id === group.id ? { ...item, unread: 0 } : item
      )
    );
  }

  function backToGroupList() {
    setActiveGroupId("");
    setGroupMessages([]);
    setGroupReply("");
    setGroupSendFailed(false);
    setGroupSettingsOpen(false);
    setView("list");
    setLeftTab("groups");
    void refreshGroups();
  }

  async function createGroup() {
    if (groupCreating) return;
    const name = groupNameDraft.trim();
    if (!name) {
      setFeedback({ text: "请输入群聊名称。", error: true });
      return;
    }
    if (!groupSelected.length) {
      setFeedback({ text: "请至少选择一位好友加入群聊。", error: true });
      return;
    }
    setGroupCreating(true);
    try {
      const response = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, memberIds: groupSelected }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        group?: { id: string; name: string; ownerId: string };
        error?: string;
      };
      if (!response.ok || !payload.group)
        throw new Error(payload.error || "创建群聊失败。");
      await refreshGroups();
      setFeedback({ text: "群聊「" + name + "」已创建。" });
      setView("list");
      setGroupNameDraft("");
      setGroupSelected([]);
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "创建群聊失败。",
        error: true,
      });
    } finally {
      setGroupCreating(false);
    }
  }

  async function sendGroupMessage() {
    if (!activeGroupId || !groupReply.trim() || groupSending) return;
    const text = groupReply.trim();
    setGroupSending(true);
    setGroupSendFailed(false);
    try {
      const response = await fetch("/api/groups/" + activeGroupId, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        message?: GroupMessage;
        error?: string;
      };
      if (!response.ok || !payload.message)
        throw new Error(payload.error || "群消息发送失败。");
      if (activeGroupIdRef.current === activeGroupId) {
        setGroupMessages((current) => [...current, payload.message!]);
        setGroupReply("");
      }
      void refreshGroups();
    } catch (cause) {
      setGroupSendFailed(true);
      setFeedback({
        text: cause instanceof Error ? cause.message : "群消息发送失败。",
        error: true,
      });
    } finally {
      setGroupSending(false);
    }
  }

  async function leaveGroup() {
    if (!activeGroup || acting) return;
    const owner = activeGroup.ownerId === me?.id;
    const prompt = owner
      ? "确定解散群聊「" +
        activeGroup.name +
        "」吗？解散后全部成员都会退出，并收到系统消息。"
      : "确定退出群聊「" + activeGroup.name + "」吗？";
    if (!window.confirm(prompt)) return;
    setActing("group:" + activeGroup.id);
    try {
      const response = await fetch("/api/groups/" + activeGroup.id, {
        method: "DELETE",
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        disbanded?: boolean;
      };
      if (!response.ok) throw new Error(payload.error || "退出群聊失败。");
      setGroups((current) =>
        current.filter((group) => group.id !== activeGroup.id)
      );
      setFeedback({
        text: owner ? "群聊已解散，成员将收到系统通知。" : "已退出群聊。",
      });
      backToGroupList();
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "退出群聊失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  function openGroupSettings() {
    if (!activeGroup) return;
    setGroupNameEdit(activeGroup.name);
    setGroupAnnouncementEdit(activeGroup.announcement || "");
    setGroupOwnerEdit(activeGroup.ownerId);
    setGroupSettingsOpen(true);
  }

  async function saveGroupSettings() {
    if (!activeGroup || groupSaving) return;
    const name = groupNameEdit.trim();
    if (!name) {
      setFeedback({ text: "群聊名称不能为空。", error: true });
      return;
    }
    const patch: {
      name?: string;
      announcement?: string;
      ownerId?: string;
    } = {};
    if (name !== activeGroup.name) patch.name = name;
    if (groupAnnouncementEdit.trim() !== (activeGroup.announcement || ""))
      patch.announcement = groupAnnouncementEdit.trim();
    if (groupOwnerEdit && groupOwnerEdit !== activeGroup.ownerId)
      patch.ownerId = groupOwnerEdit;
    if (!Object.keys(patch).length) {
      setFeedback({ text: "群设置没有变化。" });
      setGroupSettingsOpen(false);
      return;
    }
    setGroupSaving(true);
    try {
      const response = await fetch("/api/groups/" + activeGroup.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        group?: {
          id: string;
          name: string;
          announcement: string;
          ownerId: string;
        };
        error?: string;
      };
      if (!response.ok || !payload.group)
        throw new Error(payload.error || "保存群设置失败。");
      setGroups((current) =>
        current.map((group) =>
          group.id === payload.group!.id
            ? {
                ...group,
                name: payload.group!.name,
                announcement: payload.group!.announcement,
                ownerId: payload.group!.ownerId,
              }
            : group
        )
      );
      setGroupSettingsOpen(false);
      setFeedback({ text: "群设置已保存，相关成员会收到系统通知。" });
      void refreshGroupConversation(activeGroup.id, true);
      void refreshGroups();
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "保存群设置失败。",
        error: true,
      });
    } finally {
      setGroupSaving(false);
    }
  }

  async function addFriend(user: SearchUser) {
    if (acting) return;
    setActing(user.id);
    try {
      const response = await fetch("/api/friends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        autoAccepted?: boolean;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "好友申请发送失败。");
      setFeedback({
        text: body.autoAccepted
          ? "对方也向你发过申请，你们已经成为好友。"
          : "好友申请已发送，等待对方确认。",
      });
      await refreshFriends(searchQuery.trim());
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "好友申请发送失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  async function answerRequest(userId: string, action: "accept" | "reject") {
    if (acting) return;
    setActing(userId);
    try {
      const response = await fetch("/api/friends", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, action }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "处理好友申请失败。");
      setFeedback({
        text:
          action === "accept"
            ? "已添加为好友，现在可以开始聊天。"
            : "已忽略这条好友申请。",
      });
      await refreshFriends(searchQuery.trim());
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "处理好友申请失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  async function removeFriend(friend: Friend) {
    if (
      acting ||
      !window.confirm(
        "确定删除好友 " + friend.name + " 吗？删除后你们将无法继续私信。"
      )
    )
      return;
    setActing(friend.id);
    try {
      const response = await fetch("/api/friends", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: friend.id }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "删除好友失败。");
      setFeedback({ text: "已删除好友 " + friend.name + "。" });
      backToList();
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "删除好友失败。",
        error: true,
      });
    } finally {
      setActing("");
    }
  }

  if (hiddenPage || !me) return null;
  let lastDay = "";
  let groupLastDay = "";
  const chattingWithAssistant = activeFriend?.id === ASSISTANT_ID;
  const chattingWithNotice = activeFriend?.id === NOTICE_ID;
  const launcherName = groupIsLatest
    ? "群聊 " + latestGroup!.name
    : latestUnread?.name || "联系人";

  return (
    <>
      {mode === "closed" && totalUnread > 0 && (
        <button
          type="button"
          className="messenger-launcher unread-handle"
          aria-label={launcherName + " 有未读消息，共 " + totalUnread + " 条"}
          title={launcherName + " 有未读消息"}
          onClick={openCompactPanel}
        >
          {groupIsLatest ? (
            <span className="md-group-avatar">
              <Users size={18} />
            </span>
          ) : latestUnread?.id === ASSISTANT_ID ? (
            <span className="md-assistant-avatar">
              <Bot size={19} />
            </span>
          ) : latestUnread?.id === NOTICE_ID ? (
            <span className="md-notice-avatar">
              <Bell size={18} />
            </span>
          ) : latestUnread ? (
            <Avatar user={latestUnread} />
          ) : (
            <span className="md-group-avatar">
              <Users size={18} />
            </span>
          )}
          <span className="messenger-launcher-label">消息</span>
          <b>{totalUnread > 99 ? "99+" : totalUnread}</b>
        </button>
      )}
      {mode !== "closed" && (
        <aside
          className={"messenger-panel mode-" + mode}
          aria-label={mode === "compact" ? "消息窗口" : "联系人窗口"}
        >
          <header className="messenger-window-bar">
            <div className="messenger-window-title">
              <span>
                {mode === "compact" ? (
                  <MessageSquare size={16} />
                ) : (
                  <Contact size={16} />
                )}
              </span>
              <div>
                <strong>{mode === "compact" ? "消息" : "联系人"}</strong>
                <small>
                  {totalUnread > 0
                    ? totalUnread + " 条未读"
                    : mode === "compact"
                    ? "消息与通知"
                    : "好友与联系人"}
                </small>
              </div>
            </div>
            <div className="messenger-window-actions">
              <button
                type="button"
                aria-label={mode === "compact" ? "展开消息" : "收回到右侧"}
                title={mode === "compact" ? "展开消息" : "收回到右侧"}
                onClick={() => {
                  if (mode === "compact") expandFromCompact();
                  else {
                    setMode("compact");
                  }
                }}
              >
                {mode === "compact" ? (
                  <PanelRightOpen size={17} />
                ) : (
                  <PanelRightClose size={17} />
                )}
              </button>
              <button
                type="button"
                aria-label={mode === "full" ? "退出全屏" : "全屏"}
                title={mode === "full" ? "退出全屏" : "全屏"}
                onClick={() => {
                  setMode(mode === "full" ? "expanded" : "full");
                  setContactsModule(true);
                }}
              >
                {mode === "full" ? (
                  <Minimize2 size={17} />
                ) : (
                  <Maximize2 size={17} />
                )}
              </button>
              <button
                type="button"
                aria-label="关闭消息窗口"
                title="关闭并恢复页面宽度"
                onClick={closePanel}
              >
                <X size={18} />
              </button>
            </div>
          </header>
          <div className="messenger-content">
            {view === "list" && (
              <div className="messenger-list-view">
                <div className="messenger-list-head">
                  <div>
                    <h2>联系人</h2>
                    <p>
                      {totalUnread > 0
                        ? totalUnread + " 条消息未读"
                        : "消息与通知"}
                    </p>
                  </div>
                  <button type="button" onClick={openAddFriend}>
                    <UserPlus size={16} />
                    添加好友
                  </button>
                </div>
                <label className="messenger-search">
                  <Search size={15} />
                  <input
                    value={boxQuery}
                    onChange={(event) => setBoxQuery(event.target.value)}
                    placeholder="搜索好友、账号或邮箱"
                  />
                  {boxQuery && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => setBoxQuery("")}
                    >
                      <X size={13} />
                    </button>
                  )}
                </label>
                <div className="messenger-tabs">
                  <button
                    type="button"
                    className={leftTab === "friends" ? "active" : ""}
                    onClick={() => setLeftTab("friends")}
                  >
                    好友{" "}
                    <span>
                      {data.friends.length + (data.assistant ? 1 : 0)}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={leftTab === "requests" ? "active" : ""}
                    onClick={() => setLeftTab("requests")}
                  >
                    好友申请{data.pending > 0 && <em>{data.pending}</em>}
                  </button>
                  <button
                    type="button"
                    className={leftTab === "groups" ? "active" : ""}
                    onClick={() => setLeftTab("groups")}
                  >
                    群聊{" "}
                    <span>
                      {groups.length}
                      {groupUnread > 0 ? " · " + groupUnread : ""}
                    </span>
                  </button>
                </div>
                <div className="messenger-list-scroll">
                  {leftTab === "friends" ? (
                    <>
                      {data.notice &&
                        (!boxQuery ||
                          "云合通知 系统消息 空间 成员".includes(
                            boxQuery.trim().toLowerCase()
                          )) && (
                          <button
                            type="button"
                            className="messenger-friend-row notice-row"
                            onClick={() => openChat(data.notice!)}
                          >
                            <span className="md-notice-avatar">
                              <Bell size={18} />
                            </span>
                            <span className="messenger-friend-copy">
                              <span>
                                <strong>云合通知</strong>
                                <time>
                                  {clock(data.notice.lastMessageAt || "")}
                                </time>
                              </span>
                              <small>
                                系统消息 · 仅接收
                                {data.notice.muted ? " · 已免打扰" : ""}
                              </small>
                              <p>
                                {data.notice.lastMessage
                                  ? data.notice.lastMessage.replace(/\n/g, " ")
                                  : "空间与成员动态会显示在这里"}
                              </p>
                            </span>
                            {data.notice.unread > 0 && (
                              <b className="messenger-unread">
                                {data.notice.unread > 99
                                  ? "99+"
                                  : data.notice.unread}
                              </b>
                            )}
                          </button>
                        )}
                      {data.assistant &&
                        (!boxQuery ||
                          "云合小助手 ai 助手 使用指南".includes(
                            boxQuery.trim().toLowerCase()
                          )) && (
                          <button
                            type="button"
                            className="messenger-friend-row assistant-row"
                            onClick={() => openChat(data.assistant!)}
                          >
                            <span className="md-assistant-avatar">
                              <Bot size={20} />
                            </span>
                            <span className="messenger-friend-copy">
                              <span>
                                <strong>云合小助手</strong>
                                <time>
                                  {clock(data.assistant.lastMessageAt || "") ||
                                    "AI"}
                                </time>
                              </span>
                              <small>
                                @yunhe_assistant · 内置 AI 助手
                                {data.assistant.muted ? " · 已免打扰" : ""}
                              </small>
                              <p>
                                {data.assistant.lastMessage
                                  ? data.assistant.lastMessage.replace(
                                      /\n/g,
                                      " "
                                    )
                                  : "问我如何使用云合文档，或直接和我聊聊…"}
                              </p>
                            </span>
                            {data.assistant.unread > 0 && (
                              <b className="messenger-unread">
                                {data.assistant.unread > 99
                                  ? "99+"
                                  : data.assistant.unread}
                              </b>
                            )}
                          </button>
                        )}
                      {filteredFriends.length ? (
                        filteredFriends.map((friend) => (
                          <button
                            type="button"
                            key={friend.id}
                            className={
                              "messenger-friend-row " +
                              (activeId === friend.id ? "active" : "")
                            }
                            onClick={() => openChat(friend)}
                          >
                            <Avatar user={friend} />
                            <span className="messenger-friend-copy">
                              <span>
                                <strong>{friend.name}</strong>
                                <time>
                                  {clock(friend.lastMessageAt || friend.since)}
                                </time>
                              </span>
                              <small>
                                @{friend.username || "yunhe"}
                                {friend.muted ? " · 已免打扰" : ""}
                              </small>
                              <p>{friend.lastMessage || "暂无消息"}</p>
                            </span>
                            {friend.unread > 0 && (
                              <b className="messenger-unread">
                                {friend.unread > 99 ? "99+" : friend.unread}
                              </b>
                            )}
                          </button>
                        ))
                      ) : boxQuery || !data.assistant ? (
                        <div className="messenger-empty">
                          <MessageSquare size={28} />
                          <h3>
                            {boxQuery ? "没有匹配的联系人" : "还没有好友"}
                          </h3>
                          <p>
                            {boxQuery
                              ? "换一个昵称、账号或邮箱试试。"
                              : "点击右上角「添加好友」，输入对方的唯一账号即可申请。"}
                          </p>
                          {!boxQuery && (
                            <button type="button" onClick={openAddFriend}>
                              <UserPlus size={14} />
                              添加好友
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="messenger-no-friends">
                          <p>还没有好友，添加后就可以在这里聊天。</p>
                          <button type="button" onClick={openAddFriend}>
                            <UserPlus size={13} />
                            添加好友
                          </button>
                        </div>
                      )}
                    </>
                  ) : leftTab === "groups" ? (
                    <div className="messenger-group-list">
                      <button
                        type="button"
                        className="messenger-group-create"
                        onClick={openGroupCreate}
                      >
                        <Users size={16} />
                        新建群聊
                      </button>
                      {groups.length ? (
                        groups.map((group) => (
                          <button
                            type="button"
                            className={
                              "messenger-friend-row " +
                              (activeGroupId === group.id ? "active" : "")
                            }
                            key={group.id}
                            onClick={() => openGroupChat(group)}
                          >
                            <span className="md-group-avatar">
                              <Users size={18} />
                            </span>
                            <span className="messenger-friend-copy">
                              <span>
                                <strong>{group.name}</strong>
                                <time>
                                  {clock(
                                    group.lastMessageAt || group.updatedAt || ""
                                  )}
                                </time>
                              </span>
                              <small>{group.members.length} 位成员</small>
                              <p>
                                {group.lastMessage
                                  ? group.lastMessage.replace(/\n/g, " ")
                                  : "还没有群消息，打个招呼吧"}
                              </p>
                            </span>
                            {group.unread > 0 && (
                              <b className="messenger-unread">
                                {group.unread > 99 ? "99+" : group.unread}
                              </b>
                            )}
                          </button>
                        ))
                      ) : (
                        <div className="messenger-empty">
                          <Users size={28} />
                          <h3>还没有群聊</h3>
                          <p>
                            选择几位已经是好友的成员，创建一个小群一起讨论。
                          </p>
                          <button type="button" onClick={openGroupCreate}>
                            <Users size={14} />
                            新建群聊
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="messenger-request-list">
                      {data.incoming.length > 0 && (
                        <>
                          <h3>收到的申请</h3>
                          {data.incoming.map((user) => (
                            <div
                              className="messenger-request-row"
                              key={user.id}
                            >
                              <Avatar user={user} size="small" />
                              <span>
                                <strong>{user.name}</strong>
                                <small>@{user.username || "yunhe"}</small>
                              </span>
                              <div>
                                <button
                                  type="button"
                                  disabled={Boolean(acting)}
                                  onClick={() =>
                                    void answerRequest(user.id, "accept")
                                  }
                                >
                                  <Check size={13} />
                                  同意
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(acting)}
                                  onClick={() =>
                                    void answerRequest(user.id, "reject")
                                  }
                                >
                                  忽略
                                </button>
                              </div>
                            </div>
                          ))}
                        </>
                      )}
                      {data.outgoing.length > 0 && (
                        <>
                          <h3>已发送</h3>
                          {data.outgoing.map((user) => (
                            <div
                              className="messenger-request-row outgoing"
                              key={user.id}
                            >
                              <Avatar user={user} size="small" />
                              <span>
                                <strong>{user.name}</strong>
                                <small>@{user.username || "yunhe"}</small>
                              </span>
                              <em>等待确认</em>
                            </div>
                          ))}
                        </>
                      )}
                      {!data.incoming.length && !data.outgoing.length && (
                        <div className="messenger-empty">
                          <Users size={27} />
                          <h3>没有待处理的申请</h3>
                          <p>新的好友申请会出现在这里。</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {view === "add" && (
              <div className="messenger-add-view">
                <div className="messenger-subhead">
                  <button
                    type="button"
                    aria-label="返回消息列表"
                    onClick={backToList}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div>
                    <h2>添加好友</h2>
                    <p>
                      输入唯一账号直接申请，或输入完整邮箱查找该邮箱下的账号
                    </p>
                  </div>
                </div>
                <label className="messenger-add-search">
                  <Search size={16} />
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(event) => {
                      const value = event.target.value;
                      setSearchQuery(value);
                      if (value.trim().length < 2) {
                        setSearchResults([]);
                        setSearching(false);
                      }
                    }}
                    placeholder="@账号、完整邮箱或昵称"
                  />
                </label>
                <div className="messenger-search-hints">
                  <span>
                    <b>@</b>账号精确查找
                  </span>
                  <span>
                    <b>@</b>邮箱查找需对方开启
                  </span>
                  <span>
                    <b>@</b>昵称查找默认关闭
                  </span>
                </div>
                {searching ? (
                  <div className="messenger-empty">
                    <LoaderCircle size={21} className="spin" />
                    <p>正在查找账号…</p>
                  </div>
                ) : searchQuery.trim().length < 2 ? (
                  <div className="messenger-add-guide">
                    <div>
                      <span>
                        <MessageSquare size={20} />
                      </span>
                      <div>
                        <strong>查找方式</strong>
                        <p>
                          输入对方注册时设置的唯一账号，例如{" "}
                          <code>@yunhe_mofan</code>
                          。也可以输入完整邮箱，需对方开启邮箱查找；同一邮箱下的多个账号会全部列出。
                        </p>
                      </div>
                    </div>
                    <div>
                      <span>
                        <SearchCheck size={20} />
                      </span>
                      <div>
                        <strong>找不到对方？</strong>
                        <p>
                          可能是账号拼写不同，或对方在「账号设置 →
                          查找与隐私」关闭了对应查找方式。你们仍可以通过团队邀请链接一起协作。
                        </p>
                      </div>
                    </div>
                  </div>
                ) : searchResults.length ? (
                  <div className="messenger-search-results">
                    {searchResults.map((user) => (
                      <div className="messenger-search-user" key={user.id}>
                        <Avatar user={user} />
                        <span>
                          <strong>{user.name}</strong>
                          <small>
                            @{user.username || "yunhe"}
                            {user.email ? " · " + user.email : " · 未公开邮箱"}
                          </small>
                        </span>
                        {user.relation === "friend" ? (
                          <em>
                            <Check size={13} />
                            已是好友
                          </em>
                        ) : user.relation === "outgoing" ? (
                          <em>已申请</em>
                        ) : user.relation === "incoming" ? (
                          <button
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() =>
                              void answerRequest(user.id, "accept")
                            }
                          >
                            同意
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() => void addFriend(user)}
                          >
                            <UserPlus size={13} />
                            加好友
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="messenger-empty">
                    <CircleAlert size={25} />
                    <h3>没有找到可添加的账号</h3>
                    <p>
                      请确认输入的是完整唯一账号，或对方的隐私设置允许通过当前方式被找到。
                    </p>
                  </div>
                )}
                {data.incoming.length > 0 && (
                  <div className="messenger-add-incoming">
                    <h3>
                      待处理的好友申请 <span>{data.incoming.length}</span>
                    </h3>
                    {data.incoming.map((user) => (
                      <div className="messenger-request-row" key={user.id}>
                        <Avatar user={user} size="small" />
                        <span>
                          <strong>{user.name}</strong>
                          <small>@{user.username || "yunhe"}</small>
                        </span>
                        <div>
                          <button
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() =>
                              void answerRequest(user.id, "accept")
                            }
                          >
                            <Check size={13} />
                            同意
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(acting)}
                            onClick={() =>
                              void answerRequest(user.id, "reject")
                            }
                          >
                            忽略
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {view === "group-create" && (
              <div className="messenger-add-view messenger-group-create-view">
                <div className="messenger-subhead">
                  <button
                    type="button"
                    aria-label="返回群聊列表"
                    onClick={() => {
                      setView("list");
                      setLeftTab("groups");
                    }}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div>
                    <h2>新建群聊</h2>
                    <p>起一个容易辨认的名称，再选择要邀请的好友。</p>
                  </div>
                </div>
                <label className="messenger-group-name">
                  <span>群聊名称</span>
                  <input
                    autoFocus
                    value={groupNameDraft}
                    onChange={(event) =>
                      setGroupNameDraft(event.target.value.slice(0, 40))
                    }
                    placeholder="例如：项目讨论组"
                    maxLength={40}
                    disabled={groupCreating}
                  />
                  <small>{groupNameDraft.trim().length}/40</small>
                </label>
                <div className="messenger-group-pick-head">
                  <strong>选择成员</strong>
                  <span>已选 {groupSelected.length} 人</span>
                </div>
                <div className="messenger-group-pick-list">
                  {data.friends.length ? (
                    data.friends.map((friend) => {
                      const selected = groupSelected.includes(friend.id);
                      return (
                        <button
                          type="button"
                          key={friend.id}
                          className={selected ? "selected" : ""}
                          onClick={() =>
                            setGroupSelected((current) =>
                              current.includes(friend.id)
                                ? current.filter((id) => id !== friend.id)
                                : current.length >= 30
                                ? current
                                : [...current, friend.id]
                            )
                          }
                          disabled={groupCreating}
                        >
                          <Avatar user={friend} size="small" />
                          <span>
                            <strong>{friend.name}</strong>
                            <small>@{friend.username || "yunhe"}</small>
                          </span>
                          <i>{selected && <Check size={13} />}</i>
                        </button>
                      );
                    })
                  ) : (
                    <div className="messenger-empty compact">
                      <Users size={22} />
                      <p>还没有好友，先到好友列表添加好友后再建群。</p>
                    </div>
                  )}
                </div>
                <div className="messenger-group-submit">
                  <button
                    type="button"
                    disabled={
                      groupCreating ||
                      !groupNameDraft.trim() ||
                      !groupSelected.length
                    }
                    onClick={() => void createGroup()}
                  >
                    {groupCreating ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <Users size={15} />
                    )}
                    {groupCreating ? "正在创建…" : "创建群聊"}
                  </button>
                </div>
              </div>
            )}

            {view === "group-chat" && activeGroup && (
              <>
                <div className="messenger-chat-head">
                  <button
                    type="button"
                    aria-label="返回群聊列表"
                    onClick={backToGroupList}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <span className="md-group-avatar">
                    <Users size={18} />
                  </span>
                  <div>
                    <strong>{activeGroup.name}</strong>
                    <small>
                      {activeGroup.members.length} 位成员 ·{" "}
                      {activeGroup.ownerId === me.id
                        ? "我是群主"
                        : "群主 " +
                          (activeGroup.members.find(
                            (member) => member.id === activeGroup.ownerId
                          )?.name || "成员")}
                    </small>
                  </div>
                  {activeGroup.ownerId === me.id && (
                    <button
                      type="button"
                      className={
                        "messenger-head-tool " +
                        (groupSettingsOpen ? "active" : "")
                      }
                      aria-label="群聊设置"
                      title="群聊设置"
                      onClick={() =>
                        groupSettingsOpen
                          ? setGroupSettingsOpen(false)
                          : openGroupSettings()
                      }
                    >
                      <Settings2 size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="messenger-head-tool"
                    aria-label={
                      activeGroup.ownerId === me.id ? "解散群聊" : "退出群聊"
                    }
                    title={
                      activeGroup.ownerId === me.id ? "解散群聊" : "退出群聊"
                    }
                    disabled={Boolean(acting)}
                    onClick={() => void leaveGroup()}
                  >
                    <UserMinus size={16} />
                  </button>
                </div>
                {groupSettingsOpen && activeGroup.ownerId === me.id && (
                  <div className="messenger-group-settings">
                    <div className="messenger-group-settings-head">
                      <strong>群聊设置</strong>
                      <button
                        type="button"
                        aria-label="关闭群设置"
                        onClick={() => setGroupSettingsOpen(false)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <label>
                      <span>群聊名称</span>
                      <input
                        value={groupNameEdit}
                        onChange={(event) =>
                          setGroupNameEdit(event.target.value.slice(0, 40))
                        }
                        maxLength={40}
                        disabled={groupSaving}
                      />
                    </label>
                    <label>
                      <span>群公告</span>
                      <textarea
                        value={groupAnnouncementEdit}
                        onChange={(event) =>
                          setGroupAnnouncementEdit(
                            event.target.value.slice(0, 300)
                          )
                        }
                        placeholder="填写群规则、会议时间或重要提醒，所有成员都能看到"
                        maxLength={300}
                        rows={3}
                        disabled={groupSaving}
                      />
                    </label>
                    <label>
                      <span>群主转让</span>
                      <select
                        value={groupOwnerEdit}
                        onChange={(event) =>
                          setGroupOwnerEdit(event.target.value)
                        }
                        disabled={groupSaving}
                      >
                        <option value={me.id}>我自己（保持当前群主）</option>
                        {activeGroup.members
                          .filter((member) => member.id !== me.id)
                          .map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.name}（@
                              {member.username || "yunhe"}）
                            </option>
                          ))}
                      </select>
                    </label>
                    <div className="messenger-group-settings-actions">
                      <button
                        type="button"
                        onClick={() => setGroupSettingsOpen(false)}
                        disabled={groupSaving}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void saveGroupSettings()}
                        disabled={groupSaving}
                      >
                        {groupSaving ? "保存中…" : "保存设置"}
                      </button>
                    </div>
                  </div>
                )}
                <div className="messenger-messages" aria-live="polite">
                  <div className="messenger-group-members">
                    <span>成员</span>
                    <div>
                      {activeGroup.members.map((member) => (
                        <span
                          key={member.id}
                          title={
                            member.name +
                            " (@" +
                            (member.username || "yunhe") +
                            ")"
                          }
                        >
                          <Avatar user={member} size="small" />
                        </span>
                      ))}
                    </div>
                  </div>
                  {activeGroup.announcement && (
                    <div className="messenger-group-announcement">
                      <Megaphone size={16} />
                      <div>
                        <strong>群公告</strong>
                        <p>{activeGroup.announcement}</p>
                      </div>
                    </div>
                  )}
                  {groupMessagesLoading ? (
                    <div className="messenger-empty">
                      <LoaderCircle size={20} className="spin" />
                      <p>正在读取群消息…</p>
                    </div>
                  ) : groupMessages.length ? (
                    groupMessages.map((message) => {
                      const mine = message.senderId === me.id;
                      const sender = activeGroup.members.find(
                        (member) => member.id === message.senderId
                      );
                      const day = dayLabel(message.createdAt);
                      const showDay = day !== groupLastDay;
                      groupLastDay = day;
                      return (
                        <div key={message.id}>
                          {showDay && (
                            <div className="messenger-day">
                              <span>{day}</span>
                            </div>
                          )}
                          <div
                            className={
                              "messenger-message-row " +
                              (mine ? "mine" : "theirs")
                            }
                          >
                            {!mine &&
                              (sender ? (
                                <Avatar user={sender} size="small" />
                              ) : (
                                <span className="md-group-avatar small">
                                  <Users size={14} />
                                </span>
                              ))}
                            <div className="messenger-bubble-wrap">
                              {!mine && (
                                <small className="messenger-group-sender">
                                  {sender?.name || "群成员"}
                                </small>
                              )}
                              <div className="messenger-bubble">
                                <div className="messenger-bubble-text">
                                  {message.body}
                                </div>
                              </div>
                              <div className="messenger-meta">
                                <time>{messageTime(message.createdAt)}</time>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="messenger-empty compact">
                      <Users size={22} />
                      <p>群里还没有消息，发一条消息开始讨论吧。</p>
                    </div>
                  )}
                </div>
                <div className="messenger-composer-shell">
                  {groupSendFailed && (
                    <div className="messenger-send-failed" role="alert">
                      <CircleAlert size={15} />
                      <span>发送失败，消息内容仍保留在输入框。</span>
                      <button
                        type="button"
                        disabled={groupSending}
                        onClick={() => void sendGroupMessage()}
                      >
                        重试发送
                      </button>
                    </div>
                  )}
                  <div className="messenger-composer">
                    <textarea
                      aria-label="输入群消息"
                      value={groupReply}
                      onChange={(event) => setGroupReply(event.target.value)}
                      maxLength={4000}
                      rows={2}
                      placeholder={
                        "在「" +
                        activeGroup.name +
                        "」中发消息…（输入 @账号 可提醒成员，Enter 发送）"
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void sendGroupMessage();
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={groupSending || !groupReply.trim()}
                      onClick={() => void sendGroupMessage()}
                    >
                      {groupSending ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <Send size={15} />
                      )}
                      {groupSending ? "发送中…" : "发送"}
                    </button>
                  </div>
                </div>
              </>
            )}

            {view === "chat" && activeFriend && (
              <>
                <div className="messenger-chat-head">
                  <button
                    type="button"
                    aria-label="返回好友列表"
                    onClick={backToList}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  {chattingWithAssistant ? (
                    <span className="md-assistant-avatar">
                      <Bot size={20} />
                    </span>
                  ) : chattingWithNotice ? (
                    <span className="md-notice-avatar">
                      <Bell size={18} />
                    </span>
                  ) : (
                    <Avatar user={activeFriend} />
                  )}
                  <div>
                    <strong>{activeFriend.name}</strong>
                    <small>
                      {chattingWithAssistant
                        ? "@yunhe_assistant · 内置 AI 小助手"
                        : chattingWithNotice
                        ? "@yunhe_notice · 系统通知"
                        : "@" +
                          (activeFriend.username || "yunhe") +
                          (activeFriend.email
                            ? " · " + activeFriend.email
                            : "")}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={
                      "messenger-head-tool " +
                      (messageSearchOpen ? "active" : "")
                    }
                    aria-label="搜索当前会话"
                    title="搜索当前会话"
                    onClick={() => {
                      setMessageSearchOpen((value) => !value);
                      if (messageSearchOpen) setMessageQuery("");
                    }}
                  >
                    <Search size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "messenger-head-tool " +
                      (activeFriend.muted ? "active" : "")
                    }
                    aria-label={
                      activeFriend.muted ? "关闭免打扰" : "开启免打扰"
                    }
                    title={activeFriend.muted ? "关闭免打扰" : "开启免打扰"}
                    disabled={Boolean(acting)}
                    onClick={() => void toggleMute()}
                  >
                    {activeFriend.muted ? (
                      <BellOff size={16} />
                    ) : (
                      <Bell size={16} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="messenger-head-tool"
                    aria-label="清空聊天记录"
                    title="清空我这边的聊天记录"
                    disabled={Boolean(acting) || !messages.length}
                    onClick={() => void clearConversation()}
                  >
                    <Trash2 size={16} />
                  </button>
                  {!chattingWithAssistant && !chattingWithNotice && (
                    <button
                      type="button"
                      className="messenger-remove-friend"
                      aria-label={"删除好友 " + activeFriend.name}
                      title="删除好友"
                      disabled={Boolean(acting)}
                      onClick={() => void removeFriend(activeFriend)}
                    >
                      <UserMinus size={16} />
                    </button>
                  )}
                </div>
                <div className="messenger-messages" aria-live="polite">
                  <div className="messenger-chat-intro">
                    {chattingWithAssistant ? (
                      <span className="md-assistant-avatar large">
                        <Bot size={28} />
                      </span>
                    ) : chattingWithNotice ? (
                      <span className="md-notice-avatar large">
                        <Bell size={26} />
                      </span>
                    ) : (
                      <Avatar user={activeFriend} size="large" />
                    )}
                    <strong>
                      {chattingWithAssistant
                        ? "云合 AI 小助手"
                        : chattingWithNotice
                        ? "云合通知"
                        : "你和 " + activeFriend.name + " 现在是好友"}
                    </strong>
                    <p>
                      {chattingWithAssistant
                        ? "可以问我如何使用云合文档。空间已配置模型时会直接回答；未配置时也会给出内置操作指引。"
                        : chattingWithNotice
                        ? "空间解散、成员变动等系统消息会保存在这里。此会话仅用于接收通知。"
                        : "消息自动保存。对方读取后，你发送的消息会从「未读」变成「已读」。"}
                    </p>
                  </div>
                  {messageSearchOpen && (
                    <div className="messenger-message-search">
                      <Search size={15} />
                      <input
                        autoFocus
                        value={messageQuery}
                        onChange={(event) =>
                          setMessageQuery(event.target.value)
                        }
                        placeholder="搜索当前会话的文字或附件名"
                        aria-label="搜索当前会话"
                      />
                      {messageQuery.trim() && (
                        <span>
                          {visibleMessages.length}/{messages.length}
                        </span>
                      )}
                      {messageQuery && (
                        <button
                          type="button"
                          aria-label="清空消息搜索"
                          onClick={() => setMessageQuery("")}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  )}
                  {messagesLoading ? (
                    <div className="messenger-empty">
                      <LoaderCircle size={20} className="spin" />
                      <p>正在读取消息…</p>
                    </div>
                  ) : visibleMessages.length ? (
                    visibleMessages.map((message) => {
                      const mine = message.senderId === me.id;
                      const day = dayLabel(message.createdAt);
                      const showDay = day !== lastDay;
                      lastDay = day;
                      return (
                        <div key={message.id}>
                          {showDay && (
                            <div className="messenger-day">
                              <span>{day}</span>
                            </div>
                          )}
                          <div
                            className={
                              "messenger-message-row " +
                              (mine ? "mine" : "theirs")
                            }
                          >
                            {!mine &&
                              (chattingWithAssistant ? (
                                <span className="md-assistant-avatar small">
                                  <Bot size={15} />
                                </span>
                              ) : chattingWithNotice ? (
                                <span className="md-notice-avatar small">
                                  <Bell size={14} />
                                </span>
                              ) : (
                                <Avatar user={activeFriend} size="small" />
                              ))}
                            <div className="messenger-bubble-wrap">
                              <div
                                className={
                                  "messenger-bubble" +
                                  (message.attachments?.length
                                    ? " has-attachments"
                                    : "")
                                }
                              >
                                {message.body && (
                                  <div className="messenger-bubble-text">
                                    {message.body}
                                  </div>
                                )}
                                {message.attachments?.map((attachment) =>
                                  attachment.kind === "image" &&
                                  attachment.inlineUrl ? (
                                    <a
                                      key={attachment.id}
                                      className="messenger-attachment-image"
                                      href={attachment.inlineUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      title={attachment.name}
                                    >
                                      <img
                                        src={attachment.inlineUrl}
                                        alt={attachment.name}
                                        loading="lazy"
                                      />
                                    </a>
                                  ) : attachment.kind === "video" &&
                                    attachment.inlineUrl ? (
                                    <video
                                      key={attachment.id}
                                      className="messenger-attachment-video"
                                      src={attachment.inlineUrl}
                                      controls
                                      preload="metadata"
                                      playsInline
                                    />
                                  ) : (
                                    <a
                                      key={attachment.id}
                                      className="messenger-attachment-file"
                                      href={attachment.url}
                                      download={attachment.name}
                                    >
                                      <span>
                                        <FileText size={18} />
                                      </span>
                                      <div>
                                        <strong>{attachment.name}</strong>
                                        <small>
                                          {formatFileSize(attachment.size)}
                                        </small>
                                      </div>
                                      <Download size={15} />
                                    </a>
                                  )
                                )}
                                {message.actionUrl && (
                                  <a
                                    className="messenger-action-link"
                                    href={message.actionUrl}
                                  >
                                    {message.actionLabel || "打开"}
                                    <ChevronRight size={13} />
                                  </a>
                                )}
                              </div>
                              <div className="messenger-meta">
                                <time>{messageTime(message.createdAt)}</time>
                                {mine && (
                                  <span
                                    className={
                                      "messenger-read " +
                                      (message.readAt ? "read" : "")
                                    }
                                  >
                                    {message.readAt ? (
                                      <>
                                        <CheckCheck size={13} />
                                        已读
                                      </>
                                    ) : (
                                      <>
                                        <Check size={13} />
                                        未读
                                      </>
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : messageQuery.trim() ? (
                    <div className="messenger-empty compact">
                      <SearchCheck size={22} />
                      <p>当前会话里没有匹配“{messageQuery.trim()}”的消息。</p>
                    </div>
                  ) : (
                    <div className="messenger-empty compact">
                      <MessageSquare size={22} />
                      <p>这里还没有消息，发送第一条消息开始聊天吧。</p>
                    </div>
                  )}
                  <div ref={messageEndRef} />
                </div>
                {chattingWithNotice ? (
                  <div className="messenger-readonly-note">
                    <Bell size={14} />
                    系统通知仅用于接收消息，无法回复
                  </div>
                ) : (
                  <div
                    className={
                      "messenger-composer-shell" +
                      (messageDragActive ? " drag-active" : "")
                    }
                    onDragOver={(event) => {
                      if (chattingWithAssistant) return;
                      event.preventDefault();
                      setMessageDragActive(true);
                    }}
                    onDragLeave={(event) => {
                      if (
                        !event.currentTarget.contains(
                          event.relatedTarget as Node
                        )
                      ) {
                        setMessageDragActive(false);
                      }
                    }}
                    onDrop={(event) => {
                      if (chattingWithAssistant) return;
                      event.preventDefault();
                      setMessageDragActive(false);
                      addLocalFiles(Array.from(event.dataTransfer.files || []));
                    }}
                  >
                    {sendFailed && (
                      <div className="messenger-send-failed" role="alert">
                        <CircleAlert size={15} />
                        <span>
                          发送失败，文字和附件仍保留在输入框，可以直接重试。
                        </span>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => void sendMessage()}
                        >
                          重试发送
                        </button>
                      </div>
                    )}
                    {messageDragActive && (
                      <div className="messenger-drop-mask">
                        <FileUp size={24} />
                        <strong>释放即可添加到消息</strong>
                        <span>支持图片、视频和文件，单个不超过 25 MB</span>
                      </div>
                    )}
                    {(pendingLocal.length > 0 ||
                      sourceAttachments.length > 0) && (
                      <div className="messenger-pending-list">
                        {pendingLocal.map((item) => (
                          <div className="messenger-pending-item" key={item.id}>
                            <span className="messenger-pending-preview">
                              {item.previewUrl &&
                              item.file.type.startsWith("image/") ? (
                                <img
                                  src={item.previewUrl}
                                  alt={item.file.name}
                                />
                              ) : item.previewUrl ? (
                                <Play size={16} />
                              ) : (
                                <FileText size={16} />
                              )}
                            </span>
                            <span>
                              <strong>{item.file.name}</strong>
                              <small>{formatFileSize(item.file.size)}</small>
                            </span>
                            <button
                              type="button"
                              aria-label={"移除 " + item.file.name}
                              onClick={() => removePendingLocal(item.id)}
                              disabled={sending}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                        {sourceAttachments.map((item) => (
                          <div className="messenger-pending-item" key={item.id}>
                            <span className="messenger-pending-preview">
                              <FileText size={16} />
                            </span>
                            <span>
                              <strong>{item.name}</strong>
                              <small>
                                {item.workspaceName} ·{" "}
                                {formatFileSize(item.size)}
                              </small>
                            </span>
                            <button
                              type="button"
                              aria-label={"移除 " + item.name}
                              onClick={() => toggleSourceAttachment(item)}
                              disabled={sending}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {filePickerOpen && (
                      <div className="messenger-file-picker">
                        <div className="messenger-file-picker-head">
                          <div>
                            <strong>从我的文件选择</strong>
                            <small>
                              可发送个人空间和已加入团队空间中的文件，最多 5 个
                            </small>
                          </div>
                          <button
                            type="button"
                            aria-label="关闭文件选择"
                            onClick={() => setFilePickerOpen(false)}
                          >
                            <X size={15} />
                          </button>
                        </div>
                        <div className="messenger-file-picker-list">
                          {filesLoading ? (
                            <div className="messenger-file-picker-state">
                              <LoaderCircle size={17} className="spin" />
                              正在读取文件…
                            </div>
                          ) : availableFiles.length === 0 ? (
                            <div className="messenger-file-picker-state">
                              暂无可发送的上传文件或图片视频
                            </div>
                          ) : (
                            availableFiles.map((file) => {
                              const selected = sourceAttachments.some(
                                (item) => item.id === file.id
                              );
                              return (
                                <button
                                  type="button"
                                  key={file.id}
                                  className={selected ? "selected" : ""}
                                  onClick={() => toggleSourceAttachment(file)}
                                >
                                  <span>
                                    {file.mime.startsWith("image/") ? (
                                      <ImagePlus size={16} />
                                    ) : file.mime.startsWith("video/") ? (
                                      <Play size={16} />
                                    ) : (
                                      <FileText size={16} />
                                    )}
                                  </span>
                                  <div>
                                    <strong>{file.name}</strong>
                                    <small>
                                      {file.workspaceName} ·{" "}
                                      {formatFileSize(file.size)}
                                    </small>
                                  </div>
                                  {selected ? <Check size={15} /> : null}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                    {!chattingWithAssistant && (
                      <div className="messenger-composer-toolbar">
                        <button
                          type="button"
                          title="发送图片或视频"
                          aria-label="发送图片或视频"
                          onClick={() => mediaInputRef.current?.click()}
                          disabled={sending}
                        >
                          <ImagePlus size={17} />
                        </button>
                        <button
                          type="button"
                          title="发送本地文件"
                          aria-label="发送本地文件"
                          onClick={() => localInputRef.current?.click()}
                          disabled={sending}
                        >
                          <Paperclip size={17} />
                        </button>
                        <button
                          type="button"
                          className="messenger-toolbar-text"
                          title="从我的文件选择"
                          onClick={() => void openFilePicker()}
                          disabled={sending}
                        >
                          <FolderOpen size={16} />
                          我的文件
                        </button>
                        <span>也可以把文件拖到输入框</span>
                        <input
                          ref={mediaInputRef}
                          type="file"
                          hidden
                          multiple
                          accept="image/*,video/*"
                          onChange={(event) => {
                            addLocalFiles(Array.from(event.target.files || []));
                            event.target.value = "";
                          }}
                        />
                        <input
                          ref={localInputRef}
                          type="file"
                          hidden
                          multiple
                          onChange={(event) => {
                            addLocalFiles(Array.from(event.target.files || []));
                            event.target.value = "";
                          }}
                        />
                      </div>
                    )}
                    <div className="messenger-composer">
                      <textarea
                        aria-label="输入消息"
                        value={reply}
                        onChange={(event) => setReply(event.target.value)}
                        maxLength={4000}
                        rows={2}
                        placeholder={
                          chattingWithAssistant
                            ? "问小助手如何使用云合文档…（Enter 发送）"
                            : "给 " +
                              activeFriend.name +
                              " 发消息…（Enter 发送，Shift+Enter 换行）"
                        }
                        onPaste={(event) => {
                          if (chattingWithAssistant) return;
                          const files = Array.from(
                            event.clipboardData.files || []
                          );
                          if (files.length) {
                            event.preventDefault();
                            addLocalFiles(files);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                          ) {
                            event.preventDefault();
                            void sendMessage();
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={
                          sending ||
                          (!reply.trim() &&
                            !pendingLocal.length &&
                            !sourceAttachments.length)
                        }
                        onClick={() => void sendMessage()}
                      >
                        {sending ? (
                          <LoaderCircle size={16} className="spin" />
                        ) : (
                          <Send size={15} />
                        )}
                        {sending ? "发送中…" : "发送"}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            {view === "chat" && !activeFriend && (
              <div className="messenger-empty">
                <MessageSquare size={28} />
                <h3>这位联系人已不在列表中</h3>
                <button type="button" onClick={backToList}>
                  <ChevronRight size={14} />
                  返回好友列表
                </button>
              </div>
            )}
          </div>
          {feedback && (
            <div
              className={
                "messenger-feedback " + (feedback.error ? "error" : "")
              }
              role="status"
            >
              {feedback.error ? <CircleAlert size={15} /> : <Check size={15} />}
              <span>{feedback.text}</span>
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => setFeedback(null)}
              >
                <X size={13} />
              </button>
            </div>
          )}
        </aside>
      )}
    </>
  );
}
