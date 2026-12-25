import { api, json, requireDb } from "@/app/server/store";
import { parseCookies, resolveSessionUser, SESSION_COOKIE } from "@/app/server/session";
import { HttpError } from "@/app/server/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return api(async () => {
    const db = requireDb();
    const token = parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    const row = await db
      .prepare("SELECT enabled, pending_secret AS pendingSecret, recovery_codes AS recoveryCodes FROM user_totp WHERE user_id = ? LIMIT 1")
      .bind(user.id)
      .first<{ enabled: number; pendingSecret: string | null; recoveryCodes: string }>();
    let recoveryCodesLeft = 0;
    if (row?.enabled) {
      try { recoveryCodesLeft = (JSON.parse(row.recoveryCodes || "[]") as string[]).length; } catch { recoveryCodesLeft = 0; }
    }
    return json({ enabled: Boolean(row?.enabled), pending: Boolean(row?.pendingSecret), recoveryCodesLeft });
  });
}
