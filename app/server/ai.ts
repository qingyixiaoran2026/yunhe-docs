import { env } from "cloudflare:workers";
import { HttpError } from "./store";

export const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_AI_MODEL = "gpt-4o-mini";
export type AiTask = "polish" | "translate" | "summarize" | "formula" | "chat";
export type AiSettingsRow = { baseUrl: string; model: string; apiKey: string };

export function normalizeAiBaseUrl(value: unknown): string {
  if (value === undefined || value === null || value === "")
    return DEFAULT_AI_BASE_URL;
  if (typeof value !== "string") throw new HttpError(400, "AI 接口地址无效。");
  const raw = value.trim();
  if (!raw || raw.length > 300) throw new HttpError(400, "AI 接口地址无效。");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpError(400, "AI 接口地址无效。");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
    throw new HttpError(400, "AI 接口地址仅支持 http/https。");
  if (parsed.username || parsed.password)
    throw new HttpError(400, "AI 接口地址不能包含账号密码。");
  return raw.replace(/\/+$/, "");
}

export function validAiModel(value: unknown): string {
  if (value === undefined || value === null || value === "")
    return DEFAULT_AI_MODEL;
  if (typeof value !== "string") throw new HttpError(400, "AI 模型名称无效。");
  const model = value.trim();
  if (!model || model.length > 100 || /[\u0000-\u001f\u007f]/.test(model))
    throw new HttpError(400, "AI 模型名称无效。");
  return model;
}

export function validAiKey(value: unknown): string {
  if (typeof value !== "string")
    throw new HttpError(400, "请填写 AI API Key。");
  const key = value.trim();
  if (
    key.length < 8 ||
    key.length > 500 ||
    /[\s\u0000-\u001f\u007f]/.test(key)
  ) {
    throw new HttpError(
      400,
      "AI API Key 格式无效（8–500 个字符，不能包含空白）。"
    );
  }
  return key;
}

// 提示词构造：只做“选中文字润色/翻译/摘要”和“表格公式生成”这四类最轻的任务。
export function aiPrompt(
  task: AiTask,
  text: string,
  options: { targetLang?: "zh" | "en"; context?: string } = {}
): { system: string; user: string } {
  let system: string;
  if (task === "polish") {
    system =
      "你是中文文档编辑助手。请在不改变原意和事实的前提下润色用户提供的文字，使表达更清晰、专业、流畅；保持原文语言；只输出润色后的文字，不要解释，不要加引号或代码块。";
  } else if (task === "translate") {
    system =
      options.targetLang === "en"
        ? "你是专业翻译。请把用户提供的文字翻译成自然、准确的英文，保留原有段落与换行；只输出译文，不要解释。"
        : "你是专业翻译。请把用户提供的文字翻译成自然、准确的简体中文，保留原有段落与换行；只输出译文，不要解释。";
  } else if (task === "summarize") {
    system =
      "你是中文文档助手。请简明总结用户提供的文档内容的核心要点，用简体中文分条列出（每条占一行，行首用“- ”），不超过 5 条；只输出摘要正文，不要解释。";
  } else if (task === "chat") {
    system =
      "你是「云合文档」内置的 AI 小助手。请用简洁、友好、可执行的简体中文回答用户关于云合文档和日常办公协作的问题。" +
      "云合文档支持：新建在线文档、在线表格、收集表、思维导图、流程图、智能白板；团队空间用于创建或加入共享空间并邀请成员；" +
      "联系人支持按唯一账号添加好友、私信已读未读和联系 AI 小助手；文档与表格支持历史版本，空间队长可回档或删除单条历史版本；" +
      "AI 设置支持 OpenAI、DeepSeek、通义千问及自定义 OpenAI 兼容服务。不要编造云合文档不存在的功能。";
  } else {
    system =
      "你是在线表格公式助手。表格支持这些函数：SUM/AVERAGE/MAX/MIN/COUNT/COUNTA/COUNTBLANK/PRODUCT/MEDIAN、ROUND/ROUNDUP/ROUNDDOWN/ABS/INT/MOD/SQRT/POWER/SIGN、IF/IFERROR/IFNA/AND/OR/NOT/ISERROR/ISNUMBER/ISTEXT/ISBLANK、SUMIF/COUNTIF/AVERAGEIF/SUMIFS/COUNTIFS/AVERAGEIFS、VLOOKUP/INDEX/MATCH、LEFT/RIGHT/MID/LEN/TRIM/UPPER/LOWER/FIND/VALUE/CONCAT、DATE/YEAR/MONTH/DAY/TODAY。列用 A、B、C 表示，行用 1、2、3 表示，单元格如 A1，区域如 A1:A10，跨工作表如 Sheet2!A1。请根据用户需求与上下文，只输出一条以 = 开头的公式（使用英文逗号分隔参数），不要解释，不要加代码块标记。";
  }
  const user =
    options.context && options.context.trim()
      ? text + "\n\n[数据上下文]\n" + options.context.trim()
      : text;
  return { system, user };
}

export function extractFormula(text: string): string {
  const cleaned = text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, "")
    .replace(/```/g, "")
    .trim();
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const formulaLine = lines.find((line) => line.startsWith("="));
  return (formulaLine || lines[0] || "").slice(0, 2000);
}

type ChatCompletionResponse = {
  choices?: { message?: { content?: unknown } }[];
};

export async function callAi(
  settings: AiSettingsRow,
  task: AiTask,
  text: string,
  options: { targetLang?: "zh" | "en"; context?: string } = {}
): Promise<string> {
  const prompt = aiPrompt(task, text, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(settings.baseUrl + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + settings.apiKey,
      },
      body: JSON.stringify({
        model: settings.model,
        temperature: task === "formula" ? 0.1 : 0.3,
        max_tokens: 1200,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error("AI upstream error", response.status, detail.slice(0, 200));
      throw new HttpError(
        502,
        "AI 服务返回错误（HTTP " + response.status + "），请检查空间 AI 设置。"
      );
    }
    const data = (await response
      .json()
      .catch(() => null)) as ChatCompletionResponse | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim())
      throw new HttpError(502, "AI 服务未返回有效内容。");
    return content.trim();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && error.name === "AbortError")
      throw new HttpError(504, "AI 服务响应超时，请稍后重试。");
    throw new HttpError(502, "无法连接 AI 服务，请检查空间 AI 设置或网络。");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// API Key 加密存储（AES-GCM；口令优先取 Workers 环境变量 AI_KEY_SECRET，
// 未配置时在 app_settings 表自动生成并持久化一个每安装唯一的随机口令）
// ---------------------------------------------------------------------------

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1)
    binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function deriveAiCipherKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(secret)
  );
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export function isEncryptedAiKey(stored: string): boolean {
  return stored.startsWith("enc:v1:");
}

export async function encryptWithSecret(
  secret: string,
  plain: string
): Promise<string> {
  const key = await deriveAiCipherKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain)
  );
  return "enc:v1:" + toBase64(iv) + ":" + toBase64(new Uint8Array(cipher));
}

export async function decryptWithSecret(
  secret: string,
  stored: string
): Promise<string> {
  if (!isEncryptedAiKey(stored)) return stored;
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== "enc" || parts[1] !== "v1")
    throw new HttpError(500, "AI API Key 数据格式无效，请重新保存 AI 设置。");
  try {
    const key = await deriveAiCipherKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(parts[2]) },
      key,
      fromBase64(parts[3])
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new HttpError(
      500,
      "AI API Key 解密失败，请空间管理员重新保存 AI 设置。"
    );
  }
}

export async function resolveAiSecret(db: D1Database): Promise<string> {
  const fromEnv = (env as unknown as { AI_KEY_SECRET?: string }).AI_KEY_SECRET;
  if (typeof fromEnv === "string" && fromEnv.trim()) return fromEnv.trim();
  const row = await db
    .prepare(
      "SELECT value FROM app_settings WHERE key = 'ai_key_secret' LIMIT 1"
    )
    .first<{ value: string }>();
  if (row?.value) return row.value;
  const generated = toBase64(crypto.getRandomValues(new Uint8Array(32)));
  await db
    .prepare(
      "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('ai_key_secret', ?, ?)"
    )
    .bind(generated, new Date().toISOString())
    .run();
  const stored = await db
    .prepare(
      "SELECT value FROM app_settings WHERE key = 'ai_key_secret' LIMIT 1"
    )
    .first<{ value: string }>();
  return stored?.value || generated;
}

export async function encryptAiKey(
  db: D1Database,
  plain: string
): Promise<string> {
  return encryptWithSecret(await resolveAiSecret(db), plain);
}

export async function decryptAiKey(
  db: D1Database,
  stored: string
): Promise<string> {
  if (!isEncryptedAiKey(stored)) return stored;
  return decryptWithSecret(await resolveAiSecret(db), stored);
}

// ---------------------------------------------------------------------------
// 流式输出：OpenAI 兼容接口 stream=true 的 SSE 响应逐段转成纯文本流
// ---------------------------------------------------------------------------

function parseSseChunk(chunk: string): string | "done" | null {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    if (payload === "[DONE]") return "done";
    try {
      const parsed = JSON.parse(payload) as {
        choices?: {
          delta?: { content?: unknown };
          message?: { content?: unknown };
        }[];
      };
      const piece =
        parsed.choices?.[0]?.delta?.content ??
        parsed.choices?.[0]?.message?.content;
      if (typeof piece === "string" && piece) return piece;
    } catch {
      // 忽略无法解析的单个事件
    }
  }
  return null;
}

export async function openAiStream(
  settings: AiSettingsRow,
  task: AiTask,
  text: string,
  options: { targetLang?: "zh" | "en"; context?: string } = {},
  onFinish?: (ok: boolean, errorCode?: string) => Promise<void> | void
): Promise<ReadableStream<Uint8Array>> {
  const prompt = aiPrompt(task, text, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  let response: Response;
  try {
    response = await fetch(settings.baseUrl + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + settings.apiKey,
      },
      body: JSON.stringify({
        model: settings.model,
        temperature: 0.3,
        max_tokens: 1200,
        stream: true,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (error instanceof Error && error.name === "AbortError")
      throw new HttpError(504, "AI 服务响应超时，请稍后重试。");
    throw new HttpError(502, "无法连接 AI 服务，请检查空间 AI 设置或网络。");
  }
  if (!response.ok || !response.body) {
    clearTimeout(timer);
    const detail = await response.text().catch(() => "");
    console.error(
      "AI upstream stream error",
      response.status,
      detail.slice(0, 200)
    );
    throw new HttpError(
      502,
      "AI 服务返回错误（HTTP " + response.status + "），请检查空间 AI 设置。"
    );
  }
  const contentType = (
    response.headers.get("content-type") || ""
  ).toLowerCase();
  if (!contentType.includes("text/event-stream")) {
    // 个别兼容服务忽略 stream 参数，直接返回完整 JSON
    const data = (await response
      .json()
      .catch(() => null)) as ChatCompletionResponse | null;
    clearTimeout(timer);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      throw new HttpError(502, "AI 服务未返回有效内容。");
    }
    const bytes = new TextEncoder().encode(content.trim());
    return new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(bytes);
        streamController.close();
        void onFinish?.(true);
      },
    });
  }
  const reader = response.body.getReader();
  let reported = false;
  const report = async (ok: boolean, errorCode?: string) => {
    if (reported) return;
    reported = true;
    clearTimeout(timer);
    await onFinish?.(ok, errorCode);
  };
  return new ReadableStream<Uint8Array>({
    async start(streamController) {
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      let buffer = "";
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index: number;
          while ((index = buffer.indexOf("\n\n")) >= 0) {
            const chunk = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const piece = parseSseChunk(chunk);
            if (piece === "done") {
              await reader.cancel().catch(() => undefined);
              streamController.close();
              await report(true);
              return;
            }
            if (piece) streamController.enqueue(encoder.encode(piece));
          }
        }
        const tail = parseSseChunk(buffer.trim());
        if (tail && tail !== "done")
          streamController.enqueue(encoder.encode(tail));
        streamController.close();
        await report(true);
      } catch (error) {
        const aborted = error instanceof Error && error.name === "AbortError";
        try {
          streamController.error(
            aborted ? new Error("AI 流式响应超时") : error
          );
        } catch {
          /* ignore */
        }
        await report(false, aborted ? "timeout" : "stream");
      }
    },
    cancel() {
      clearTimeout(timer);
      void reader.cancel().catch(() => undefined);
    },
  });
}
