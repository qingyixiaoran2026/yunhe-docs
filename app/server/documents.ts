import * as Y from "yjs";
import { context, getFile, HttpError, type Context } from "./store";

export const DOCUMENT_MIME = "application/vnd.yunhe.document";
export const UPDATE_LIMIT = 128 * 1024;
export async function documentContext(id: string) {
  const ctx = await context(id);
  const file = await getFile(ctx, id);
  if (file.mime !== DOCUMENT_MIME || file.kind !== "file") throw new HttpError(400, "此文件不是在线文档。");
  return { ctx, file };
}
export async function updateBody(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json") || !request.body) throw new HttpError(400, "请提交有效的文档更新。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const part = await reader.read(); if (part.done) break;
    size += part.value.byteLength;
    if (size > 180_000) { await reader.cancel(); throw new HttpError(413, "单次内容过大，请分段粘贴。"); }
    chunks.push(part.value);
  }
  const data = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  try { const value = JSON.parse(new TextDecoder().decode(data)); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value as Record<string, unknown>; }
  catch { throw new HttpError(400, "文档更新格式无效。"); }
}
export function decodeUpdate(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 174_764 || value.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new HttpError(400, "更新编码无效。");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0)); } catch { throw new HttpError(400, "更新编码无效。"); }
  if (bytes.byteLength > UPDATE_LIMIT) throw new HttpError(413, "单次内容过大，请分段粘贴。");
  try { Y.decodeUpdate(bytes); } catch { throw new HttpError(400, "文档更新无法解析。"); }
  return bytes;
}
export function encodeUpdate(bytes: Uint8Array) {
  let value = ""; for (const byte of bytes) value += String.fromCharCode(byte); return btoa(value);
}
export function initialDocument(template: "blank" | "meeting" | "plan" | "weekly" | "okr" | "review") {
  const doc = new Y.Doc();
  const block = (text: string, heading = false) => {
    const node = new Y.XmlElement(heading ? "heading" : "paragraph");
    if (heading) node.setAttribute("level", 2 as unknown as string);
    if (text) { const t = new Y.XmlText(); t.insert(0, text); node.insert(0, [t]); }
    return node;
  };
  const content = template === "meeting" ? [block("会议信息", true), block("日期：　　参与人："), block("讨论议题", true), block("在这里记录本次会议要讨论的问题。"), block("关键结论", true), block("记录已经达成一致的决定。"), block("下一步行动", true), block("任务 / 负责人 / 截止日期")]
    : template === "plan" ? [block("项目目标", true), block("用一句话说明我们要解决的问题，以及成功的标准。"), block("里程碑", true), block("阶段一：调研与方案"), block("阶段二：执行与交付"), block("阶段三：验收与复盘"), block("团队分工", true), block("负责人：　　协作成员："), block("风险与待确认事项", true), block("记录需要提前解决的依赖和问题。")]
    : template === "weekly" ? [block("本周周报", true), block("日期：　　姓名："), block("本周完成", true), block("1. "), block("进行中", true), block("1. "), block("风险与阻塞", true), block("记录需要协调或延期的事项。"), block("下周计划", true), block("1. ")]
    : template === "okr" ? [block("目标 O", true), block("用一句话描述本周期最重要的目标。"), block("关键结果 KR", true), block("KR1：可衡量的结果"), block("KR2：可衡量的结果"), block("KR3：可衡量的结果"), block("行动与负责人", true), block("行动项 / 负责人 / 截止日期"), block("复盘", true), block("周期结束后记录进展与调整。")]
    : template === "review" ? [block("项目复盘", true), block("项目：　　时间：　　参与人："), block("背景与目标", true), block("当初要解决的问题与预期结果。"), block("实际结果", true), block("用数据说明完成情况与偏差。"), block("做得好的", true), block("1. "), block("待改进的", true), block("1. "), block("后续行动", true), block("行动项 / 负责人 / 截止日期")]
    : [block("")];
  doc.getXmlFragment("default").insert(0, content);
  const update = encodeUpdate(Y.encodeStateAsUpdate(doc)); doc.destroy(); return update;
}
export async function presence(ctx: Context, id: string) {
  const cutoff = new Date(Date.now() - 30_000).toISOString();
  const result = await ctx.db.prepare("SELECT userId, name, lastSeen, clientCount, selectionFrom, selectionTo FROM (SELECT p.user_id AS userId, u.name AS name, p.last_seen AS lastSeen, COUNT(*) OVER (PARTITION BY p.user_id) AS clientCount, p.selection_from AS selectionFrom, p.selection_to AS selectionTo, ROW_NUMBER() OVER (PARTITION BY p.user_id ORDER BY p.last_seen DESC) AS rowNumber FROM document_presence p JOIN users u ON u.id = p.user_id LEFT JOIN memberships m ON m.user_id = p.user_id AND m.workspace_id = ? WHERE p.file_id = ? AND p.last_seen > ? AND (m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM shared_file_access a WHERE a.file_id = p.file_id AND a.user_id = p.user_id AND (a.expires_at IS NULL OR a.expires_at > ?)))) WHERE rowNumber = 1 ORDER BY lastSeen DESC LIMIT 30").bind(ctx.workspace.id, id, cutoff, cutoff).all();
  return result.results;
}
export async function documentText(ctx: Context, id: string) {
  const doc = new Y.Doc(); let cursor = 0;
  try {
    while (true) {
      const rows = await ctx.db.prepare("SELECT seq, payload FROM document_updates WHERE file_id = ? AND seq > ? ORDER BY seq LIMIT 100").bind(id, cursor).all<{seq: number; payload: string}>();
      for (const row of rows.results) { Y.applyUpdate(doc, decodeUpdate(row.payload)); cursor = row.seq; }
      if (rows.results.length < 100) break;
    }
    const render = (node: Y.XmlElement | Y.XmlText | Y.XmlHook): string => {
      if (node instanceof Y.XmlText) return node.toDelta().map((d: {insert: unknown}) => typeof d.insert === "string" ? d.insert : "").join("");
      if (node instanceof Y.XmlElement) return node.toArray().map(render).join("") + (node.nodeName === "hardBreak" ? "\n" : ["paragraph", "heading", "listItem", "blockquote"].includes(node.nodeName) ? "\n" : "");
      return "";
    };
    return doc.getXmlFragment("default").toArray().map(render).join("");
  } finally { doc.destroy(); }
}
export const IMPORT_BODY_LIMIT = 200_000;
export async function importBody(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json") || !request.body) throw new HttpError(400, "请提交有效的导入内容。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const part = await reader.read(); if (part.done) break;
    size += part.value.byteLength;
    if (size > IMPORT_BODY_LIMIT) { await reader.cancel(); throw new HttpError(413, "导入内容过大，请先在 Word 中拆分文档。"); }
    chunks.push(part.value);
  }
  const data = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  try { const value = JSON.parse(new TextDecoder().decode(data)); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value as Record<string, unknown>; }
  catch { throw new HttpError(400, "导入内容格式无效。"); }
}
export const VERSION_BODY_LIMIT = 180_000;
export async function versionBody(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json") || !request.body) throw new HttpError(400, "请提交有效的版本内容。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const part = await reader.read(); if (part.done) break;
    size += part.value.byteLength;
    if (size > VERSION_BODY_LIMIT) { await reader.cancel(); throw new HttpError(413, "版本内容过大，请分段保存。"); }
    chunks.push(part.value);
  }
  const data = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  try { const value = JSON.parse(new TextDecoder().decode(data)); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); return value as Record<string, unknown>; }
  catch { throw new HttpError(400, "版本内容格式无效。"); }
}
