import { api, body, HttpError, json, mutation, requireDb } from "@/app/server/store";
import { parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { generateRecoveryCodes, verifyTotp } from "@/app/server/totp";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 校验待启用的密钥 + 当前 6 位验证码，启用两步验证并返回一次性恢复码（仅本次返回明文）。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    const input = await body(request);
    const code = typeof input.code === "string" ? input.code.trim() : "";
    const row = await db.prepare("SELECT enabled, pending_secret AS pendingSecret FROM user_totp WHERE user_id = ? LIMIT 1").bind(user.id).first<{ enabled: number; pendingSecret: string | null }>();
    if (!row) throw new HttpError(400, "请先点击“生成密钥”开始设置两步验证。");
    if (row.enabled) throw new HttpError(409, "两步验证已开启。");
    if (!row.pendingSecret) throw new HttpError(400, "设置密钥已失效，请重新生成密钥。");
    if (!(await verifyTotp(row.pendingSecret, code))) throw new HttpError(400, "验证码不正确，请确认手机时间准确后重新输入。");
    const recovery = await generateRecoveryCodes(8);
    const now = new Date().toISOString();
    await db
      .prepare("UPDATE user_totp SET secret = ?, pending_secret = NULL, recovery_codes = ?, enabled = 1, updated_at = ? WHERE user_id = ?")
      .bind(row.pendingSecret, JSON.stringify(recovery.hashes), now, user.id)
      .run();
    await recordSecurityEvent(db, securityEventFromRequest(request, { userId: user.id, email: user.email, action: "启用两步验证", detail: "TOTP" }));
    return json({ ok: true, recoveryCodes: recovery.plain });
  });
}
