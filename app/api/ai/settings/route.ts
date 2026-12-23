import { api, body, context, HttpError, json, mutation, owner } from "@/app/server/store";
import { normalizeAiBaseUrl, validAiKey, validAiModel } from "@/app/server/ai";

export const dynamic = "force-dynamic";

// 空间级 AI 配置：任何成员可读取“是否已配置/模型/地址”，但永远不回传 API Key 明文。
export async function GET() {
  return api(async () => {
    const ctx = await context();
    const row = await ctx.db
      .prepare("SELECT base_url AS baseUrl, model, updated_at AS updatedAt FROM ai_settings WHERE workspace_id = ?")
      .bind(ctx.workspace.id)
      .first<{ baseUrl: string; model: string; updatedAt: string }>();
    return json({
      configured: Boolean(row),
      baseUrl: row?.baseUrl ?? "",
      model: row?.model ?? "",
      updatedAt: row?.updatedAt ?? null,
      role: ctx.workspace.role,
      canManage: ctx.workspace.role === "owner",
    });
  });
}

export async function PUT(request: Request) {
  return api(async () => {
    mutation(request);
    const ctx = await context();
    owner(ctx);
    const input = await body(request);
    if (input.clear === true) {
      await ctx.db.prepare("DELETE FROM ai_settings WHERE workspace_id = ?").bind(ctx.workspace.id).run();
      return json({ configured: false });
    }
    const baseUrl = normalizeAiBaseUrl(input.baseUrl);
    const model = validAiModel(input.model);
    const existing = await ctx.db.prepare("SELECT api_key AS apiKey FROM ai_settings WHERE workspace_id = ?").bind(ctx.workspace.id).first<{ apiKey: string }>();
    let apiKey: string;
    if (input.apiKey === undefined || input.apiKey === null || input.apiKey === "") {
      if (!existing) throw new HttpError(400, "首次配置需要填写 AI API Key。");
      apiKey = existing.apiKey;
    } else {
      apiKey = validAiKey(input.apiKey);
    }
    const now = new Date().toISOString();
    await ctx.db
      .prepare("INSERT INTO ai_settings (workspace_id, base_url, model, api_key, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET base_url = excluded.base_url, model = excluded.model, api_key = excluded.api_key, updated_at = excluded.updated_at")
      .bind(ctx.workspace.id, baseUrl, model, apiKey, now)
      .run();
    return json({ configured: true, baseUrl, model, updatedAt: now });
  });
}
