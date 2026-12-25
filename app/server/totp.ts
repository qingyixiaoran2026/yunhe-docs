// TOTP（RFC 6238，SHA-1 / 6 位 / 30 秒）与一次性恢复码。
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const buffer = new ArrayBuffer(output.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < output.length; index += 1) bytes[index] = output[index];
  return bytes;
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashRecoveryCode(code: string): Promise<string> {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("yunhe-recovery:" + normalized)));
}

export async function generateRecoveryCodes(count = 8): Promise<{ plain: string[]; hashes: string[] }> {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const raw = base32Encode(crypto.getRandomValues(new Uint8Array(5))).slice(0, 8);
    const code = raw.slice(0, 4) + "-" + raw.slice(4);
    plain.push(code);
    hashes.push(await hashRecoveryCode(code));
  }
  return { plain, hashes };
}

export async function consumeRecoveryCode(storedJson: string, input: string): Promise<{ ok: boolean; remaining: string[] }> {
  let hashes: string[] = [];
  try { hashes = JSON.parse(storedJson) as string[]; } catch { hashes = []; }
  if (!Array.isArray(hashes)) hashes = [];
  const target = await hashRecoveryCode(input);
  const index = hashes.indexOf(target);
  if (index < 0) return { ok: false, remaining: hashes };
  hashes.splice(index, 1);
  return { ok: true, remaining: hashes };
}

export async function totpCode(secret: string, timestampMs = Date.now()): Promise<string> {
  const keyBytes = base32Decode(secret);
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const counter = Math.floor(timestampMs / 1000 / 30);
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setUint32(0, Math.floor(counter / 0x100000000));
  view.setUint32(4, counter >>> 0);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, buffer));
  const offset = signature[signature.length - 1] & 0x0f;
  const binary = ((signature[offset] & 0x7f) << 24) | ((signature[offset + 1] & 0xff) << 16) | ((signature[offset + 2] & 0xff) << 8) | (signature[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

// 允许前后各一个时间窗口（共约 90 秒）以容忍设备时钟偏差。
export async function verifyTotp(secret: string, code: string, nowMs = Date.now()): Promise<boolean> {
  const normalized = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized) || !secret) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = await totpCode(secret, nowMs + offset * 30_000);
    if (expected === normalized) return true;
  }
  return false;
}

export function otpauthUrl(email: string, secret: string, issuer = "云合文档"): string {
  const label = encodeURIComponent(issuer + ":" + email);
  const params = new URLSearchParams({ secret, issuer, algorithm: "SHA1", digits: "6", period: "30" });
  return "otpauth://totp/" + label + "?" + params.toString();
}
