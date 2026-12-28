"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  ArrowLeft,
  Bell,
  Bot,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRightClose,
  PanelLeftOpen,
  Search,
  SearchCheck,
  Send,
  UserMinus,
  UserPlus,
  Users,
  X,
} from "lucide-react";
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
};
type PanelMode = "closed" | "expanded" | "compact" | "full";
type PanelView = "list" | "add" | "chat";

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
  const [leftTab, setLeftTab] = useState<"friends" | "requests">("friends");
  const [boxQuery, setBoxQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [acting, setActing] = useState("");
  const [feedback, setFeedback] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const activeIdRef = useRef(activeId);
  const viewRef = useRef(view);
  const messageEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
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
        setData({
          friends: body.friends || [],
          assistant: body.assistant || null,
          notice: body.notice || null,
          incoming: body.incoming || [],
          outgoing: body.outgoing || [],
          search: body.search || [],
          unread: body.unread || 0,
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
          }>
        ).detail || {};
      if (detail.open === false) {
        setMode("closed");
        setContactsModule(false);
        return;
      }
      if (detail.contactsPage !== false) {
        setMode("expanded");
        setContactsModule(true);
      } else {
        setMode((current) => (current === "closed" ? "expanded" : current));
      }
      if (detail.view) setView(detail.view);
      void refreshFriends(searchQuery.trim());
    };
    const leaveContacts = () => {
      setContactsModule(false);
      setMode((current) => (current === "compact" ? "compact" : "closed"));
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
    document.body.classList.toggle("messenger-contacts-module", contactsModule);
    document.body.classList.toggle(
      "messenger-sidepanel",
      mode === "compact" && !contactsModule
    );
    document.body.classList.toggle("messenger-full", mode === "full");
    document.body.classList.toggle("messenger-home", pathname === "/");
    root.classList.toggle("messenger-active", mode !== "closed");
    window.dispatchEvent(
      new CustomEvent("yunhe:messenger-state", {
        detail: {
          open: mode !== "closed",
          contactsActive:
            mode === "expanded" || mode === "full" || contactsModule,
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
      window.dispatchEvent(
        new CustomEvent("yunhe:messenger-state", {
          detail: { open: false, contactsActive: false },
        })
      );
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

  const activeFriend =
    data.friends.find((friend) => friend.id === activeId) ||
    (data.assistant?.id === activeId ? data.assistant : null) ||
    (data.notice?.id === activeId ? data.notice : null);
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
  const badge = data.unread + data.pending;

  function openPanel(nextView: PanelView = "list") {
    setMode((current) => (current === "closed" ? "expanded" : current));
    setContactsModule(true);
    setView(nextView);
    void refreshFriends(searchQuery.trim());
  }
  function closePanel() {
    setMode("closed");
    setContactsModule(false);
    setView("list");
    setActiveId("");
    setMessages([]);
    setReply("");
    setSearchQuery("");
    setSearchResults([]);
  }
  function openChat(friend: Friend) {
    setMessages([]);
    setReply("");
    setActiveId(friend.id);
    setView("chat");
    setFeedback(null);
  }
  function backToList() {
    setActiveId("");
    setMessages([]);
    setView("list");
    void refreshFriends(searchQuery.trim());
  }
  function openAddFriend() {
    setSearchQuery("");
    setSearchResults([]);
    setView("add");
    setFeedback(null);
  }

  async function sendMessage() {
    if (!activeId || !reply.trim() || sending) return;
    const text = reply.trim();
    setSending(true);
    try {
      const response = await fetch("/api/messages/" + activeId, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: text }),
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
      void refreshFriends();
    } catch (cause) {
      setFeedback({
        text: cause instanceof Error ? cause.message : "消息发送失败。",
        error: true,
      });
    } finally {
      setSending(false);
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
  const chattingWithAssistant = activeFriend?.id === ASSISTANT_ID;
  const chattingWithNotice = activeFriend?.id === NOTICE_ID;

  return (
    <>
      {mode === "closed" && (
        <button
          type="button"
          className="messenger-launcher"
          aria-label={"打开联系人" + (badge ? "，" + badge + " 条待处理" : "")}
          title="联系人"
          onClick={() => openPanel("list")}
        >
          <MessageSquare size={20} />
          <span>联系人</span>
          {badge > 0 && <b>{badge > 99 ? "99+" : badge}</b>}
        </button>
      )}
      {mode !== "closed" && (
        <aside
          className={"messenger-panel mode-" + mode}
          aria-label="联系人窗口"
        >
          <header className="messenger-window-bar">
            <div className="messenger-window-title">
              <span>
                <MessageSquare size={16} />
              </span>
              <div>
                <strong>联系人</strong>
                <small>
                  {data.unread > 0 ? data.unread + " 条未读" : "消息与通知"}
                </small>
              </div>
            </div>
            <div className="messenger-window-actions">
              <button
                type="button"
                aria-label={
                  mode === "compact" ? "展开到右侧区域" : "缩到最右侧"
                }
                title={mode === "compact" ? "展开到侧栏右侧区域" : "缩到最右侧"}
                onClick={() => {
                  const next = mode === "compact" ? "expanded" : "compact";
                  setMode(next);
                  setContactsModule(next !== "compact");
                }}
              >
                {mode === "compact" ? (
                  <PanelLeftOpen size={17} />
                ) : (
                  <PanelRightClose size={17} />
                )}
              </button>
              <button
                type="button"
                aria-label={mode === "full" ? "退出全屏" : "全屏"}
                title={mode === "full" ? "退出全屏" : "全屏"}
                onClick={() => {
                  const next = mode === "full" ? "expanded" : "full";
                  setMode(next);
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
                      {data.unread > 0
                        ? data.unread + " 条消息未读"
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
                              <small>系统消息 · 仅接收</small>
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
                              <small>@yunhe_assistant · 内置 AI 助手</small>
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
                              <small>@{friend.username || "yunhe"}</small>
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
                  {messagesLoading ? (
                    <div className="messenger-empty">
                      <LoaderCircle size={20} className="spin" />
                      <p>正在读取消息…</p>
                    </div>
                  ) : (
                    messages.map((message) => {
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
                              <div className="messenger-bubble">
                                {message.body}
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
                  )}
                  <div ref={messageEndRef} />
                </div>
                {chattingWithNotice ? (
                  <div className="messenger-readonly-note">
                    <Bell size={14} />
                    系统通知仅用于接收消息，无法回复
                  </div>
                ) : (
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
                      disabled={sending || !reply.trim()}
                      onClick={() => void sendMessage()}
                    >
                      {sending ? (
                        <LoaderCircle size={16} className="spin" />
                      ) : (
                        <Send size={15} />
                      )}
                      发送
                    </button>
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
