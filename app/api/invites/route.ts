import {
  activity,
  api,
  body,
  context,
  hash,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
} from "@/app/server/store";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    const role = input.role ?? "editor";
    if (role !== "editor" && role !== "viewer")
      throw new HttpError(400, "邀请权限只能是编辑者或查看者。");
    const token = `${crypto.randomUUID().replaceAll("-", "")}${crypto
      .randomUUID()
      .replaceAll("-", "")}`;
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000
    ).toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO invites (token_hash, workspace_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(
          await hash(token),
          ctx.workspace.id,
          role,
          ctx.user.id,
          createdAt,
          expiresAt
        ),
      activity(
        ctx,
        "创建了邀请链接",
        role === "editor" ? "编辑者 · 7 天内有效" : "查看者 · 7 天内有效"
      ),
    ]);
    return json({ token, expiresAt, role }, 201);
  });
}
