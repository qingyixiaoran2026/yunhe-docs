DELETE FROM notifications WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM document_images WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM document_versions WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM document_updates WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM document_presence WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM comments WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM stars WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM file_grants WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM shared_file_access WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM share_links WHERE file_id IN (
  SELECT id FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0'
);
--> statement-breakpoint
DELETE FROM files WHERE name = '欢迎使用云合.md' AND id LIKE 'ws_%_doc_0';
