// 永久删除文件/文件夹前必须先清理的全部子表（按 file_id 关联），
// 避免在本地 D1 同一事务中触发 SQLite 外键 ON DELETE CASCADE 导致 SQLITE_CANTOPEN，
// 同时确保无外键约束的附属记录（如 notifications、pdf_jobs）一并清除。
export const FILE_DELETE_CHILD_TABLES = [
  "notifications",
  "document_images",
  "document_versions",
  "document_updates",
  "document_presence",
  "comments",
  "stars",
  "file_grants",
  "shared_file_access",
  "share_links",
  "sheet_merges",
  "sheet_versions",
  "sheet_presence",
  "sheet_cells",
  "sheet_pages",
  "sheets",
  "pdf_jobs",
] as const;
