import { api, body, HttpError, mutation, requireDb } from "@/app/server/store";
import {
  avatarUrlFor,
  parseCookies,
  resolveSessionUser,
  SESSION_COOKIE,
} from "@/app/server/session";
import {
  recordSecurityEvent,
  securityEventFromRequest,
} from "@/app/server/audit";
import { normalizeUsername } from "@/app/server/auth";

export const dynamic = "force-dynamic";

const AVATAR_STYLES = new Set([
  "blue",
  "green",
  "orange",
  "violet",
  "rose",
  "slate",
]);

export async function PATCH(request: Request) {
  return api(async () => {
    mutation(request);
    const db = requireDb();
    const token =
      parseCookies(request.headers.get("cookie"))[SESSION_COOKIE] ?? "";
    const user = await resolveSessionUser(db, token);
    if (!user) throw new HttpError(401, "请先登录。");
    const input = await body(request);
    if (typeof input.name !== "string")
      throw new HttpError(400, "请输入昵称。");
    const name = input.name.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    if (!name || name.length > 40)
      throw new HttpError(400, "昵称须为 1–40 个字符。");
    if (input.bio !== undefined && typeof input.bio !== "string")
      throw new HttpError(400, "个人简介格式无效。");
    const bio =
      typeof input.bio === "string"
        ? input.bio.replace(/[\u0000-\u001f\u007f]/g, "").trim()
        : user.bio;
    if (bio.length > 160) throw new HttpError(400, "个人简介最多 160 个字符。");
    const avatarStyle =
      input.avatarStyle === undefined
        ? user.avatarStyle
        : String(input.avatarStyle);
    if (!AVATAR_STYLES.has(avatarStyle))
      throw new HttpError(400, "头像样式无效。");
    const username =
      input.username === undefined
        ? user.username
        : normalizeUsername(input.username);
    const existing = await db
      .prepare(
        "SELECT id FROM users WHERE lower(username) = ? AND id != ? LIMIT 1"
      )
      .bind(username, user.id)
      .first<{ id: string }>();
    if (existing)
      throw new HttpError(409, "这个账号名已经被使用了，请换一个账号名。");
    const flag = (key: string, current: number) => {
      if (!(key in input)) return current;
      if (typeof input[key] !== "boolean")
        throw new HttpError(400, "隐私设置格式无效。");
      return input[key] ? 1 : 0;
    };
    const searchableByUsername = flag(
      "searchableByUsername",
      user.searchableByUsername
    );
    const searchableByEmail = flag("searchableByEmail", user.searchableByEmail);
    const searchableByName = flag("searchableByName", user.searchableByName);
    const allowFriendRequests = flag(
      "allowFriendRequests",
      user.allowFriendRequests
    );
    await db
      .prepare(
        "UPDATE users SET name = ?, bio = ?, avatar_style = ?, username = ?, searchable_by_username = ?, searchable_by_email = ?, searchable_by_name = ?, allow_friend_requests = ? WHERE id = ?"
      )
      .bind(
        name,
        bio,
        avatarStyle,
        username,
        searchableByUsername,
        searchableByEmail,
        searchableByName,
        allowFriendRequests,
        user.id
      )
      .run();
    await recordSecurityEvent(
      db,
      securityEventFromRequest(request, {
        userId: user.id,
        email: user.email,
        action: "更新个人资料",
        detail: "昵称、账号、头像、简介或查找隐私",
      })
    );
    return Response.json({
      user: {
        id: user.id,
        name,
        email: user.email,
        username,
        emailVerifiedAt: user.emailVerifiedAt,
        bio,
        avatarStyle,
        avatarUrl: avatarUrlFor(user),
        searchableByUsername: Boolean(searchableByUsername),
        searchableByEmail: Boolean(searchableByEmail),
        searchableByName: Boolean(searchableByName),
        allowFriendRequests: Boolean(allowFriendRequests),
      },
    });
  });
}
