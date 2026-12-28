import { readdirSync } from "node:fs";
import { join } from "node:path";

export function listMigrationFiles(drizzleDir) {
  return readdirSync(drizzleDir)
    .filter((file) => /^\d{4}_.+\.sql$/i.test(file))
    .sort((a, b) => a.localeCompare(b));
}

// 用于对启用 schema_migrations 之前已建库的本地/线上 D1 进行自动基线识别：
// 只要 SQLite 的 sqlite_master 已经包含某次迁移创建的表、索引或列，即可安全登记为已应用而无需重复执行。
export const MIGRATION_PROBES = {
  "0000_heavy_sebastian_shaw.sql": { kind: "table", name: "activities" },
  "0001_boring_mentallo.sql": { kind: "index", name: "files_active_name_idx" },
  "0002_shallow_the_hunter.sql": { kind: "table", name: "document_presence" },
  "0003_plain_slapstick.sql": { kind: "table", name: "document_versions" },
  "0004_same_chronomancer.sql": { kind: "table", name: "file_grants" },
  "0005_broad_micromacro.sql": { kind: "table", name: "sessions" },
  "0006_brief_warhawk.sql": { kind: "table", name: "document_images" },
  "0007_illegal_lilandra.sql": {
    kind: "column",
    table: "comments",
    column: "parent_id",
  },
  "0008_cuddly_doctor_faustus.sql": { kind: "table", name: "notifications" },
  "0009_sheets.sql": { kind: "table", name: "sheets" },
  "0010_comment_anchor.sql": {
    kind: "column",
    table: "comments",
    column: "anchor_text",
  },
  "0011_presence_selection.sql": {
    kind: "column",
    table: "document_presence",
    column: "selection_from",
  },
  "0012_sheet_styles.sql": {
    kind: "column",
    table: "sheet_cells",
    column: "bold",
  },
  "0013_sheet_merges.sql": { kind: "table", name: "sheet_merges" },
  "0014_version_labels.sql": {
    kind: "column",
    table: "document_versions",
    column: "label",
  },
  "0015_share_links.sql": { kind: "table", name: "share_links" },
  "0016_share_password.sql": {
    kind: "column",
    table: "share_links",
    column: "password_hash",
  },
  "0017_sheet_number_format.sql": {
    kind: "column",
    table: "sheet_cells",
    column: "number_format",
  },
  "0018_sheet_pages.sql": { kind: "table", name: "sheet_pages" },
  "0019_sheet_rules.sql": {
    kind: "column",
    table: "sheet_pages",
    column: "conditional",
  },
  "0020_sheet_charts.sql": {
    kind: "column",
    table: "sheet_pages",
    column: "charts",
  },
  "0021_pdf_jobs.sql": { kind: "table", name: "pdf_jobs" },
  "0022_sheet_pivot.sql": {
    kind: "column",
    table: "sheet_pages",
    column: "pivot",
  },
  "0023_security_indexes_and_rate_limits.sql": {
    kind: "table",
    name: "rate_limits",
  },
  "0024_sheet_realtime_collab.sql": { kind: "table", name: "sheet_presence" },
  "0025_comment_inline_anchor.sql": {
    kind: "column",
    table: "comments",
    column: "anchor_start",
  },
  "0026_share_link_permissions.sql": {
    kind: "table",
    name: "shared_file_access",
  },
  "0027_ai_settings.sql": { kind: "table", name: "ai_settings" },
  "0028_sheet_comments_and_versions.sql": {
    kind: "table",
    name: "sheet_versions",
  },
  "0029_share_notifications_link.sql": {
    kind: "column",
    table: "notifications",
    column: "link",
  },
  "0030_ai_enhancements.sql": { kind: "table", name: "ai_usage" },
  "0031_audit_search_2fa_sso.sql": { kind: "table", name: "security_events" },
  "0032_user_profile.sql": {
    kind: "column",
    table: "users",
    column: "avatar_style",
  },
  "0033_email_verification.sql": {
    kind: "column",
    table: "users",
    column: "email_verified_at",
  },
  "0034_user_avatar.sql": {
    kind: "column",
    table: "users",
    column: "avatar_key",
  },
  "0035_sheet_editing_lease.sql": {
    kind: "column",
    table: "sheet_presence",
    column: "editing",
  },
  "0036_friends_and_messages.sql": { kind: "table", name: "friendships" },
  "0037_usernames_and_privacy.sql": {
    kind: "column",
    table: "users",
    column: "username",
  },
  "0038_assistant_and_welcome.sql": {
    kind: "column",
    table: "direct_messages",
    column: "action_url",
  },
  "0039_space_profiles_and_notice.sql": {
    kind: "column",
    table: "workspaces",
    column: "color_style",
  },
  "0040_message_attachments_and_space_icons.sql": {
    kind: "table",
    name: "message_attachments",
  },
  "0042_password_reset_and_message_preferences.sql": {
    kind: "table",
    name: "password_reset_codes",
  },
  "0043_group_chat.sql": { kind: "table", name: "chat_groups" },
  "0044_group_announcement.sql": {
    kind: "column",
    table: "chat_groups",
    column: "announcement",
  },
};

export const ENSURE_MIGRATIONS_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);";

export function parseWranglerJsonRows(stdout) {
  const start = stdout.indexOf("[");
  const end = stdout.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  const parsed = JSON.parse(stdout.slice(start, end + 1));
  if (!Array.isArray(parsed)) return [];
  const lastWithResults = [...parsed]
    .reverse()
    .find((item) => Array.isArray(item?.results));
  return lastWithResults?.results ?? [];
}

export function isMigrationPresentInSchema(file, masterRows) {
  const probe = MIGRATION_PROBES[file];
  if (!probe) return false;
  if (probe.kind === "table") {
    return masterRows.some(
      (row) => row.type === "table" && row.name === probe.name
    );
  }
  if (probe.kind === "index") {
    return masterRows.some(
      (row) => row.type === "index" && row.name === probe.name
    );
  }
  if (probe.kind === "column") {
    const tableRow = masterRows.find(
      (row) => row.type === "table" && row.name === probe.table
    );
    if (!tableRow?.sql) return false;
    const pattern = new RegExp(
      `(?:^|[^a-z0-9_])${probe.column}(?:[^a-z0-9_]|$)`,
      "i"
    );
    return pattern.test(String(tableRow.sql));
  }
  return false;
}

export function sqlQuote(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

/**
 * 幂等执行 D1 迁移：
 * - 维护 `schema_migrations` 记录表
 * - 首次启用追踪表时，自动基线登记已在库中存在的历史迁移，避免对旧库重复建表/加列报错
 * - 仅执行未应用的新迁移，并逐条登记；重复执行零副作用
 */
export function runIdempotentMigrations({
  drizzleDir,
  migrationStart = "",
  queryJson,
  executeSql,
  executeFile,
  log = console.log,
}) {
  const files = listMigrationFiles(drizzleDir);
  executeSql(ENSURE_MIGRATIONS_TABLE_SQL);

  const recordedRows = queryJson("SELECT name FROM schema_migrations;");
  const recorded = new Set(recordedRows.map((row) => String(row.name)));

  const pendingCandidates = files.filter((file) => {
    if (migrationStart && file.slice(0, 4) < migrationStart) return false;
    return !recorded.has(file);
  });

  if (!pendingCandidates.length) {
    log(
      "数据库迁移已是最新状态（已登记 " +
        recorded.size +
        " 个迁移，无需重复执行）。"
    );
    return {
      total: files.length,
      applied: [],
      baselined: [],
      skipped: files.length,
    };
  }

  const masterRows = queryJson(
    "SELECT type, name, sql FROM sqlite_master WHERE type IN ('table', 'index');"
  );
  const baselined = [];
  const applied = [];

  for (const file of pendingCandidates) {
    if (isMigrationPresentInSchema(file, masterRows)) {
      baselined.push(file);
      continue;
    }
    log("应用迁移 " + file + " …");
    executeFile(join(drizzleDir, file), file);
    const now = new Date().toISOString();
    executeSql(
      `INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (${sqlQuote(
        file
      )}, ${sqlQuote(now)});`
    );
    applied.push(file);
  }

  if (baselined.length) {
    const now = new Date().toISOString();
    const values = baselined
      .map((file) => `(${sqlQuote(file)}, ${sqlQuote(now)})`)
      .join(", ");
    executeSql(
      `INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES ${values};`
    );
    log("已自动基线登记既有迁移 " + baselined.length + " 个（无需重复执行）。");
  }
  log(
    "迁移完成：本次新执行 " +
      applied.length +
      " 个，基线登记 " +
      baselined.length +
      " 个，总计 " +
      files.length +
      " 个迁移文件。"
  );
  return {
    total: files.length,
    applied,
    baselined,
    skipped: files.length - applied.length - baselined.length,
  };
}
