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
  artifactMime,
  artifactType,
  initialArtifactContent,
} from "@/app/server/artifacts";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    writable(ctx);
    const type = artifactType(input.type);
    if (!type) throw new HttpError(400, "这种新建类型暂不支持。");
    const name = validName(input.name);
    const parentId = parentValue(input.parentId);
    const template =
      typeof input.template === "string"
        ? input.template.slice(0, 40)
        : "blank";
    await checkParent(ctx, parentId);
    await uniqueName(ctx, name, parentId);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const content = initialArtifactContent(type, template);
    const key = ctx.workspace.id + "/artifacts/" + id + ".json";
    const bytes = new TextEncoder().encode(JSON.stringify(content));
    await ctx.bucket.put(key, bytes, {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    const label =
      type === "form"
        ? "收集表"
        : type === "mindmap"
        ? "思维导图"
        : type === "flowchart"
        ? "流程图"
        : "白板";
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO files (id, workspace_id, parent_id, name, kind, mime, size, object_key, owner_id, trashed, version, created_at, updated_at) VALUES (?, ?, ?, ?, 'file', ?, ?, ?, ?, 0, 1, ?, ?)"
        )
        .bind(
          id,
          ctx.workspace.id,
          parentId,
          name,
          artifactMime(type),
          bytes.byteLength,
          key,
          ctx.user.id,
          now,
          now
        ),
      activity(ctx, "新建了在线" + label, name),
    ]);
    return json({ id, name, type, mime: artifactMime(type), content }, 201);
  });
}
