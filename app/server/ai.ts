import { HttpError } from "./store";

export const DEFAULT_AI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_AI_MODEL = "gpt-4o-mini";
export type AiTask = "polish" | "translate" | "summarize" | "formula";
export type AiSettingsRow = { baseUrl: string; model: string; apiKey: string };

export function normalizeAiBaseUrl(value: unknown): string {
  if (value === undefined || value === null || value === "") return DEFAULT_AI_BASE_URL;
  if (typeof value !== "string") throw new HttpError(400, "AI 接口地址无效。");
  const raw = value.trim();
  if (!raw || raw.length > 300) throw new HttpError(400, "AI 接口地址无效。");
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new HttpError(400, "AI 接口地址无效。");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new HttpError(400, "AI 接口地址仅支持 http/https。");
  if (parsed.username || parsed.password) throw new HttpError(400, "AI 接口地址不能包含账号密码。");
  return raw.replace(/\/+$/, "");
}

export function validAiModel(value: unknown): string {
  if (value === undefined || value === null || value === "") return DEFAULT_AI_MODEL;
  if (typeof value !== "string") throw new HttpError(400, "AI 模型名称无效。");
  const model = value.trim();
  if (!model || model.length > 100 || /[\u0000-\u001f\u007f]/.test(model)) throw new HttpError(400, "AI 模型名称无效。");
  return model;
}

export function validAiKey(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "请填写 AI API Key。");
  const key = value.trim();
  if (key.length < 8 || key.length > 500 || /[\s\u0000-\u001f\u007f]/.test(key)) {
    throw new HttpError(400, "AI API Key 格式无效（8–500 个字符，不能包含空白）。");
  }
  return key;
}

// 提示词构造：只做“选中文字润色/翻译/摘要”和“表格公式生成”这四类最轻的任务。
export function aiPrompt(task: AiTask, text: string, options: { targetLang?: "zh" | "en"; context?: string } = {}): { system: string; user: string } {
  let system: string;
  if (task === "polish") {
    system = "你是中文文档编辑助手。请在不改变原意和事实的前提下润色用户提供的文字，使表达更清晰、专业、流畅；保持原文语言；只输出润色后的文字，不要解释，不要加引号或代码块。";
  } else if (task === "translate") {
    system = options.targetLang === "en"
      ? "你是专业翻译。请把用户提供的文字翻译成自然、准确的英文，保留原有段落与换行；只输出译文，不要解释。"
      : "你是专业翻译。请把用户提供的文字翻译成自然、准确的简体中文，保留原有段落与换行；只输出译文，不要解释。";
  } else if (task === "summarize") {
    system = "你是中文文档助手。请简明总结用户提供的文档内容的核心要点，用简体中文分条列出（每条占一行，行首用“- ”），不超过 5 条；只输出摘要正文，不要解释。";
  } else {
    system = "你是在线表格公式助手。表格支持这些函数：SUM/AVERAGE/MAX/MIN/COUNT/COUNTA/COUNTBLANK/PRODUCT/MEDIAN、ROUND/ROUNDUP/ROUNDDOWN/ABS/INT/MOD/SQRT/POWER/SIGN、IF/IFERROR/IFNA/AND/OR/NOT/ISERROR/ISNUMBER/ISTEXT/ISBLANK、SUMIF/COUNTIF/AVERAGEIF/SUMIFS/COUNTIFS/AVERAGEIFS、VLOOKUP/INDEX/MATCH、LEFT/RIGHT/MID/LEN/TRIM/UPPER/LOWER/FIND/VALUE/CONCAT、DATE/YEAR/MONTH/DAY/TODAY。列用 A、B、C 表示，行用 1、2、3 表示，单元格如 A1，区域如 A1:A10，跨工作表如 Sheet2!A1。请根据用户需求与上下文，只输出一条以 = 开头的公式（使用英文逗号分隔参数），不要解释，不要加代码块标记。";
  }
  const user = options.context && options.context.trim() ? text + "\n\n[数据上下文]\n" + options.context.trim() : text;
  return { system, user };
}

export function extractFormula(text: string): string {
  const cleaned = text.replace(/```[a-zA-Z0-9_-]*\n?/g, "").replace(/```/g, "").trim();
  const lines = cleaned.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const formulaLine = lines.find((line) => line.startsWith("="));
  return (formulaLine || lines[0] || "").slice(0, 2000);
}

type ChatCompletionResponse = { choices?: { message?: { content?: unknown } }[] };

export async function callAi(
  settings: AiSettingsRow,
  task: AiTask,
  text: string,
  options: { targetLang?: "zh" | "en"; context?: string } = {},
): Promise<string> {
  const prompt = aiPrompt(task, text, options);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(settings.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + settings.apiKey },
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
      throw new HttpError(502, "AI 服务返回错误（HTTP " + response.status + "），请检查空间 AI 设置。");
    }
    const data = (await response.json().catch(() => null)) as ChatCompletionResponse | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new HttpError(502, "AI 服务未返回有效内容。");
    return content.trim();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && error.name === "AbortError") throw new HttpError(504, "AI 服务响应超时，请稍后重试。");
    throw new HttpError(502, "无法连接 AI 服务，请检查空间 AI 设置或网络。");
  } finally {
    clearTimeout(timer);
  }
}
