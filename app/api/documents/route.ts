import {
  activity,
  api,
  body,
  checkParent,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  parentValue,
  uniqueName,
  validName,
  writable,
} from "@/app/server/store";
import {
  DOCUMENT_MIME,
  DOCUMENT_TEMPLATES,
  initialDocument,
  type DocumentTemplate,
} from "@/app/server/documents";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    writable(ctx);
    const name = validName(input.name);
    const parentId = parentValue(input.parentId);
    const template = (
      typeof input.template === "string" ? input.template : "blank"
    ) as DocumentTemplate;
    if (!(DOCUMENT_TEMPLATES as readonly string[]).includes(template))
      throw new HttpError(400, "文档模板无效。");
    await checkParent(ctx, parentId);
    await uniqueName(ctx, name, parentId);
    const id = crypto.randomUUID(),
      now = new Date().toISOString(),
      update = initialDocument(template);
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO files (id,workspace_id,parent_id,name,kind,mime,size,owner_id,trashed,version,created_at,updated_at) VALUES (?,?,?,?,'file',?,?,?,0,1,?,?)"
        )
        .bind(
          id,
          ctx.workspace.id,
          parentId,
          name,
          DOCUMENT_MIME,
          Math.floor(update.length * 0.75),
          ctx.user.id,
          now,
          now
        ),
      ctx.db
        .prepare(
          "INSERT INTO document_updates (file_id,update_id,payload,author_id,created_at) VALUES (?,?,?,?,?)"
        )
        .bind(id, crypto.randomUUID(), update, ctx.user.id, now),
      activity(ctx, "创建了在线文档", name),
    ]);
    return json({ id, name, mime: DOCUMENT_MIME }, 201);
  });
}
