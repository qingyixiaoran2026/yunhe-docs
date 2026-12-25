import { api, mutation, requireDb } from "@/app/server/store";
import { clearMockAuthCookie, jsonWithCookies } from "@/app/server/auth";
import { isSecureRequest } from "@/app/server/auth-guard";
import { clearSessionCookie, parseCookies, resolveSessionUser, revokeSession, SESSION_COOKIE } from "@/app/server/session";
import { recordSecurityEvent, securityEventFromRequest } from "@/app/server/audit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = token ? await resolveSessionUser(db, token) : null;
    await revokeSession(db, token);
    if (user) await recordSecurityEvent(db, securityEventFromRequest(request, { userId: user.id, email: user.email, action: "退出登录", detail: "" }));
    return jsonWithCookies({ ok: true }, 200, [clearSessionCookie(SESSION_COOKIE, isSecureRequest(request)), clearMockAuthCookie()]);
  });
}
