import { api, body, HttpError, json, mutation, requireDb } from "@/app/server/store";
import { verifyPassword } from "@/app/server/password";
import { parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { consumeRecoveryCode, verifyTotp } from "@/app/server/totp";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 关闭两步验证：需要当前密码 + 当前 TOTP 验证码或一个未使用的恢复码。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    const input = await body(request);
    const password = typeof input.password === "string" ? input.password : "";
    const code = typeof input.code === "string" ? input.code.trim() : "";
    if (!password) throw new HttpError(400, "请输入当前密码。");
    if (!code) throw new HttpError(400, "请输入两步验证码或恢复码。");
    const row = await db.prepare("SELECT secret, recovery_codes AS recoveryCodes, enabled FROM user_totp WHERE user_id = ? LIMIT 1").bind(user.id).first<{ secret: string; recoveryCodes: string; enabled: number }>();
    if (!row?.enabled) throw new HttpError(400, "两步验证尚未开启。");
    const credentials = await db.prepare("SELECT password_hash AS hash, salt AS salt FROM user_credentials WHERE user_id = ? LIMIT 1").bind(user.id).first<{ hash: string; salt: string }>();
    if (!credentials || !(await verifyPassword(password, credentials.salt, credentials.hash))) throw new HttpError(400, "当前密码不正确。");
    let valid = await verifyTotp(row.secret, code);
    let viaRecovery = false;
    if (!valid) {
      const consumed = await consumeRecoveryCode(row.recoveryCodes, code);
      if (consumed.ok) { valid = true; viaRecovery = true; }
    }
    if (!valid) throw new HttpError(400, "两步验证码或恢复码不正确。");
    await db.prepare("DELETE FROM user_totp WHERE user_id = ?").bind(user.id).run();
    await recordSecurityEvent(db, securityEventFromRequest(request, { userId: user.id, email: user.email, action: "关闭两步验证", detail: viaRecovery ? "使用恢复码验证" : "使用验证码验证" }));
    return json({ ok: true });
  });
}
