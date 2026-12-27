import {
  activity,
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
} from "@/app/server/store";
import {
  encryptAiKey,
  isEncryptedAiKey,
  normalizeAiBaseUrl,
  validAiKey,
  validAiModel,
} from "@/app/server/ai";

export const dynamic = "force-dynamic";

// 空间级 AI 配置：任何成员可读取“是否已配置/模型/地址”，但永远不回传 API Key 明文。
export async function GET(request: Request) {
  return api(async () => {
    const ctx = await context(
      undefined,
      optionalSpaceId(new URL(request.url).searchParams.get("spaceId"))
    );
    const row = await ctx.db
      .prepare(
        "SELECT base_url AS baseUrl, model, updated_at AS updatedAt FROM ai_settings WHERE workspace_id = ?"
      )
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
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    if (input.clear === true) {
      await ctx.db.batch([
        ctx.db
          .prepare("DELETE FROM ai_settings WHERE workspace_id = ?")
          .bind(ctx.workspace.id),
        activity(ctx, "清除了 AI 设置", ctx.workspace.name),
      ]);
      return json({ configured: false });
    }
    const baseUrl = normalizeAiBaseUrl(input.baseUrl);
    const model = validAiModel(input.model);
    const existing = await ctx.db
      .prepare(
        "SELECT api_key AS apiKey FROM ai_settings WHERE workspace_id = ?"
      )
      .bind(ctx.workspace.id)
      .first<{ apiKey: string }>();
    // API Key 落库前统一用 AES-GCM 加密（兼容旧版明文记录，保存时顺手升级）。
    let storedKey: string;
    if (
      input.apiKey === undefined ||
      input.apiKey === null ||
      input.apiKey === ""
    ) {
      if (!existing) throw new HttpError(400, "首次配置需要填写 AI API Key。");
      storedKey = isEncryptedAiKey(existing.apiKey)
        ? existing.apiKey
        : await encryptAiKey(ctx.db, existing.apiKey);
    } else {
      storedKey = await encryptAiKey(ctx.db, validAiKey(input.apiKey));
    }
    const now = new Date().toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO ai_settings (workspace_id, base_url, model, api_key, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET base_url = excluded.base_url, model = excluded.model, api_key = excluded.api_key, updated_at = excluded.updated_at"
        )
        .bind(ctx.workspace.id, baseUrl, model, storedKey, now),
      activity(ctx, "更新了 AI 设置", model),
    ]);
    return json({
      configured: true,
      baseUrl,
      model,
      updatedAt: now,
      keyEncrypted: true,
    });
  });
}
