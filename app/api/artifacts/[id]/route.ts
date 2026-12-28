import {
  api,
  bodyWithLimit,
  context,
  getFile,
  HttpError,
  json,
  mutation,
  RouteParams,
  writable,
} from "@/app/server/store";
import {
  artifactTypeFromMime,
  normalizeArtifactContent,
} from "@/app/server/artifacts";

export const dynamic = "force-dynamic";
const CONTENT_LIMIT = 600_000;

async function artifactContext(id: string) {
  const ctx = await context(id);
  const file = await getFile(ctx, id);
  const type = artifactTypeFromMime(file.mime);
  if (!type || file.kind !== "file")
    throw new HttpError(404, "这个在线内容不存在或你没有访问权限。");
  return { ctx, file, type };
}

export async function GET(_request: Request, route: RouteParams) {
  return api(async () => {
    const { id } = await route.params;
    const { ctx, file, type } = await artifactContext(id);
    if (!file.object_key) throw new HttpError(404, "内容存储暂不可用。");
    const object = await ctx.bucket.get(file.object_key);
    if (!object) throw new HttpError(404, "内容存储暂不可用。");
    let content: unknown;
    try {
      content = JSON.parse(
        new TextDecoder().decode(await object.arrayBuffer())
      );
    } catch {
      throw new HttpError(500, "内容文件已损坏，无法读取。");
    }
    return json({
      artifact: {
        id: file.id,
        name: file.name,
        type,
        content: normalizeArtifactContent(type, content),
        version: file.version,
        updatedAt: file.updated_at,
        canEdit: ctx.workspace.role !== "viewer",
      },
    });
  });
}

export async function PUT(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const { ctx, file, type } = await artifactContext(id);
    writable(ctx);
    const input = await bodyWithLimit(request, CONTENT_LIMIT);
    const content = normalizeArtifactContent(type, input.content);
    const key =
      file.object_key || ctx.workspace.id + "/artifacts/" + file.id + ".json";
    const bytes = new TextEncoder().encode(JSON.stringify(content));
    if (bytes.byteLength > CONTENT_LIMIT)
      throw new HttpError(413, "内容过大，请精简后再保存。");
    await ctx.bucket.put(key, bytes, {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    const now = new Date().toISOString();
    const result = await ctx.db
      .prepare(
        "UPDATE files SET object_key = ?, size = ?, version = version + 1, updated_at = ? WHERE id = ? AND workspace_id = ?"
      )
      .bind(key, bytes.byteLength, now, id, ctx.workspace.id)
      .run();
    if (!result.meta.changes)
      throw new HttpError(404, "内容不存在或已经删除。");
    return json({ version: file.version + 1, updatedAt: now, content });
  });
}

// 收集表填写提交：空间内所有成员（含只读成员）均可提交回复，由服务端校验必填并写入真实提交人姓名。
export async function POST(request: Request, route: RouteParams) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const { ctx, file, type } = await artifactContext(id);
    if (type !== "form")
      throw new HttpError(400, "只有在线收集表支持提交回复。");
    if (!file.object_key) throw new HttpError(404, "内容存储暂不可用。");
    const object = await ctx.bucket.get(file.object_key);
    if (!object) throw new HttpError(404, "内容存储暂不可用。");
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(await object.arrayBuffer()));
    } catch {
      throw new HttpError(500, "内容文件已损坏，无法读取。");
    }
    const current = normalizeArtifactContent("form", raw);
    if (!("fields" in current))
      throw new HttpError(500, "收集表结构无效。");
    const input = await bodyWithLimit(request, 100_000);
    const rawAnswers =
      input.answers && typeof input.answers === "object"
        ? (input.answers as Record<string, unknown>)
        : {};
    const answers: Record<string, string> = {};
    for (const field of current.fields) {
      const value = rawAnswers[field.id];
      const text = Array.isArray(value)
        ? value.map((item) => String(item ?? "").trim()).filter(Boolean).join("、")
        : String(value ?? "").trim();
      if (field.required && !text) {
        throw new HttpError(400, "请先填写必填项：" + field.label);
      }
      answers[field.id] = text;
    }
    const now = new Date().toISOString();
    const next = normalizeArtifactContent("form", {
      ...current,
      responses: [
        ...current.responses,
        {
          id: "r_" + crypto.randomUUID().slice(0, 12),
          submittedAt: now,
          by: ctx.user.name || "空间成员",
          answers,
        },
      ],
    });
    const bytes = new TextEncoder().encode(JSON.stringify(next));
    if (bytes.byteLength > CONTENT_LIMIT)
      throw new HttpError(413, "收集表回复总量已达上限。");
    await ctx.bucket.put(file.object_key, bytes, {
      httpMetadata: { contentType: "application/json; charset=utf-8" },
    });
    const result = await ctx.db
      .prepare(
        "UPDATE files SET size = ?, version = version + 1, updated_at = ? WHERE id = ? AND workspace_id = ?"
      )
      .bind(bytes.byteLength, now, id, ctx.workspace.id)
      .run();
    if (!result.meta.changes)
      throw new HttpError(404, "内容不存在或已经删除。");
    return json({ version: file.version + 1, updatedAt: now, content: next }, 201);
  });
}
