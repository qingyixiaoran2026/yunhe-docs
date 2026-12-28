import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    username: text("username").notNull(),
    searchableByUsername: integer("searchable_by_username", { mode: "boolean" })
      .notNull()
      .default(true),
    searchableByEmail: integer("searchable_by_email", { mode: "boolean" })
      .notNull()
      .default(false),
    searchableByName: integer("searchable_by_name", { mode: "boolean" })
      .notNull()
      .default(false),
    allowFriendRequests: integer("allow_friend_requests", { mode: "boolean" })
      .notNull()
      .default(true),
    emailVerifiedAt: text("email_verified_at"),
    avatarStyle: text("avatar_style").notNull().default("blue"),
    bio: text("bio").notNull().default(""),
    avatarKey: text("avatar_key"),
    avatarMime: text("avatar_mime"),
    activeWorkspaceId: text("active_workspace_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("users_email_lookup_idx").on(sql`lower(${t.email})`),
    uniqueIndex("users_username_lower_idx").on(sql`lower(${t.username})`),
  ]
);

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  colorStyle: text("color_style").notNull().default("blue"),
  iconKey: text("icon_key"),
  iconMime: text("icon_mime"),
  createdAt: text("created_at").notNull(),
});

export const memberships = sqliteTable(
  "memberships",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "editor", "viewer"] }).notNull(),
    joinedAt: text("joined_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.userId] }),
    index("memberships_user_idx").on(t.userId),
  ]
);

export const files = sqliteTable(
  "files",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["folder", "file"] }).notNull(),
    mime: text("mime").notNull().default(""),
    size: integer("size").notNull().default(0),
    objectKey: text("object_key"),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    trashed: integer("trashed", { mode: "boolean" }).notNull().default(false),
    aiDisabled: integer("ai_disabled").notNull().default(0),
    extractedText: text("extracted_text"),
    extractedAt: text("extracted_at"),
    trashGroup: text("trash_group"),
    version: integer("version").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("files_workspace_idx").on(t.workspaceId),
    index("files_parent_idx").on(t.parentId),
    index("files_workspace_trashed_updated_idx").on(
      t.workspaceId,
      t.trashed,
      t.updatedAt
    ),
    uniqueIndex("files_active_name_idx")
      .on(
        t.workspaceId,
        sql`coalesce(${t.parentId}, '')`,
        sql`${t.name} COLLATE NOCASE`
      )
      .where(sql`${t.trashed} = 0`),
  ]
);

export const stars = sqliteTable(
  "stars",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.fileId, t.userId] })]
);

export const comments = sqliteTable(
  "comments",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    parentId: text("parent_id"),
    resolvedAt: text("resolved_at"),
    anchorText: text("anchor_text"),
    anchorStart: text("anchor_start"),
    anchorEnd: text("anchor_end"),
    sheetPageId: text("sheet_page_id"),
    anchorCell: text("anchor_cell"),
    anchorEndCell: text("anchor_end_cell"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("comments_file_idx").on(t.fileId),
    index("comments_parent_idx").on(t.parentId),
  ]
);

export const activities = sqliteTable(
  "activities",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    action: text("action").notNull(),
    target: text("target").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("activities_workspace_idx").on(t.workspaceId, t.createdAt)]
);

export const invites = sqliteTable(
  "invites",
  {
    tokenHash: text("token_hash").primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["editor", "viewer"] }).notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [index("invites_workspace_idx").on(t.workspaceId)]
);

export const documentUpdates = sqliteTable(
  "document_updates",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    updateId: text("update_id").notNull(),
    payload: text("payload").notNull(),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("document_updates_identity_idx").on(t.fileId, t.updateId),
    index("document_updates_cursor_idx").on(t.fileId, t.seq),
  ]
);

export const documentVersions = sqliteTable(
  "document_versions",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    content: text("content").notNull(),
    chars: integer("chars").notNull().default(0),
    kind: text("kind", { enum: ["manual", "auto"] })
      .notNull()
      .default("manual"),
    label: text("label"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("document_versions_file_idx").on(t.fileId, t.createdAt)]
);

export const documentImages = sqliteTable(
  "document_images",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").notNull(),
    objectKey: text("object_key").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull().default(0),
    name: text("name").notNull().default(""),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("document_images_file_idx").on(t.fileId)]
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    fileId: text("file_id").notNull(),
    commentId: text("comment_id").notNull(),
    actorId: text("actor_id").notNull(),
    kind: text("kind").notNull(),
    preview: text("preview").notNull(),
    link: text("link"),
    readAt: text("read_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("notifications_user_idx").on(t.userId, t.createdAt),
    index("notifications_file_idx").on(t.fileId),
    index("notifications_comment_idx").on(t.commentId),
    index("notifications_user_unread_idx").on(t.userId, t.readAt),
  ]
);

export const shareLinks = sqliteTable(
  "share_links",
  {
    tokenHash: text("token_hash").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id").notNull(),
    role: text("role").notNull().default("viewer"),
    inviteEmail: text("invite_email"),
    watermark: text("watermark"),
    allowCopy: integer("allow_copy").notNull().default(1),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    expiresAt: text("expires_at"),
    passwordHash: text("password_hash"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("share_links_file_idx").on(t.fileId)]
);

// 通过“可编辑/指定人分享链接”获得单文件访问权的站外用户；权限仅作用于该文件。
export const sharedFileAccess = sqliteTable(
  "shared_file_access",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    linkTokenHash: text("link_token_hash").notNull(),
    role: text("role").notNull().default("viewer"),
    expiresAt: text("expires_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.userId] }),
    index("shared_file_access_user_idx").on(t.userId, t.expiresAt),
  ]
);

export const userCredentials = sqliteTable("user_credentials", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  createdAt: text("created_at").notNull(),
});

export const emailVerificationCodes = sqliteTable("email_verification_codes", {
  email: text("email").primaryKey(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  sentAt: text("sent_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const friendships = sqliteTable(
  "friendships",
  {
    id: text("id").primaryKey(),
    requesterId: text("requester_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addresseeId: text("addressee_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status", { enum: ["pending", "accepted"] })
      .notNull()
      .default("pending"),
    createdAt: text("created_at").notNull(),
    acceptedAt: text("accepted_at"),
  },
  (t) => [
    uniqueIndex("friendships_pair_idx").on(t.requesterId, t.addresseeId),
    index("friendships_addressee_idx").on(t.addresseeId, t.status),
  ]
);

export const directMessages = sqliteTable(
  "direct_messages",
  {
    id: text("id").primaryKey(),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    receiverId: text("receiver_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
    actionLabel: text("action_label"),
    actionUrl: text("action_url"),
  },
  (t) => [
    index("direct_messages_receiver_idx").on(
      t.receiverId,
      t.readAt,
      t.createdAt
    ),
    index("direct_messages_pair_idx").on(t.senderId, t.receiverId, t.createdAt),
  ]
);

export const messageAttachments = sqliteTable(
  "message_attachments",
  {
    id: text("id").primaryKey(),
    messageId: text("message_id")
      .notNull()
      .references(() => directMessages.id, { onDelete: "cascade" }),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["image", "video", "file"] }).notNull(),
    objectKey: text("object_key").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("message_attachments_message_idx").on(t.messageId, t.createdAt)]
);

export const passwordResetCodes = sqliteTable("password_reset_codes", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  sentAt: text("sent_at").notNull(),
  expiresAt: text("expires_at").notNull(),
});

export const messagePreferences = sqliteTable(
  "message_preferences",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    peerId: text("peer_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    muted: integer("muted", { mode: "boolean" }).notNull().default(false),
    clearedBefore: text("cleared_before"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.peerId] }),
    index("message_preferences_peer_idx").on(t.peerId),
  ]
);

export const chatGroups = sqliteTable("chat_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  announcement: text("announcement").notNull().default(""),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const chatGroupMembers = sqliteTable(
  "chat_group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => chatGroups.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: text("joined_at").notNull(),
    lastReadAt: text("last_read_at"),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.userId] }),
    index("chat_group_members_user_idx").on(t.userId),
  ]
);

export const chatGroupMessages = sqliteTable(
  "chat_group_messages",
  {
    id: text("id").primaryKey(),
    groupId: text("group_id")
      .notNull()
      .references(() => chatGroups.id, { onDelete: "cascade" }),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("chat_group_messages_group_idx").on(t.groupId, t.createdAt)]
);

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("sessions_user_idx").on(t.userId),
    index("sessions_expiry_idx").on(t.expiresAt),
  ]
);

export const fileGrants = sqliteTable(
  "file_grants",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["editor"] })
      .notNull()
      .default("editor"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.userId] }),
    index("file_grants_user_idx").on(t.userId),
  ]
);

export const documentPresence = sqliteTable(
  "document_presence",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    lastSeen: text("last_seen").notNull(),
    selectionFrom: integer("selection_from"),
    selectionTo: integer("selection_to"),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.userId, t.clientId] }),
    index("document_presence_seen_idx").on(t.fileId, t.lastSeen),
  ]
);

export const sheets = sqliteTable("sheets", {
  fileId: text("file_id")
    .primaryKey()
    .references(() => files.id, { onDelete: "cascade" }),
  cols: integer("cols").notNull().default(12),
  rows: integer("rows").notNull().default(30),
  rev: integer("rev").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const sheetCells = sqliteTable(
  "sheet_cells",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    cell: text("cell").notNull(),
    value: text("value").notNull().default(""),
    bold: integer("bold").notNull().default(0),
    italic: integer("italic").notNull().default(0),
    color: text("color"),
    background: text("background"),
    align: text("align").notNull().default("left"),
    numberFormat: text("number_format").notNull().default("general"),
    border: integer("border").notNull().default(0),
    rev: integer("rev").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.cell] }),
    index("sheet_cells_file_idx").on(t.fileId),
  ]
);

export const sheetPresence = sqliteTable(
  "sheet_presence",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    lastSeen: text("last_seen").notNull(),
    pageId: text("page_id").notNull(),
    cell: text("cell").notNull(),
    endCell: text("end_cell"),
    editing: integer("editing").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.userId, t.clientId] }),
    index("sheet_presence_seen_idx").on(t.fileId, t.lastSeen),
  ]
);

// 表格版本快照：保存整张表（所有工作表、单元格、合并区域与规则配置）的完整 JSON。
export const sheetVersions = sqliteTable(
  "sheet_versions",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    content: text("content").notNull(),
    cells: integer("cells").notNull().default(0),
    kind: text("kind", { enum: ["manual", "auto"] })
      .notNull()
      .default("manual"),
    label: text("label"),
    createdBy: text("created_by").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("sheet_versions_file_idx").on(t.fileId, t.createdAt)]
);

export const sheetMerges = sqliteTable(
  "sheet_merges",
  {
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    startCell: text("start_cell").notNull(),
    endCell: text("end_cell").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.fileId, t.startCell] }),
    index("sheet_merges_file_idx").on(t.fileId),
  ]
);

export const sheetPages = sqliteTable(
  "sheet_pages",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    cols: integer("cols").notNull().default(12),
    rows: integer("rows").notNull().default(30),
    updatedAt: text("updated_at").notNull(),
    conditional: text("conditional").notNull().default("[]"),
    validations: text("validations").notNull().default("[]"),
    charts: text("charts").notNull().default("[]"),
    pivot: text("pivot").notNull().default(""),
  },
  (t) => [
    uniqueIndex("sheet_pages_file_name_idx").on(
      t.fileId,
      sql`${t.name} COLLATE NOCASE`
    ),
    index("sheet_pages_file_idx").on(t.fileId, t.position),
  ]
);

// 空间级 AI 助手配置：API Key 只保存在服务端，接口从不回传明文。
export const aiSettings = sqliteTable("ai_settings", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  baseUrl: text("base_url").notNull(),
  model: text("model").notNull(),
  apiKey: text("api_key").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 应用级键值配置（如自动生成的 AI 密钥加密口令）与 AI 调用用量记录。
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const aiUsage = sqliteTable(
  "ai_usage",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    fileId: text("file_id"),
    task: text("task").notNull(),
    model: text("model").notNull(),
    chars: integer("chars").notNull().default(0),
    ok: integer("ok").notNull().default(1),
    errorCode: text("error_code"),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("ai_usage_workspace_idx").on(t.workspaceId, t.createdAt)]
);

// 安全审计事件（登录、密码修改、两步验证、SSO 等账号级操作）
export const securityEvents = sqliteTable(
  "security_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id"),
    email: text("email").notNull().default(""),
    action: text("action").notNull(),
    detail: text("detail").notNull().default(""),
    ip: text("ip").notNull().default(""),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    index("security_events_created_idx").on(t.createdAt),
    index("security_events_user_idx").on(t.userId, t.createdAt),
  ]
);

// 账号两步验证（TOTP）
export const userTotp = sqliteTable("user_totp", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  secret: text("secret").notNull().default(""),
  pendingSecret: text("pending_secret"),
  recoveryCodes: text("recovery_codes").notNull().default("[]"),
  enabled: integer("enabled").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// 工作空间 SSO（OIDC）配置与一次性登录 state
export const ssoConfig = sqliteTable("sso_config", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaces.id, { onDelete: "cascade" }),
  issuer: text("issuer").notNull(),
  clientId: text("client_id").notNull(),
  clientSecret: text("client_secret").notNull(),
  emailDomain: text("email_domain").notNull().default(""),
  defaultRole: text("default_role").notNull().default("editor"),
  authorizationEndpoint: text("authorization_endpoint").notNull().default(""),
  tokenEndpoint: text("token_endpoint").notNull().default(""),
  userinfoEndpoint: text("userinfo_endpoint").notNull().default(""),
  enabled: integer("enabled").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const ssoStates = sqliteTable(
  "sso_states",
  {
    state: text("state").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    nonce: text("nonce").notNull(),
    returnTo: text("return_to").notNull().default("/"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("sso_states_expiry_idx").on(t.expiresAt)]
);

export const pdfJobs = sqliteTable(
  "pdf_jobs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    fileId: text("file_id").notNull(),
    kind: text("kind").notNull(),
    pageId: text("page_id"),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    r2Key: text("r2_key"),
    notBefore: text("not_before").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    index("pdf_jobs_user_idx").on(t.userId, t.createdAt),
    index("pdf_jobs_status_idx").on(t.status, t.notBefore),
    index("pdf_jobs_file_idx").on(t.fileId),
    index("pdf_jobs_expires_idx").on(t.expiresAt),
  ]
);

export const pdfWorkerLock = sqliteTable("pdf_worker_lock", {
  id: text("id").primaryKey(),
  expiresAt: text("expires_at").notNull(),
});

export const rateLimits = sqliteTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull().default(0),
    resetAt: integer("reset_at").notNull(),
  },
  (t) => [index("rate_limits_reset_idx").on(t.resetAt)]
);
