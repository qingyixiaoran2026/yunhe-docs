export type RealtimeConnection = { send: () => void; close: () => void };
export type RealtimeStatus = "connecting" | "open" | "closed";
export type RealtimeMessage = { type?: string; [key: string]: unknown };
// message 为 null 表示连接刚建立，需要一次完整同步；其余为服务端推送的增量消息。
export type RealtimeHandler = (message: RealtimeMessage | null) => void;

const IMMEDIATE_TYPES = new Set(["cells", "presence"]);

// 客户端监听服务端广播：文档仍以“有变更”通知触发 Yjs 拉取，
// 表格则直接消费 cells / presence 增量消息。离线或页面退到后台时
// 自动暂停重连，恢复联网或切回前台时立刻重连。
export function connectRealtime(fileId: string, onChange: RealtimeHandler, onStatus?: (status: RealtimeStatus) => void): RealtimeConnection {
  let socket: WebSocket | null = null;
  let closed = false;
  let revoked = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retry = 0;
  let last = 0;
  const fire = (message: RealtimeMessage | null) => {
    // 连接建立（null）与表格增量消息不节流，避免丢失重同步或增量导致版本断层
    if (message === null || (message && IMMEDIATE_TYPES.has(String(message.type)))) {
      onChange(message);
      return;
    }
    const now = Date.now();
    if (now - last < 200) return;
    last = now;
    onChange(message);
  };
  const canConnectNow = () => {
    if (closed || revoked) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    return true;
  };
  const schedule = () => {
    if (!canConnectNow()) return;
    clearTimeout(timer);
    timer = setTimeout(connect, Math.min(15_000, 500 * 2 ** Math.min(retry++, 5)));
  };
  const connect = () => {
    if (!canConnectNow()) {
      onStatus?.("closed");
      return;
    }
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
    onStatus?.("connecting");
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    try {
      socket = new WebSocket(protocol + "//" + window.location.host + "/api/realtime/" + encodeURIComponent(fileId));
    } catch {
      schedule();
      return;
    }
    socket.onopen = () => {
      retry = 0;
      onStatus?.("open");
      fire(null);
    };
    socket.onmessage = (event) => {
      let message: RealtimeMessage | null = null;
      try {
        const parsed = JSON.parse(String(event.data));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) message = parsed as RealtimeMessage;
      } catch {
        message = null;
      }
      fire(message);
    };
    socket.onerror = () => {
      onStatus?.("closed");
    };
    socket.onclose = (event) => {
      onStatus?.("closed");
      socket = null;
      if (event.code === 4003) {
        revoked = true;
        return;
      }
      schedule();
    };
  };
  const onOnline = () => {
    retry = 0;
    connect();
  };
  const onOffline = () => {
    clearTimeout(timer);
    onStatus?.("closed");
    try {
      socket?.close();
    } catch {
      // ignore
    }
    socket = null;
  };
  const onVisibility = () => {
    if (!document.hidden && !socket) {
      retry = 0;
      connect();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisibility);
  }
  connect();
  return {
    send() {
      if (socket?.readyState === WebSocket.OPEN) {
        try {
          socket.send(JSON.stringify({ type: "changed" }));
        } catch {
          // polling fallback
        }
      }
    },
    close() {
      closed = true;
      clearTimeout(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
        document.removeEventListener("visibilitychange", onVisibility);
      }
      onStatus?.("closed");
      try {
        socket?.close();
      } catch {
        // ignore
      }
      socket = null;
    },
  };
}
