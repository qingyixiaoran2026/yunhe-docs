import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import * as schema from "../db/schema.ts";
import {
  buildDeployConfig,
  listMigrationFiles,
} from "../scripts/deploy-cloudflare.mjs";
import { runIdempotentMigrations } from "../scripts/d1-migrations.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + ++passed + ": " + name);
}

function execSqlFile(db, filePath) {
  const raw = readFileSync(filePath, "utf8");
  const chunks = raw.split(/-->\s*statement-breakpoint/gi);
  for (const chunk of chunks) {
    const sql = chunk.trim();
    if (sql) db.exec(sql);
  }
}

await check(
  "自动按序识别 drizzle 目录下全部 45 个 SQL 迁移文件（含 0023 安全索引、0024 表格实时协同、0025 内联批注锚点、0026 分享权限、0027 AI 设置、0028 表格批注与版本、0029 分享通知链接、0030 AI 用量与文档开关、0031 审计/附件检索/两步验证/SSO、0032 用户资料、0033 邮箱验证、0034 自定义头像、0035 表格编辑租约、0036 好友私信、0037 唯一账号名与搜索隐私、0038 AI 小助手与欢迎消息、0039 空间资料与系统通知、0040 消息附件与空间图标、0041 移除欢迎示例文档、0042 找回密码与消息偏好、0043 群聊、0044 群公告）",
  () => {
    const files = listMigrationFiles(join(root, "drizzle"));
    assert.ok(files.length >= 45, "迁移文件数量应不少于 45 个");
    assert.equal(files[0], "0000_heavy_sebastian_shaw.sql");
    assert.ok(files.includes("0018_sheet_pages.sql"));
    assert.ok(files.includes("0021_pdf_jobs.sql"));
    assert.ok(files.includes("0022_sheet_pivot.sql"));
    assert.ok(files.includes("0023_security_indexes_and_rate_limits.sql"));
    assert.ok(files.includes("0024_sheet_realtime_collab.sql"));
    assert.ok(files.includes("0025_comment_inline_anchor.sql"));
    assert.ok(files.includes("0026_share_link_permissions.sql"));
    assert.equal(files[files.length - 1], "0044_group_announcement.sql");
    const sorted = [...files].sort();
    assert.deepEqual(files, sorted);
  }
);

await check(
  "drizzle/*.sql 创建的所有业务表均已在 db/schema.ts 中完整定义",
  () => {
    const files = listMigrationFiles(join(root, "drizzle"));
    const sqlTables = new Set();
    for (const file of files) {
      const content = readFileSync(join(root, "drizzle", file), "utf8");
      for (const match of content.matchAll(
        /CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+[`"]?([a-z0-9_]+)[`"]?/gi
      )) {
        sqlTables.add(match[1]);
      }
    }
    const schemaSource = readFileSync(join(root, "db", "schema.ts"), "utf8");
    const definedTables = new Set(
      [...schemaSource.matchAll(/sqliteTable\(\s*"([a-z0-9_]+)"/g)].map(
        (m) => m[1]
      )
    );
    assert.ok(
      Object.keys(schema).length >= 21,
      "schema 导出数量应覆盖全部业务表"
    );
    for (const tableName of sqlTables) {
      assert.ok(
        definedTables.has(tableName),
        `db/schema.ts 缺少表定义: ${tableName}`
      );
    }
  }
);

await check(
  "全量 45 份 SQL 迁移在空 SQLite 上可执行，且幂等迁移支持旧库基线登记与重复执行零报错",
  () => {
    const drizzleDir = join(root, "drizzle");
    const files = listMigrationFiles(drizzleDir);

    // 场景 1：全新空库执行全部迁移 + 再次运行零重复执行
    const fresh = new DatabaseSync(":memory:");
    const firstRun = runIdempotentMigrations({
      drizzleDir,
      queryJson: (sql) => fresh.prepare(sql).all(),
      executeSql: (sql) => fresh.exec(sql),
      executeFile: (absPath) => execSqlFile(fresh, absPath),
      log: () => {},
    });
    assert.equal(firstRun.applied.length, files.length);
    assert.equal(firstRun.baselined.length, 0);

    const tables = new Set(
      fresh
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((r) => String(r.name))
    );
    const indexes = new Set(
      fresh
        .prepare("SELECT name FROM sqlite_master WHERE type='index'")
        .all()
        .map((r) => String(r.name))
    );
    assert.ok(tables.has("rate_limits"), "应包含 rate_limits 限流表");
    assert.ok(
      tables.has("sheet_presence"),
      "应包含 sheet_presence 表格在线状态表"
    );
    assert.ok(
      tables.has("friendships") && tables.has("direct_messages"),
      "应包含好友关系与私信表"
    );
    const messageCols = fresh
      .prepare("PRAGMA table_info(direct_messages)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      messageCols.includes("action_label") &&
        messageCols.includes("action_url"),
      "direct_messages 应包含消息操作按钮列"
    );
    assert.equal(
      fresh
        .prepare("SELECT name FROM users WHERE id = 'system_yunhe_assistant'")
        .get()?.name,
      "云合小助手"
    );
    assert.equal(
      fresh
        .prepare("SELECT name FROM users WHERE id = 'system_yunhe_notice'")
        .get()?.name,
      "云合通知"
    );
    const workspaceCols = fresh
      .prepare("PRAGMA table_info(workspaces)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      workspaceCols.includes("description") &&
        workspaceCols.includes("color_style"),
      "workspaces 应包含空间说明与主题颜色列"
    );
    const presenceCols = fresh
      .prepare("PRAGMA table_info(sheet_presence)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      presenceCols.includes("editing"),
      "sheet_presence 应包含正在编辑标记列"
    );
    const sheetCols = fresh
      .prepare("PRAGMA table_info(sheets)")
      .all()
      .map((r) => String(r.name));
    const cellCols = fresh
      .prepare("PRAGMA table_info(sheet_cells)")
      .all()
      .map((r) => String(r.name));
    assert.ok(sheetCols.includes("rev"), "sheets 应包含 rev 版本列");
    assert.ok(cellCols.includes("rev"), "sheet_cells 应包含 rev 版本列");
    const commentCols = fresh
      .prepare("PRAGMA table_info(comments)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      commentCols.includes("anchor_start") &&
        commentCols.includes("anchor_end"),
      "comments 应包含内联批注锚点列"
    );
    assert.ok(
      tables.has("shared_file_access"),
      "应包含 shared_file_access 单文件共享访问表"
    );
    assert.ok(tables.has("ai_settings"), "应包含 ai_settings 空间 AI 配置表");
    assert.ok(tables.has("sheet_versions"), "应包含 sheet_versions 表格版本表");
    const noticeCols = fresh
      .prepare("PRAGMA table_info(notifications)")
      .all()
      .map((r) => String(r.name));
    assert.ok(noticeCols.includes("link"), "notifications 应包含 link 列");
    assert.ok(
      tables.has("app_settings") && tables.has("ai_usage"),
      "应包含 app_settings 与 ai_usage 表"
    );
    const fileCols = fresh
      .prepare("PRAGMA table_info(files)")
      .all()
      .map((r) => String(r.name));
    assert.ok(fileCols.includes("ai_disabled"), "files 应包含 ai_disabled 列");
    assert.ok(
      fileCols.includes("extracted_text") && fileCols.includes("extracted_at"),
      "files 应包含附件全文提取文本列"
    );
    assert.ok(
      tables.has("security_events") &&
        tables.has("user_totp") &&
        tables.has("sso_config") &&
        tables.has("sso_states"),
      "应包含审计事件、两步验证与 SSO 表"
    );
    const userCols = fresh
      .prepare("PRAGMA table_info(users)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      userCols.includes("avatar_style") && userCols.includes("bio"),
      "users 应包含头像样式与个人简介列"
    );
    assert.ok(
      userCols.includes("email_verified_at"),
      "users 应包含邮箱验证时间列"
    );
    assert.ok(
      userCols.includes("username") &&
        userCols.includes("searchable_by_email") &&
        userCols.includes("allow_friend_requests"),
      "users 应包含唯一账号名与搜索隐私列"
    );
    assert.ok(
      userCols.includes("avatar_key") && userCols.includes("avatar_mime"),
      "users 应包含自定义头像对象键与类型列"
    );
    assert.ok(tables.has("email_verification_codes"), "应包含邮箱验证码表");
    assert.ok(
      tables.has("password_reset_codes") && tables.has("message_preferences"),
      "应包含找回密码验证码与消息偏好表"
    );
    assert.ok(
      tables.has("chat_groups") &&
        tables.has("chat_group_members") &&
        tables.has("chat_group_messages"),
      "应包含群聊、成员与群消息表"
    );
    assert.ok(
      commentCols.includes("sheet_page_id") &&
        commentCols.includes("anchor_cell"),
      "comments 应包含表格批注锚点列"
    );
    const shareCols = fresh
      .prepare("PRAGMA table_info(share_links)")
      .all()
      .map((r) => String(r.name));
    assert.ok(
      shareCols.includes("invite_email") &&
        shareCols.includes("watermark") &&
        shareCols.includes("allow_copy"),
      "share_links 应包含指定邮箱、水印与复制开关列"
    );
    assert.ok(
      tables.has("schema_migrations"),
      "应包含 schema_migrations 追踪表"
    );
    assert.ok(
      indexes.has("users_email_lookup_idx") &&
        indexes.has("users_username_lower_idx"),
      "应包含邮箱查询索引与账号唯一索引"
    );
    assert.ok(
      indexes.has("notifications_user_unread_idx"),
      "应包含通知未读复合索引"
    );
    assert.ok(indexes.has("pdf_jobs_expires_idx"), "应包含 PDF 过期清理索引");
    assert.ok(
      indexes.has("files_workspace_trashed_updated_idx"),
      "应包含空间文件列表复合索引"
    );

    const secondRun = runIdempotentMigrations({
      drizzleDir,
      queryJson: (sql) => fresh.prepare(sql).all(),
      executeSql: (sql) => fresh.exec(sql),
      executeFile: () => {
        throw new Error("第二次运行不应重复执行任何迁移文件");
      },
      log: () => {},
    });
    assert.equal(secondRun.applied.length, 0);
    assert.equal(secondRun.skipped, files.length);
    fresh.close();

    // 场景 2：旧库已手工跑过 0000..0030（无 schema_migrations 表），自动基线登记前 31 份并仅执行 0031
    const legacy = new DatabaseSync(":memory:");
    for (const file of files.slice(0, -1)) {
      execSqlFile(legacy, join(drizzleDir, file));
    }
    const upgradeRun = runIdempotentMigrations({
      drizzleDir,
      queryJson: (sql) => legacy.prepare(sql).all(),
      executeSql: (sql) => legacy.exec(sql),
      executeFile: (absPath) => execSqlFile(legacy, absPath),
      log: () => {},
    });
    assert.equal(upgradeRun.baselined.length, files.length - 2);
    assert.deepEqual(upgradeRun.applied, [
      "0041_remove_welcome_seed_doc.sql",
      "0044_group_announcement.sql",
    ]);
    legacy.close();
  }
);

await check(
  "部署配置生成保留 Worker 名称、Durable Objects、迁移标签与 Browser 绑定",
  () => {
    const r2Config = buildDeployConfig({
      workerName: "docs",
      d1Name: "yunhe-docs-db",
      d1Id: "a9067e9a-0992-43b2-ba83-f6d8fd387280",
      storage: { type: "r2", bucket: "yunhe-docs-files" },
    });
    assert.equal(r2Config.name, "docs");
    assert.deepEqual(r2Config.r2_buckets, [
      { binding: "BUCKET", bucket_name: "yunhe-docs-files" },
    ]);
    assert.deepEqual(r2Config.browser, { binding: "BROWSER" });
    assert.deepEqual(r2Config.durable_objects, {
      bindings: [
        { name: "REALTIME", class_name: "RealtimeHub" },
        { name: "PDF_QUEUE", class_name: "PdfQueue" },
      ],
    });
    assert.equal(r2Config.migrations?.length, 2);

    const kvConfig = buildDeployConfig({
      workerName: "docs",
      d1Name: "yunhe-docs-db",
      d1Id: "a9067e9a-0992-43b2-ba83-f6d8fd387280",
      storage: { type: "kv", id: "0123456789abcdef0123456789abcdef" },
    });
    assert.deepEqual(kvConfig.kv_namespaces, [
      { binding: "KV", id: "0123456789abcdef0123456789abcdef" },
    ]);
    assert.ok(!("r2_buckets" in kvConfig));
    assert.deepEqual(kvConfig.browser, { binding: "BROWSER" });
  }
);

await check("README 本地初始化迁移说明已覆盖幂等迁移与最新架构", () => {
  const readme = readFileSync(join(root, "README.md"), "utf8");
  assert.ok(
    readme.includes("db:migrate:local"),
    "README 应提供 db:migrate:local 一键迁移命令"
  );
  assert.ok(
    readme.includes("schema_migrations"),
    "README 应说明 schema_migrations 幂等追踪机制"
  );
});

console.log("\n数据库迁移与部署配置一致性测试全部通过：" + passed + " 组");
