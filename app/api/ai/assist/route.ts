import { api, body, context, getFile, HttpError, json, mutation, writable } from "@/app/server/store";
import { enforceRateLimit } from "@/app/server/rate-limit";
import { callAi, extractFormula, type AiTask, type AiSettingsRow } from "@/app/server/ai";

export const dynamic = "force-dynamic";

const TASKS = new Set<AiTask>(["polish", "translate", "summarize", "formula"]);

// AI 助手统一代理：服务端保存的 API Key 只在服务端使用；按成员限流，只允许可编辑成员调用。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const fileId = typeof input.fileId === "string" && input.fileId ? input.fileId : null;
    const ctx = fileId ? await context(fileId) : await context();
    if (fileId) await getFile(ctx, fileId);
    writable(ctx);
    const task = typeof input.task === "string" ? input.task : "";
    if (!TASKS.has(task as AiTask)) throw new HttpError(400, "AI 任务类型无效。");
    if (typeof input.text !== "string" || !input.text.trim() || input.text.length > 6000) throw new HttpError(400, "待处理文字须为 1–6000 个字符。");
    const contextText = typeof input.context === "string" && input.context.trim() ? input.context.trim().slice(0, 1500) : "";
    const targetLang: "zh" | "en" = input.targetLang === "en" ? "en" : "zh";
    await enforceRateLimit(ctx.db, "ai:user:" + ctx.user.id, { limit: 30, windowMs: 5 * 60_000, message: "AI 请求过于频繁，请稍后再试。" });
    const settings = await ctx.db
      .prepare("SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_settings WHERE workspace_id = ?")
      .bind(ctx.workspace.id)
      .first<AiSettingsRow>();
    if (!settings) throw new HttpError(400, "当前空间尚未配置 AI 服务，请空间管理员在“AI 设置”中填写 API Key。");
    let result = await callAi(settings, task as AiTask, input.text.trim(), { targetLang, context: contextText });
    if (task === "formula") result = extractFormula(result);
    return json({ task, result });
  });
}
