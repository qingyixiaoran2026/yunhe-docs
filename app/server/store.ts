import { env } from "cloudflare:workers";
import { resolveObjectStore, type ObjectStore } from "./storage";
import { isTrustedOrigin } from "./auth-guard";
import { getAuthenticatedUser } from "@/app/server/identity";

export type Role = "owner" | "editor" | "viewer";
export type Context = {
  db: D1Database;
  bucket: ObjectStore;
  user: {
    id: string;
    name: string;
    email: string;
    username: string;
    avatarStyle: string;
    bio: string;
    avatarUrl: string | null;
    searchableByUsername: boolean;
    searchableByEmail: boolean;
    searchableByName: boolean;
    allowFriendRequests: boolean;
  };
  workspace: {
    id: string;
    name: string;
    role: Role;
    description: string;
    colorStyle: string;
  };
};
export type FileRow = {
  id: string;
  workspace_id: string;
  parent_id: string | null;
  name: string;
  kind: "folder" | "file";
  mime: string;
  size: number;
  object_key: string | null;
  owner_id: string;
  trashed: number;
  trash_group: string | null;
  version: number;
  ai_disabled: number;
  created_at: string;
  updated_at: string;
};

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
export async function api(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError)
      return json({ error: error.message }, error.status);
    if (
      error instanceof Error &&
      /UNIQUE constraint failed.*files|files_active_name_idx/i.test(
        error.message
      )
    )
      return json({ error: "此位置已存在同名文件或文件夹，请换个名称。" }, 409);
    console.error(
      "Workspace request failed",
      error instanceof Error ? error.message : "unknown"
    );
    return json({ error: "服务暂时不可用，请稍后重试。" }, 500);
  }
}
export function mutation(request: Request) {
  if (
    request.headers.get("sec-fetch-site") === "cross-site" ||
    !isTrustedOrigin(request)
  ) {
    throw new HttpError(403, "请从本站页面提交操作。");
  }
}
export async function bodyWithLimit(
  request: Request,
  maxBytes = 32_768
): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw new HttpError(415, "请提交 JSON 数据。");
  const length = Number(request.headers.get("content-length") || "0");
  if (length > maxBytes) throw new HttpError(413, "提交内容过大。");
  if (!request.body) throw new HttpError(400, "数据格式无效。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "提交内容过大。");
    }
    chunks.push(value);
  }
  const data = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const raw = new TextDecoder().decode(data);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "数据格式无效。");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "数据格式无效。");
  return value as Record<string, unknown>;
}
export async function body(request: Request): Promise<Record<string, unknown>> {
  return bodyWithLimit(request, 32_768);
}
export function validName(value: unknown) {
  if (typeof value !== "string") throw new HttpError(400, "请输入文件名称。");
  const name = value.trim().normalize("NFC");
  if (
    !name ||
    name.length > 180 ||
    /[\x00-\x1f\x7f/\\]/.test(name) ||
    name === "." ||
    name === ".."
  ) {
    throw new HttpError(
      400,
      "名称须为 1–180 个字符，且不能包含斜杠或控制字符。"
    );
  }
  return name;
}
export function parentValue(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > 150)
    throw new HttpError(400, "文件夹无效。");
  return value;
}
export function optionalSpaceId(value: unknown): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{3,150}$/.test(value.trim())
  ) {
    throw new HttpError(400, "共享文件夹标识无效。");
  }
  return value.trim();
}
export function writable(ctx: Context) {
  if (ctx.workspace.role === "viewer")
    throw new HttpError(403, "你拥有查看权限，编辑需要管理员授权。");
}
export function owner(ctx: Context) {
  if (ctx.workspace.role !== "owner")
    throw new HttpError(403, "只有空间管理员可以执行此操作。");
}
export async function hash(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(bytes)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
}
export function activity(ctx: Context, action: string, target: string) {
  return ctx.db
    .prepare(
      "INSERT INTO activities (id, workspace_id, user_id, action, target, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .bind(
      crypto.randomUUID(),
      ctx.workspace.id,
      ctx.user.id,
      action,
      target,
      new Date().toISOString()
    );
}
export function requireDb(): D1Database {
  if (!env.DB) throw new HttpError(503, "存储服务正在准备，请稍后重试。");
  return env.DB;
}
export function requireObjectStore(): ObjectStore {
  const bucket = resolveObjectStore(env);
  if (!bucket) throw new HttpError(503, "存储服务正在准备，请稍后重试。");
  return bucket;
}
export async function personalWorkspaceId(userId: string): Promise<string> {
  return `ws_${(await hash(userId)).slice(0, 32)}`;
}
export async function context(
  fileId?: string,
  requestedSpaceId?: string
): Promise<Context> {
  const identity = await getAuthenticatedUser();
  if (!identity)
    throw new HttpError(401, "请先登录云合账号，再访问你的协作空间。");
  const bucket = resolveObjectStore(env);
  if (!env.DB || !bucket)
    throw new HttpError(503, "存储服务正在准备，请稍后重试。");
  const db = env.DB;
  const now = new Date().toISOString();
  const user = {
    id: identity.userId,
    name: identity.displayName,
    email: identity.email,
    username: identity.username,
    avatarStyle: identity.avatarStyle,
    bio: identity.bio,
    avatarUrl: identity.avatarUrl,
    searchableByUsername: identity.searchableByUsername,
    searchableByEmail: identity.searchableByEmail,
    searchableByName: identity.searchableByName,
    allowFriendRequests: identity.allowFriendRequests,
  };
  const personalId = await personalWorkspaceId(user.id);
  // 读多写少：已初始化账号与个人空间时跳过无意义的 3 条 D1 写操作，降低高频轮询写放大。
  const existing = await db
    .prepare(
      "SELECT u.name, u.email, c.user_id AS hasCred, m.workspace_id AS hasPersonal FROM users u LEFT JOIN user_credentials c ON c.user_id = u.id LEFT JOIN memberships m ON m.workspace_id = ? AND m.user_id = u.id WHERE u.id = ? LIMIT 1"
    )
    .bind(personalId, user.id)
    .first<{
      name: string;
      email: string;
      hasCred: string | null;
      hasPersonal: string | null;
    }>();
  if (!existing || !existing.hasPersonal) {
    await db
      .prepare(
        "INSERT INTO users (id, name, email, username, active_workspace_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, username = coalesce(users.username, excluded.username) WHERE NOT EXISTS (SELECT 1 FROM user_credentials c WHERE c.user_id = users.id)"
      )
      .bind(user.id, user.name, user.email, user.username, personalId, now)
      .run();
    const results = await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES (?, ?, ?)"
        )
        .bind(personalId, "我的协作空间", now),
      db
        .prepare(
          "INSERT OR IGNORE INTO memberships (workspace_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)"
        )
        .bind(personalId, user.id, now),
    ]);
    if (results[0].meta.changes > 0)
      await seedWorkspace(db, bucket, personalId, user.id, now);
  } else if (
    !existing.hasCred &&
    (existing.name !== user.name || existing.email !== user.email)
  ) {
    await db
      .prepare("UPDATE users SET name = ?, email = ? WHERE id = ?")
      .bind(user.name, user.email, user.id)
      .run();
  }
  if (fileId !== undefined) {
    // A direct file link belongs to its own workspace, regardless of the space selected on the home page.
    // 文件级授权只做“提升”：空间里的查看者被单独授权某篇文档后，按编辑者处理。
    const workspace = await db
      .prepare(
        "SELECT w.id, w.name, w.description, w.color_style AS colorStyle, CASE WHEN m.role = 'viewer' AND EXISTS (SELECT 1 FROM file_grants g WHERE g.file_id = f.id AND g.user_id = m.user_id) THEN 'editor' ELSE m.role END AS role FROM files f JOIN memberships m ON m.workspace_id = f.workspace_id AND m.user_id = ? JOIN workspaces w ON w.id = f.workspace_id WHERE f.id = ?"
      )
      .bind(user.id, fileId)
      .first<Context["workspace"]>();
    if (workspace) return { db, bucket, user, workspace };
    // 站外用户通过分享链接获得单文件访问权时，权限只作用于该文件（不改变其空间成员身份）。
    const shared = await db
      .prepare(
        "SELECT w.id, w.name, w.description, w.color_style AS colorStyle, a.role AS role FROM shared_file_access a JOIN files f ON f.id = a.file_id JOIN workspaces w ON w.id = f.workspace_id WHERE a.file_id = ? AND a.user_id = ? AND f.trashed = 0 AND (a.expires_at IS NULL OR a.expires_at > ?) LIMIT 1"
      )
      .bind(fileId, user.id, now)
      .first<Context["workspace"]>();
    if (!shared) throw new HttpError(404, "文件不存在或你没有访问权限。");
    return { db, bucket, user, workspace: shared };
  }
  const targetSpaceId = requestedSpaceId || personalId;
  let workspace = await db
    .prepare(
      "SELECT w.id, w.name, w.description, w.color_style AS colorStyle, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = ? AND m.user_id = ?"
    )
    .bind(targetSpaceId, user.id)
    .first<Context["workspace"]>();
  if (!workspace && requestedSpaceId) {
    throw new HttpError(403, "你不是这个共享文件夹的成员，或该文件夹不存在。");
  }
  if (!workspace) {
    workspace = { id: personalId, name: "我的协作空间", role: "owner", description: "", colorStyle: "blue" };
  }
  return { db, bucket, user, workspace };
}

async function seedWorkspace(
  db: D1Database,
  bucket: ObjectStore,
  workspaceId: string,
  userId: string,
  now: string
) {
  const welcome =
    "# 欢迎来到云合\n\n这是属于你的真实在线协作空间。文件与操作记录存储在云端。\n\n## 开始协作\n\n1. 点击「上传文件」，上传你的第一个文件（单个不超过 20 MB）。\n2. 创建文件夹，整理项目资料。\n3. 点击「邀请成员」生成并复制团队邀请链接。\n4. 同事登录云合账号后打开邀请链接，即可加入这个空间。\n\n管理员可以管理成员；编辑者可以上传、整理和评论；查看者可以浏览、下载和收藏。\n\n文件删除后会进入回收站，恢复后可继续使用。只有管理员可以永久删除回收站内容。\n";
  const guide =
    "# 团队文件约定\n\n这是一份可以下载使用的示例说明文档。\n\n- 项目资料：保存正在进行的项目文件。\n- 团队文档：保存规范、会议记录与共享资料。\n- 设计素材：保存图片、演示文稿等资源。\n\n建议在文件名中包含清晰主题与日期，例如：产品讨论_2026-10-23.md。\n\n上传的文件仅对空间成员可见。请根据工作需要分配编辑或查看权限。\n";
  const folders = ["项目资料", "团队文档", "设计素材"];
  const statements: D1PreparedStatement[] = folders.map((name, i) =>
    db
      .prepare(
        "INSERT OR IGNORE INTO files (id, workspace_id, parent_id, name, kind, mime, size, owner_id, trashed, version, created_at, updated_at) VALUES (?, ?, NULL, ?, 'folder', '', 0, ?, 0, 1, ?, ?)"
      )
      .bind(`${workspaceId}_folder_${i}`, workspaceId, name, userId, now, now)
  );
  const docs = [
    { name: "欢迎使用云合.md", text: welcome, parent: null },
    { name: "团队文件约定.md", text: guide, parent: `${workspaceId}_folder_1` },
  ];
  try {
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      const key = `${workspaceId}/onboarding-${i}.md`;
      const data = new TextEncoder().encode(doc.text);
      await bucket.put(key, data, {
        httpMetadata: { contentType: "text/markdown; charset=utf-8" },
      });
      statements.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO files (id, workspace_id, parent_id, name, kind, mime, size, object_key, owner_id, trashed, version, created_at, updated_at) VALUES (?, ?, ?, ?, 'file', 'text/markdown', ?, ?, ?, 0, 1, ?, ?)"
          )
          .bind(
            `${workspaceId}_doc_${i}`,
            workspaceId,
            doc.parent,
            doc.name,
            data.byteLength,
            key,
            userId,
            now,
            now
          )
      );
    }
    await db.batch(statements);
  } catch (error) {
    console.error(
      "Could not create onboarding documents",
      error instanceof Error ? error.message : "unknown"
    );
  }
}

export async function getFile(ctx: Context, id: string, allowTrashed = false) {
  const file = await ctx.db
    .prepare("SELECT * FROM files WHERE id = ? AND workspace_id = ?")
    .bind(id, ctx.workspace.id)
    .first<FileRow>();
  if (!file || (!allowTrashed && file.trashed))
    throw new HttpError(404, "文件不存在或你没有访问权限。");
  return file;
}
export async function checkParent(ctx: Context, parentId: string | null) {
  if (!parentId) return;
  const parent = await getFile(ctx, parentId);
  if (parent.kind !== "folder") throw new HttpError(400, "目标必须是文件夹。");
}
export async function uniqueName(
  ctx: Context,
  name: string,
  parentId: string | null,
  exceptId = ""
) {
  const existing = await ctx.db
    .prepare(
      "SELECT id FROM files WHERE workspace_id = ? AND parent_id IS ? AND name = ? COLLATE NOCASE AND trashed = 0 AND id != ? LIMIT 1"
    )
    .bind(ctx.workspace.id, parentId, name, exceptId)
    .first();
  if (existing)
    throw new HttpError(409, "此位置已存在同名文件或文件夹，请换个名称。");
}
export const treeSql =
  "WITH RECURSIVE tree(id) AS (SELECT id FROM files WHERE id = ? AND workspace_id = ? UNION ALL SELECT f.id FROM files f JOIN tree t ON f.parent_id = t.id WHERE f.workspace_id = ?)";
export type RouteParams = { params: Promise<{ id: string }> };
