import {
  activity,
  api,
  body,
  checkParent,
  context,
  json,
  mutation,
  optionalSpaceId,
  parentValue,
  uniqueName,
  validName,
  writable,
} from "@/app/server/store";
import {
  SHEET_DEFAULT_COLS,
  SHEET_DEFAULT_ROWS,
  SHEET_MIME,
  sheetTemplateCells,
  validSheetTemplate,
} from "@/app/server/sheets";
import { ensurePages } from "@/app/server/sheet-pages";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    writable(ctx);
    const name = validName(input.name);
    const parentId = parentValue(input.parentId);
    const template = validSheetTemplate(input.template);
    await checkParent(ctx, parentId);
    await uniqueName(ctx, name, parentId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO files (id, workspace_id, parent_id, name, kind, mime, size, owner_id, trashed, version, created_at, updated_at) VALUES (?, ?, ?, ?, 'file', ?, 0, ?, 0, 1, ?, ?)"
        )
        .bind(
          id,
          ctx.workspace.id,
          parentId,
          name,
          SHEET_MIME,
          ctx.user.id,
          now,
          now
        ),
      ctx.db
        .prepare(
          "INSERT INTO sheets (file_id, cols, rows, updated_at) VALUES (?, ?, ?, ?)"
        )
        .bind(id, SHEET_DEFAULT_COLS, SHEET_DEFAULT_ROWS, now),
      activity(ctx, "新建了在线表格", name),
    ]);
    const templateCells = sheetTemplateCells(template);
    if (templateCells.length) {
      await ensurePages(ctx.db, id, SHEET_DEFAULT_COLS, SHEET_DEFAULT_ROWS);
      const cellStatements = templateCells.map((cell) =>
        ctx.db
          .prepare(
            "INSERT INTO sheet_cells (file_id, cell, value, bold, background, align, updated_at, rev) VALUES (?, ?, ?, ?, ?, 'left', ?, 1) ON CONFLICT(file_id, cell) DO UPDATE SET value = excluded.value, bold = excluded.bold, background = excluded.background, updated_at = excluded.updated_at"
          )
          .bind(
            id,
            cell.cell,
            cell.value,
            cell.bold ? 1 : 0,
            cell.background || null,
            now
          )
      );
      await ctx.db.batch(cellStatements);
    }
    return json(
      {
        id,
        name,
        mime: SHEET_MIME,
        cols: SHEET_DEFAULT_COLS,
        rows: SHEET_DEFAULT_ROWS,
      },
      201
    );
  });
}
