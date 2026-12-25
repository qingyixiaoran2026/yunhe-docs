"use client";
import { useEffect, useState } from "react";
import { Bell, CheckCheck, ChevronLeft } from "lucide-react";
import { notificationTargetHref } from "../notification-link";
import "../notification.css";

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

async function fetchNotificationList(): Promise<
  { status: "unauth" } | { status: "ok"; notifications: Notice[]; unreadCount: number }
> {
  const response = await fetch("/api/notifications?limit=100");
  if (response.status === 401) return { status: "unauth" };
  if (!response.ok) throw new Error("通知加载失败，请稍后重试。");
  const data = (await response.json()) as { notifications: Notice[]; unreadCount: number };
  return { status: "ok", notifications: data.notifications, unreadCount: data.unreadCount };
}

export default function NotificationsPage() {
  const [items, setItems] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unauth, setUnauth] = useState(false);

  useEffect(() => {
    let active = true;
    fetchNotificationList()
      .then((result) => {
        if (!active) return;
        if (result.status === "unauth") {
          setUnauth(true);
          setError("请先登录后查看通知。");
          return;
        }
        setUnauth(false);
        setItems(result.notifications);
        setUnread(result.unreadCount);
        setError("");
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "通知加载失败，请稍后重试。");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function markAll() {
    try {
      const response = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!response.ok) {
        setError("标记已读失败，请稍后重试。");
        return;
      }
      setUnread(0);
      setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
    } catch {
      setError("标记已读失败，请稍后重试。");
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
      // 跳转优先
    }
    window.location.assign(notificationTargetHref(item));
  }

  return (
    <main className="notifications-page">
      <header className="notifications-head">
        <a href="/" className="notifications-back">
          <ChevronLeft size={17} />
          返回首页
        </a>
        <div>
          <h1>通知中心</h1>
          <span>{unread > 0 ? unread + " 条未读" : "全部已读"}</span>
        </div>
        <button type="button" onClick={() => void markAll()} disabled={unread === 0}>
          <CheckCheck size={15} />
          全部已读
        </button>
      </header>
      {error && (
        <div className="notifications-error" role="alert">
          <span>{error}</span>
          {unauth ? (
            <a href="/login?return_to=%2Fnotifications" style={{ marginLeft: 12, textDecoration: "underline", fontWeight: 600 }}>
              前往登录
            </a>
          ) : null}
        </div>
      )}
      {loading ? (
        <p className="notifications-empty">正在加载通知…</p>
      ) : items.length ? (
        <ul className="notifications-list">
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
      ) : !error ? (
        <div className="notifications-empty">
          <Bell size={26} />
          <p>
            还没有通知
            <br />
            被 @ 或收到回复时会出现在这里
          </p>
        </div>
      ) : null}
    </main>
  );
}
