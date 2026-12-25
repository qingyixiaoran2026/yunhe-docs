// 附件全文提取：纯文本/代码/Markdown/HTML/JSON/CSV、DOCX（内置 ZIP 解析）与基础 PDF 文本。
// 提取结果写入 files.extracted_text，供 /api/search 做附件全文检索。
const MAX_TEXT_CHARS = 100_000;
const MAX_SOURCE_BYTES = 6 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  "txt", "text", "md", "markdown", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "ini", "conf", "log",
  "html", "htm", "css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "py", "java", "kt", "c", "h",
  "cpp", "hpp", "cs", "go", "rs", "rb", "php", "swift", "sql", "sh", "bash", "zsh", "ps1", "bat", "env", "toml",
]);

export type ExtractKind = "text" | "html" | "docx" | "pdf";

export function extractKindFor(mime: string, name: string): ExtractKind | null {
  const lowerMime = (mime || "").toLowerCase();
  const extension = (name || "").toLowerCase().split(".").pop() || "";
  if (lowerMime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || extension === "docx") return "docx";
  if (lowerMime === "application/pdf" || extension === "pdf") return "pdf";
  if (lowerMime === "text/html" || lowerMime === "application/xhtml+xml" || extension === "html" || extension === "htm") return "html";
  if (lowerMime.startsWith("text/") || /^application\/(json|xml|javascript|x-yaml|yaml|toml|x-sh)$/.test(lowerMime) || TEXT_EXTENSIONS.has(extension)) return "text";
  return null;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|section|article|blockquote|pre|table)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function looksBinary(text: string): boolean {
  if (!text) return false;
  const sample = text.slice(0, 4096);
  let control = 0;
  for (let index = 0; index < sample.length; index += 1) {
    const code = sample.charCodeAt(index);
    if (code === 0) return true;
    if (code < 9 || (code > 13 && code < 32)) control += 1;
  }
  return control / sample.length > 0.05;
}

function readUint16(view: DataView, offset: number): number { return view.getUint16(offset, true); }
function readUint32(view: DataView, offset: number): number { return view.getUint32(offset, true); }

async function inflateRaw(data: Uint8Array, format: "deflate-raw" | "deflate"): Promise<Uint8Array | null> {
  try {
    const source = new Response(data.slice().buffer).body;
    if (!source) return null;
    const stream = source.pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

async function unzipEntry(bytes: Uint8Array, targetName: string): Promise<Uint8Array | null> {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const minOffset = Math.max(0, bytes.length - 65_557);
  for (let offset = bytes.length - 22; offset >= minOffset; offset -= 1) {
    if (readUint32(view, offset) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) return null;
  const totalEntries = readUint16(view, eocd + 10);
  let cdOffset = readUint32(view, eocd + 16);
  for (let index = 0; index < totalEntries; index += 1) {
    if (cdOffset + 46 > bytes.length || readUint32(view, cdOffset) !== 0x02014b50) return null;
    const method = readUint16(view, cdOffset + 10);
    const compSize = readUint32(view, cdOffset + 20);
    const nameLen = readUint16(view, cdOffset + 28);
    const extraLen = readUint16(view, cdOffset + 30);
    const commentLen = readUint16(view, cdOffset + 32);
    const localOffset = readUint32(view, cdOffset + 42);
    const name = new TextDecoder().decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;
    if (name !== targetName) continue;
    if (localOffset + 30 > bytes.length || readUint32(view, localOffset) !== 0x04034b50) return null;
    const localNameLen = readUint16(view, localOffset + 26);
    const localExtraLen = readUint16(view, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) return compressed.slice();
    if (method === 8) return inflateRaw(compressed, "deflate-raw");
    return null;
  }
  return null;
}

function docxXmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<\/w:tc>/g, "\t")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodePdfLiteral(raw: string): string {
  return raw
    .replace(/\\([nrtbf()\\])/g, (_, token: string) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" } as Record<string, string>)[token] ?? token)
    .replace(/\\([0-7]{1,3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)))
    .replace(/\\\r?\n/g, "");
}

function extractPdfTextFromContent(content: string): string {
  const pieces: string[] = [];
  const textPattern = /\((?:\\.|[^\\()])*\)\s*(?:Tj|'|")|\[(?:[^\[\]\\]|\\.)*\]\s*TJ/g;
  let match: RegExpExecArray | null;
  while ((match = textPattern.exec(content))) {
    const chunk = match[0];
    if (chunk.startsWith("[")) {
      const parts: string[] = [];
      const innerPattern = /\((?:\\.|[^\\()])*\)/g;
      let part: RegExpExecArray | null;
      while ((part = innerPattern.exec(chunk))) parts.push(decodePdfLiteral(part[0].slice(1, -1)));
      if (parts.length) pieces.push(parts.join(""));
    } else {
      const literal = chunk.slice(chunk.indexOf("(") + 1, chunk.lastIndexOf(")"));
      pieces.push(decodePdfLiteral(literal));
    }
  }
  return pieces.join(" ");
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  // 把字节按 latin1 读成字符串，便于定位 stream 与内容流；压缩流用 DecompressionStream 解压。
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  const pieces: string[] = [];
  const streamPattern = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(binary))) {
    const start = match.index + match[0].length;
    const end = binary.indexOf("endstream", start);
    if (end < 0) break;
    const dictStart = Math.max(0, binary.lastIndexOf("<<", match.index));
    const dict = binary.slice(dictStart, match.index);
    let dataBytes = bytes.subarray(start, end);
    while (dataBytes.length && (dataBytes[dataBytes.length - 1] === 10 || dataBytes[dataBytes.length - 1] === 13)) dataBytes = dataBytes.subarray(0, dataBytes.length - 1);
    let content = "";
    if (/FlateDecode/.test(dict)) {
      const inflated = (await inflateRaw(dataBytes, "deflate")) || (await inflateRaw(dataBytes, "deflate-raw"));
      if (!inflated) continue;
      let text = "";
      for (let offset = 0; offset < inflated.length; offset += chunkSize) text += String.fromCharCode(...inflated.subarray(offset, offset + chunkSize));
      content = text;
    } else if (/\((?:[^()\\]|\\.)*\)\s*(?:Tj|TJ)/.test(binary.slice(start, Math.min(end, start + 2048)))) {
      content = binary.slice(start, end);
    } else {
      continue;
    }
    const extracted = extractPdfTextFromContent(content);
    if (extracted.trim()) pieces.push(extracted.trim());
  }
  return pieces.join("\n");
}

function cleanText(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT_CHARS);
}

export async function extractAttachmentText(bytes: Uint8Array, mime: string, name: string): Promise<string> {
  const kind = extractKindFor(mime, name);
  if (!kind) return "";
  if (bytes.length === 0 || bytes.length > MAX_SOURCE_BYTES) return "";
  try {
    if (kind === "text") {
      const text = new TextDecoder("utf-8").decode(bytes);
      if (looksBinary(text)) return "";
      return cleanText(text);
    }
    if (kind === "html") {
      const html = new TextDecoder("utf-8").decode(bytes);
      return cleanText(htmlToText(html));
    }
    if (kind === "docx") {
      const xmlBytes = await unzipEntry(bytes, "word/document.xml");
      if (!xmlBytes) return "";
      return cleanText(docxXmlToText(new TextDecoder("utf-8").decode(xmlBytes)));
    }
    if (kind === "pdf") {
      return cleanText(await extractPdfText(bytes));
    }
  } catch (error) {
    console.error("extract attachment text failed", error instanceof Error ? error.message : "unknown");
  }
  return "";
}
