import { activity, api, body, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";

export const dynamic = "force-dynamic";

// 按文档开关 AI 助手：任何有编辑权限的成员可查看和切换，关闭后该文档所有成员都不再能调用 AI。
export async function GET(_request: Request, route: { params: Promise<{ id: string }> }) {
  return api(async () => {
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    return json({ disabled: Boolean(file.ai_disabled), canManage: ctx.workspace.role !== "viewer" });
  });
}

export async function PUT(request: Request, route: { params: Promise<{ id: string }> }) {
  return api(async () => {
    mutation(request);
    const { id } = await route.params;
    const ctx = await context(id);
    const file = await getFile(ctx, id);
    writable(ctx);
    const input = await body(request);
    if (typeof input.disabled !== "boolean") throw new HttpError(400, "请提供有效的 AI 开关状态。");
    await ctx.db.batch([
      ctx.db.prepare("UPDATE files SET ai_disabled = ?, updated_at = ? WHERE id = ?").bind(input.disabled ? 1 : 0, new Date().toISOString(), id),
      activity(ctx, input.disabled ? "关闭了文档 AI 助手" : "开启了文档 AI 助手", file.name),
    ]);
    return json({ disabled: input.disabled });
  });
}
