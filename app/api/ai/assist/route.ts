import {
  api,
  body,
  context,
  getFile,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  writable,
} from "@/app/server/store";
import { enforceRateLimit } from "@/app/server/rate-limit";
import {
  callAi,
  decryptAiKey,
  extractFormula,
  openAiStream,
  type AiTask,
  type AiSettingsRow,
} from "@/app/server/ai";

export const dynamic = "force-dynamic";

const TASKS = new Set<AiTask>(["polish", "translate", "summarize", "formula"]);

// AI 助手统一代理：服务端保存的 API Key 只在服务端使用；按成员限流，只允许可编辑成员调用。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const fileId =
      typeof input.fileId === "string" && input.fileId ? input.fileId : null;
    const ctx = fileId
      ? await context(fileId)
      : await context(undefined, optionalSpaceId(input.spaceId));
    const file = fileId ? await getFile(ctx, fileId) : null;
    writable(ctx);
    // 按文档开关：被管理员/编辑者关闭 AI 助手的文档拒绝调用。
    if (file && file.ai_disabled)
      throw new HttpError(
        403,
        "该文档已关闭 AI 助手，可在文档的 AI 面板中重新开启。"
      );
    const task = typeof input.task === "string" ? input.task : "";
    if (!TASKS.has(task as AiTask))
      throw new HttpError(400, "AI 任务类型无效。");
    if (
      typeof input.text !== "string" ||
      !input.text.trim() ||
      input.text.length > 6000
    )
      throw new HttpError(400, "待处理文字须为 1–6000 个字符。");
    const inputText = input.text.trim();
    const inputChars = inputText.length;
    const contextText =
      typeof input.context === "string" && input.context.trim()
        ? input.context.trim().slice(0, 1500)
        : "";
    const targetLang: "zh" | "en" = input.targetLang === "en" ? "en" : "zh";
    const streamRequested = input.stream === true && task !== "formula";
    await enforceRateLimit(ctx.db, "ai:user:" + ctx.user.id, {
      limit: 30,
      windowMs: 5 * 60_000,
      message: "AI 请求过于频繁，请稍后再试。",
    });
    const stored = await ctx.db
      .prepare(
        "SELECT base_url AS baseUrl, model, api_key AS apiKey FROM ai_settings WHERE workspace_id = ?"
      )
      .bind(ctx.workspace.id)
      .first<AiSettingsRow>();
    if (!stored)
      throw new HttpError(
        400,
        "当前空间尚未配置 AI 服务，请空间管理员在“AI 设置”中填写 API Key。"
      );
    const settings: AiSettingsRow = {
      ...stored,
      apiKey: await decryptAiKey(ctx.db, stored.apiKey),
    };
    const startedAt = Date.now();
    const recordUsage = async (
      ok: boolean,
      errorCode: string | null,
      durationMs: number
    ) => {
      try {
        await ctx.db
          .prepare(
            "INSERT INTO ai_usage (id, workspace_id, user_id, file_id, task, model, chars, ok, error_code, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
          .bind(
            crypto.randomUUID(),
            ctx.workspace.id,
            ctx.user.id,
            fileId,
            task,
            settings.model,
            inputChars,
            ok ? 1 : 0,
            errorCode,
            durationMs,
            new Date().toISOString()
          )
          .run();
      } catch (error) {
        console.error(
          "record ai usage failed",
          error instanceof Error ? error.message : "unknown"
        );
      }
    };
    if (streamRequested) {
      let streamStarted = false;
      try {
        const stream = await openAiStream(
          settings,
          task as AiTask,
          inputText,
          { targetLang, context: contextText },
          async (ok, errorCode) => {
            await recordUsage(ok, errorCode ?? null, Date.now() - startedAt);
          }
        );
        streamStarted = true;
        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (error) {
        if (!streamStarted)
          await recordUsage(
            false,
            error instanceof HttpError ? String(error.status) : "error",
            Date.now() - startedAt
          );
        throw error;
      }
    }
    try {
      const raw = await callAi(settings, task as AiTask, inputText, {
        targetLang,
        context: contextText,
      });
      const result = task === "formula" ? extractFormula(raw) : raw;
      await recordUsage(true, null, Date.now() - startedAt);
      return json({ task, result });
    } catch (error) {
      await recordUsage(
        false,
        error instanceof HttpError ? String(error.status) : "error",
        Date.now() - startedAt
      );
      throw error;
    }
  });
}
