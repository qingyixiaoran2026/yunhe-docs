import {
  activity,
  api,
  body,
  context,
  HttpError,
  json,
  mutation,
  optionalSpaceId,
  owner,
} from "@/app/server/store";
import { avatarUrlFor } from "@/app/server/session";
import { normalizeEmail, normalizeUsername } from "@/app/server/auth";
import { sendSystemNotice } from "@/app/server/assistant";

export const dynamic = "force-dynamic";

// 当前空间的成员列表，用于评论 @ 提及。
export async function GET(request: Request) {
  return api(async () => {
    const spaceId = optionalSpaceId(new URL(request.url).searchParams.get("spaceId"));
    const ctx = await context(undefined, spaceId);
    const rows = await ctx.db
      .prepare(
        "SELECT u.id, u.name, u.email, u.username, u.avatar_style AS avatarStyle, u.avatar_key AS avatarKey, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, m.joined_at LIMIT 200"
      )
      .bind(ctx.workspace.id)
      .all<{
        id: string;
        name: string;
        email: string;
        username: string;
        avatarStyle: string;
        avatarKey: string | null;
        role: string;
      }>();
    return json({
      members: rows.results.map((member) => ({
        ...member,
        avatarUrl: avatarUrlFor({ id: member.id, avatarKey: member.avatarKey }),
        avatarKey: undefined,
      })),
    });
  });
}

// 空间队长可以直接按注册邮箱把已注册账号加入当前空间。
export async function POST(request: Request) {
  return api(async () => {
    mutation(request);
    const input = await body(request);
    const ctx = await context(undefined, optionalSpaceId(input.spaceId));
    owner(ctx);
    const rawAccount =
      typeof input.account === "string"
        ? input.account
        : typeof input.email === "string"
        ? input.email
        : "";
    const isEmail =
      rawAccount.includes("@") && !rawAccount.trim().startsWith("@");
    const account = isEmail
      ? normalizeEmail(rawAccount)
      : normalizeUsername(rawAccount);
    const role = input.role ?? "editor";
    if (role !== "editor" && role !== "viewer")
      throw new HttpError(400, "成员权限只能设为可编辑或只读。");
    const matches = isEmail
      ? await ctx.db
          .prepare(
            "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE lower(email) = ? ORDER BY created_at LIMIT 10"
          )
          .bind(account)
          .all<{
            id: string;
            name: string;
            email: string;
            username: string;
            avatarStyle: string;
            avatarKey: string | null;
          }>()
      : await ctx.db
          .prepare(
            "SELECT id, name, email, username, avatar_style AS avatarStyle, avatar_key AS avatarKey FROM users WHERE lower(username) = ? LIMIT 1"
          )
          .bind(account)
          .all<{
            id: string;
            name: string;
            email: string;
            username: string;
            avatarStyle: string;
            avatarKey: string | null;
          }>();
    if (matches.results.length > 1)
      throw new HttpError(
        409,
        "这个邮箱下有多个云合账号，请直接输入对方的唯一账号名。"
      );
    const target = matches.results[0];
    if (!target)
      throw new HttpError(
        404,
        isEmail
          ? "没有找到使用这个邮箱的云合账号。可以改用邀请链接，对方注册后再打开链接加入。"
          : "没有找到这个账号名，请确认对方已完成注册。"
      );
    if (target.id === ctx.user.id)
      throw new HttpError(409, "你自己已经是这个空间的队长了。");
    const existing = await ctx.db
      .prepare(
        "SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?"
      )
      .bind(ctx.workspace.id, target.id)
      .first<{ role: string }>();
    if (existing)
      throw new HttpError(409, target.name + " 已经在这个空间里了。");
    const now = new Date().toISOString();
    await ctx.db.batch([
      ctx.db
        .prepare(
          "INSERT INTO memberships (workspace_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)"
        )
        .bind(ctx.workspace.id, target.id, role, now),
      activity(
        ctx,
        "直接添加了成员",
        target.name +
          " · " +
          (role === "editor" ? "成员 · 可编辑" : "成员 · 只读")
      ),
    ]);
    await sendSystemNotice(
      ctx.db,
      target.id,
      ctx.user.name +
        " 邀请你加入了共享空间「" +
        ctx.workspace.name +
        "」，你的身份是" +
        (role === "editor" ? "成员 · 可编辑" : "成员 · 只读") +
        "。",
      "进入共享空间",
      "/spaces/" + encodeURIComponent(ctx.workspace.id),
    ).catch(() => undefined);
    return json(
      {
        member: {
          id: target.id,
          name: target.name,
          email: target.email,
          username: target.username,
          role,
          avatarStyle: target.avatarStyle,
          avatarUrl: avatarUrlFor({
            id: target.id,
            avatarKey: target.avatarKey,
          }),
        },
      },
      201
    );
  });
}
