import {
  api,
  context,
  json,
  optionalSpaceId,
  personalWorkspaceId,
} from "@/app/server/store";
import { avatarUrlFor, workspaceIconUrlFor } from "@/app/server/session";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  return api(async () => {
    const spaceId = optionalSpaceId(
      new URL(request.url).searchParams.get("spaceId")
    );
    const ctx = await context(undefined, spaceId);
    const personalId = await personalWorkspaceId(ctx.user.id);
    const [
      files,
      members,
      activities,
      spaces,
      friendUnread,
      friendRequests,
      groupUnread,
    ] = await Promise.all([
      ctx.db
        .prepare(
          "SELECT f.id, f.name, f.kind, f.mime, f.size, f.parent_id AS parentId, f.updated_at AS updatedAt, f.created_at AS createdAt, f.version, f.trashed, f.owner_id AS ownerId, u.name AS ownerName, CASE WHEN s.file_id IS NULL THEN 0 ELSE 1 END AS starred FROM files f JOIN users u ON u.id = f.owner_id LEFT JOIN stars s ON s.file_id = f.id AND s.user_id = ? WHERE f.workspace_id = ? ORDER BY f.kind DESC, f.updated_at DESC LIMIT 1000"
        )
        .bind(ctx.user.id, ctx.workspace.id)
        .all<Record<string, unknown>>(),
      ctx.db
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
        }>(),
      ctx.db
        .prepare(
          "SELECT a.id, u.name AS actor, a.action, a.target, a.created_at AS createdAt FROM activities a JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? ORDER BY a.created_at DESC LIMIT 80"
        )
        .bind(ctx.workspace.id)
        .all(),
      ctx.db
        .prepare(
          "SELECT w.id, w.name, w.description, w.color_style AS colorStyle, w.icon_key AS iconKey, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? AND w.id != ? ORDER BY m.joined_at LIMIT 100"
        )
        .bind(ctx.user.id, personalId)
        .all<{
          id: string;
          name: string;
          description: string;
          colorStyle: string;
          iconKey: string | null;
          role: string;
        }>(),
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS total FROM direct_messages dm WHERE dm.receiver_id = ? AND dm.read_at IS NULL AND NOT EXISTS (SELECT 1 FROM message_preferences p WHERE p.user_id = ? AND p.peer_id = dm.sender_id AND (p.muted = 1 OR (p.cleared_before IS NOT NULL AND dm.created_at <= p.cleared_before)))"
        )
        .bind(ctx.user.id, ctx.user.id)
        .first<{ total: number }>(),
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS total FROM friendships WHERE addressee_id = ? AND status = 'pending'"
        )
        .bind(ctx.user.id)
        .first<{ total: number }>(),
      ctx.db
        .prepare(
          "SELECT COUNT(*) AS total FROM chat_group_messages m JOIN chat_group_members gm ON gm.group_id = m.group_id AND gm.user_id = ? WHERE m.sender_id != ? AND (gm.last_read_at IS NULL OR m.created_at > gm.last_read_at)"
        )
        .bind(ctx.user.id, ctx.user.id)
        .first<{ total: number }>(),
    ]);
    return json({
      user: ctx.user,
      workspace: {
        ...ctx.workspace,
        iconUrl: workspaceIconUrlFor(ctx.workspace.id, ctx.workspace.iconKey),
        iconKey: undefined,
        personal: ctx.workspace.id === personalId,
      },
      files: files.results.map((f) => ({
        ...f,
        starred: !!f.starred,
        trashed: !!f.trashed,
      })),
      members: members.results.map((member) => ({
        ...member,
        avatarUrl: avatarUrlFor({ id: member.id, avatarKey: member.avatarKey }),
        avatarKey: undefined,
      })),
      activities: activities.results,
      workspaces: spaces.results.map((space) => ({
        ...space,
        iconUrl: workspaceIconUrlFor(space.id, space.iconKey),
        iconKey: undefined,
      })),
      storageBytes: files.results.reduce((sum, f) => sum + Number(f.size), 0),
      friendUnread:
        Number(friendUnread?.total || 0) + Number(groupUnread?.total || 0),
      friendRequests: Number(friendRequests?.total || 0),
    });
  });
}
