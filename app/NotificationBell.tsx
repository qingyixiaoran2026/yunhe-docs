"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { notificationTargetHref } from "./notification-link";
import "./notification.css";

type Notice = {
  id: string;
  kind: "mention" | "reply" | "share";
  fileId: string;
  fileName: string | null;
  fileMime?: string | null;
  commentId: string;
  actorName: string;
  preview: string;
  link?: string | null;
  readAt: string | null;
  createdAt: string;
};

async function fetchNotifications(): Promise<{ notifications: Notice[]; unreadCount: number } | null> {
  const response = await fetch("/api/notifications");
  if (!response.ok) return null;
  return (await response.json()) as { notifications: Notice[]; unreadCount: number };
}

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [marking, setMarking] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchNotifications();
      if (!data) {
        setError("通知加载失败，请稍后重试。");
        return;
      }
      setItems(data.notifications);
      setUnread(data.unreadCount);
    } catch {
      setError("网络连接失败，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const poll = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      fetchNotifications()
        .then((data) => {
          if (!active || !data) return;
          setItems(data.notifications);
          setUnread(data.unreadCount);
          setError("");
        })
        .catch(() => undefined);
    };
    poll();
    const timer = setInterval(poll, 30000);
    window.addEventListener("focus", poll);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onMouse = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onMouse);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouse);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function markAll() {
    setMarking(true);
    setError("");
    try {
      const response = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!response.ok) {
        setError("标记已读失败，请重试。");
        return;
      }
      setUnread(0);
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
    } catch {
      setError("标记已读失败，请检查网络连接。");
    } finally {
      setMarking(false);
    }
  }

  async function openNotice(item: Notice) {
    try {
      await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [item.id] }),
      });
    } catch {
      // 标记已读失败不阻塞跳转
    }
    setOpen(false);
    window.location.assign(notificationTargetHref(item));
  }

  return (
    <div className="notification-bell" ref={panel}>
      <button
        type="button"
        className="notification-trigger"
        aria-label="通知"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void refresh();
        }}
      >
        <Bell size={19} />
        {unread > 0 && (
          <i className="notification-badge" aria-label={"未读通知 " + unread}>
            {unread > 9 ? "9+" : unread}
          </i>
        )}
      </button>
      {open && (
        <div className="notification-panel" role="dialog" aria-label="通知">
          <header>
            <strong>通知</strong>
            {unread > 0 && (
              <button type="button" onClick={() => void markAll()} disabled={marking}>
                <CheckCheck size={14} />
                {marking ? "处理中…" : "全部已读"}
              </button>
            )}
          </header>
          {error ? (
            <div className="notification-empty" role="alert">
              <p>{error}</p>
              <button type="button" onClick={() => void refresh()}>
                重试
              </button>
            </div>
          ) : loading && !items.length ? (
            <div className="notification-empty" role="status">
              <p>正在加载通知…</p>
            </div>
          ) : items.length ? (
            <ul>
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={"notification-item " + (item.readAt ? "read" : "")}
                    onClick={() => void openNotice(item)}
                  >
                    <span className="notification-dot" aria-hidden="true" />
                    <div>
                      <p>
                        <strong>{item.actorName}</strong>
                        {item.kind === "share" ? " 向你分享了《" : item.kind === "mention" ? " 在《" : " 回复了你在《"}
                        <b>{item.fileName || "文档"}</b>
                        {item.kind === "share" ? "》，点击打开查看" : item.kind === "mention" ? "》中提到了你" : "》里的评论"}
                      </p>
                      <small>{item.preview}</small>
                      <time>
                        {new Date(item.createdAt).toLocaleString("zh-CN", {
                          month: "numeric",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="notification-empty">
              <Bell size={22} />
              <p>
                还没有通知
                <br />
                被 @ 或收到回复时会出现在这里
              </p>
            </div>
          )}
          <a className="notification-all" href="/notifications">
            查看全部通知 →
          </a>
        </div>
      )}
    </div>
  );
}
