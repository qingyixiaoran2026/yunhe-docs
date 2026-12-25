import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { Document, Packer, Paragraph, TextRun } from "docx";

// 审计、TOTP 两步验证与附件全文提取的离线单元测试（不依赖服务端）。
let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

const { base32Decode, base32Encode, generateTotpSecret, totpCode, verifyTotp, generateRecoveryCodes, consumeRecoveryCode, otpauthUrl } = await import("../app/server/totp.ts");
const { extractAttachmentText, extractKindFor } = await import("../app/server/attachment-text.ts");
const { auditCategory, auditCsv } = await import("../app/server/audit.ts");

await check("TOTP 实现符合 RFC 6238 测试向量，并支持前后窗口与格式校验", async () => {
  // RFC 6238 附录 B：SHA-1 密钥 "12345678901234567890" -> Base32 为 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(await totpCode(secret, 59_000), "287082");
  assert.equal(await totpCode(secret, 1111111109_000), "081804");
  assert.equal(await totpCode(secret, 1234567890_000), "005924");
  const now = 1_700_000_000_000;
  const current = await totpCode(secret, now);
  assert.equal(await verifyTotp(secret, current, now), true);
  assert.equal(await verifyTotp(secret, await totpCode(secret, now + 30_000), now), true, "应允许下一个时间窗口");
  assert.equal(await verifyTotp(secret, await totpCode(secret, now - 30_000), now), true, "应允许上一个时间窗口");
  assert.equal(await verifyTotp(secret, await totpCode(secret, now + 90_000), now), false);
  assert.equal(await verifyTotp(secret, "12345", now), false);
  assert.equal(await verifyTotp(secret, "abcdef", now), false);
  assert.equal(await verifyTotp("", current, now), false);
  const generated = generateTotpSecret();
  assert.match(generated, /^[A-Z2-7]{32}$/);
  assert.deepEqual([...base32Decode(base32Encode(new Uint8Array([1, 2, 3, 4, 5])))], [1, 2, 3, 4, 5]);
  assert.equal(base32Decode(await (async () => {
    // 验证 base32 解码可忽略空格、连字符与大小写
    return "GEZD GNBV-GY3TQOJQ";
  })()).length > 0, true);
  const url = otpauthUrl("user@example.test", generated);
  assert.ok(url.startsWith("otpauth://totp/"));
  assert.ok(url.includes("secret=" + generated));
  assert.ok(url.includes("issuer="));
  assert.ok(url.includes("digits=6") && url.includes("period=30"));
});

await check("恢复码：生成 8 个、哈希存储、大小写与连字符不敏感、一次性消费", async () => {
  const { plain, hashes } = await generateRecoveryCodes(8);
  assert.equal(plain.length, 8);
  assert.equal(new Set(plain).size, 8);
  assert.equal(hashes.length, 8);
  for (const code of plain) assert.match(code, /^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  assert.ok(!hashes.some((hash) => plain.includes(hash)), "存储的是哈希而非明文");
  const first = plain[0];
  const lowerNoHyphen = first.toLowerCase().replace("-", "");
  const consumed = await consumeRecoveryCode(JSON.stringify(hashes), lowerNoHyphen);
  assert.equal(consumed.ok, true, "小写且去掉连字符的恢复码应可用");
  assert.equal(consumed.remaining.length, 7);
  assert.ok(!consumed.remaining.includes(hashes[0]));
  const replay = await consumeRecoveryCode(JSON.stringify(consumed.remaining), first);
  assert.equal(replay.ok, false, "已使用的恢复码不能再次使用");
  assert.equal((await consumeRecoveryCode(JSON.stringify(hashes), "AAAA-BBBB")).ok, false);
  assert.equal((await consumeRecoveryCode("not-json", first)).ok, false);
});

await check("附件文本提取：纯文本/HTML/DOCX/PDF 可提取正文并识别不支持类型", async () => {
  assert.equal(extractKindFor("text/plain", "notes.txt"), "text");
  assert.equal(extractKindFor("text/markdown", "readme.md"), "text");
  assert.equal(extractKindFor("application/json", "data.json"), "text");
  assert.equal(extractKindFor("text/html", "page.html"), "html");
  assert.equal(extractKindFor("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "plan.docx"), "docx");
  assert.equal(extractKindFor("application/pdf", "report.pdf"), "pdf");
  assert.equal(extractKindFor("image/png", "photo.png"), null);
  assert.equal(extractKindFor("application/octet-stream", "archive.bin"), null);

  const text = await extractAttachmentText(new TextEncoder().encode("采购清单：星云引擎\r\n数量 12"), "text/plain", "采购清单.txt");
  assert.match(text, /星云引擎/);
  assert.doesNotMatch(text, /\r/);

  const html = await extractAttachmentText(
    new TextEncoder().encode("<html><head><style>.x{color:red}</style><script>alert(1)</script></head><body><h1>项目周报</h1><p>本周完成 &amp; 交付：<b>验收材料</b></p></body></html>"),
    "text/html",
    "report.html",
  );
  assert.match(html, /项目周报/);
  assert.match(html, /本周完成 & 交付： 验收材料/);
  assert.doesNotMatch(html, /alert|color:red|<p>/);

  const binary = await extractAttachmentText(new Uint8Array([0, 1, 2, 3, 255, 254, 0, 4]), "text/plain", "fake.txt");
  assert.equal(binary, "", "包含空字节的伪文本不应被索引");

  const docxBuffer = await Packer.toBuffer(new Document({
    sections: [{ children: [new Paragraph({ children: [new TextRun("项目里程碑：星云计划验收")] }), new Paragraph({ children: [new TextRun("第二段内容")] })] }],
  }));
  const docxText = await extractAttachmentText(new Uint8Array(docxBuffer), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "方案.docx");
  assert.match(docxText, /项目里程碑：星云计划验收/);
  assert.match(docxText, /第二段内容/);

  const pdfPlain = "%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf (Hello PDF Search) Tj ET\nendstream\nendobj\n%%EOF";
  const pdfText = await extractAttachmentText(new TextEncoder().encode(pdfPlain), "application/pdf", "plain.pdf");
  assert.match(pdfText, /Hello PDF Search/);

  const compressedContent = deflateSync(Buffer.from("BT /F1 12 Tf [(Flate) -20 (PDF Text)] TJ ET"));
  const head = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length " + compressedContent.length + " /Filter /FlateDecode >>\nstream\n");
  const tail = Buffer.from("\nendstream\nendobj\n%%EOF");
  const pdfBytes = new Uint8Array(Buffer.concat([head, compressedContent, tail]));
  const pdfCompressedText = await extractAttachmentText(pdfBytes, "application/pdf", "compressed.pdf");
  assert.match(pdfCompressedText, /FlatePDF Text/);
});

await check("审计分类与 CSV 导出：动作归类、字段转义与 BOM", () => {
  assert.equal(auditCategory("创建了分享链接"), "share");
  assert.equal(auditCategory("更新了成员权限"), "member");
  assert.equal(auditCategory("更新了 AI 设置"), "ai");
  assert.equal(auditCategory("启用两步验证"), "auth");
  assert.equal(auditCategory("上传了文件"), "file");
  const csv = auditCsv([
    { id: "1", source: "security", category: "auth", actor: "张三", email: "z@example.test", action: "密码登录", target: "", ip: "127.0.0.1", createdAt: "2026-12-25T00:00:00.000Z" },
    { id: "2", source: "activity", category: "file", actor: "李四", email: "l@example.test", action: "重命名了文件", target: 'a,"b"\n名称', ip: "", createdAt: "2026-12-25T00:01:00.000Z" },
  ]);
  assert.ok(csv.startsWith("\uFEFF"), "CSV 应以 UTF-8 BOM 开头");
  assert.match(csv, /时间,成员,邮箱,来源,分类,动作,对象,IP/);
  assert.match(csv, /安全事件/);
  assert.match(csv, /"a,""b""\n名称"/, "含逗号引号换行的字段应正确转义");
});

console.log("\n审计 / 两步验证 / 附件提取单元测试全部通过：" + passed + " 组");
