import { api, HttpError, json, mutation, requireDb } from "@/app/server/store";
import { hashToken, parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

// 退出其他设备：删除该账号除当前 token 以外的所有会话。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");

    await db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?")
      .bind(user.id, await hashToken(token)).run();
    await recordSecurityEvent(db, securityEventFromRequest(request, { userId: user.id, email: user.email, action: "退出其他设备", detail: "保留当前设备会话" }));

    return json({ ok: true });
  });
}
