export function canBroadcastRealtimeMessage(role: string | null | undefined): boolean {
  return role === "owner" || role === "editor";
}

type SocketMeta = {
  userId: string;
  canBroadcast: boolean;
  windowStart: number;
  count: number;
};

const MAX_MESSAGES_PER_WINDOW = 25;
const WINDOW_MS = 10_000;

// 轻量实时广播：每条文档/表格一个 Durable Object，只负责“有变更”的通知，
// 正文仍由 Yjs/HTTP 持久化，避免把现有协作模型推倒重做。
export class RealtimeHub {
  private sockets = new Map<WebSocket, SocketMeta>();

  constructor(private state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/notify")) {
      // 默认广播“有变更”通知；表格等接口可附带增量消息（如 cells / presence）。
      let message = JSON.stringify({ type: "changed", at: Date.now() });
      try {
        const raw = (await request.text()).trim();
        if (raw && raw.length <= 262_144) {
          const parsed = JSON.parse(raw) as { type?: unknown };
          if (parsed && typeof parsed === "object" && typeof parsed.type === "string") {
            message = JSON.stringify({ ...parsed, at: Date.now() });
          }
        }
      } catch {
        // 非法消息退回通用通知
      }
      for (const socket of this.sockets.keys()) {
        try {
          socket.send(message);
        } catch {
          this.sockets.delete(socket);
        }
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/kick") && request.method === "POST") {
      let payload: { userId?: string; downgradeOnly?: boolean } = {};
      try {
        payload = (await request.json()) as { userId?: string; downgradeOnly?: boolean };
      } catch {
        // ignore invalid payload
      }
      if (payload.userId) {
        for (const [socket, meta] of this.sockets.entries()) {
          if (meta.userId !== payload.userId) continue;
          if (payload.downgradeOnly) {
            meta.canBroadcast = false;
          } else {
            this.sockets.delete(socket);
            try {
              socket.close(4003, "Access revoked");
            } catch {
              // ignore close errors
            }
          }
        }
      }
      return new Response(null, { status: 204 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const role = request.headers.get("x-yunhe-role") || "viewer";
    const userId = request.headers.get("x-yunhe-user-id") || "";
    const canBroadcast = canBroadcastRealtimeMessage(role);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    this.sockets.set(server, { userId, canBroadcast, windowStart: Date.now(), count: 0 });
    server.addEventListener("close", () => this.sockets.delete(server));
    server.addEventListener("error", () => this.sockets.delete(server));
    server.addEventListener("message", (event) => {
      const meta = this.sockets.get(server);
      if (!meta?.canBroadcast) return;
      const now = Date.now();
      if (now - meta.windowStart > WINDOW_MS) {
        meta.windowStart = now;
        meta.count = 0;
      }
      meta.count += 1;
      if (meta.count > MAX_MESSAGES_PER_WINDOW) return;
      let value: { type?: string } | null = null;
      try {
        value = JSON.parse(String(event.data));
      } catch {
        // ignore malformed frames
      }
      if (!value || value.type !== "changed") return;
      const message = JSON.stringify({ type: "changed", at: now });
      for (const socket of this.sockets.keys()) {
        if (socket === server) continue;
        try {
          socket.send(message);
        } catch {
          this.sockets.delete(socket);
        }
      }
    });
    return new Response(null, { status: 101, webSocket: client });
  }
}

export async function notifyRealtime(
  namespace: DurableObjectNamespace | undefined,
  fileId: string,
  message?: Record<string, unknown>,
) {
  if (!namespace) return;
  try {
    const id = namespace.idFromName(fileId);
    await namespace.get(id).fetch(
      new Request("https://realtime/notify", {
        method: "POST",
        headers: message ? { "Content-Type": "application/json" } : undefined,
        body: message ? JSON.stringify(message) : undefined,
      }),
    );
  } catch {
    // 实时通知失败不影响主流程
  }
}

export async function kickRealtimeUser(
  namespace: DurableObjectNamespace | undefined,
  fileId: string,
  userId: string,
  downgradeOnly = false,
) {
  if (!namespace || !userId) return;
  try {
    const id = namespace.idFromName(fileId);
    await namespace.get(id).fetch(
      new Request("https://realtime/kick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, downgradeOnly }),
      }),
    );
  } catch {
    // 踢出失败不影响权限主流程
  }
}
