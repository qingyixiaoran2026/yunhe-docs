import { headers } from "next/headers";
import { env } from "cloudflare:workers";
import {
  avatarUrlFor,
  parseCookies,
  resolveSessionUser,
  SESSION_COOKIE,
} from "./session";
import { resolveFallbackHeaderIdentity } from "./auth-guard";

export type AuthenticatedUser = {
  userId: string;
  displayName: string;
  email: string;
  username: string;
  fullName: string | null;
  avatarStyle: string;
  bio: string;
  avatarUrl: string | null;
  searchableByUsername: boolean;
  searchableByEmail: boolean;
  searchableByName: boolean;
  allowFriendRequests: boolean;
};

export async function getAuthenticatedUser(): Promise<AuthenticatedUser | null> {
  const requestHeaders = await headers();
  const sessionToken = parseCookies(requestHeaders.get("cookie"))[
    SESSION_COOKIE
  ];
  if (sessionToken && env.DB) {
    const sessionUser = await resolveSessionUser(env.DB, sessionToken);
    if (sessionUser) {
      return {
        userId: sessionUser.id,
        displayName: sessionUser.name || sessionUser.email,
        email: sessionUser.email,
        username: sessionUser.username,
        fullName: sessionUser.name || null,
        avatarStyle: sessionUser.avatarStyle || "blue",
        bio: sessionUser.bio || "",
        avatarUrl: avatarUrlFor(sessionUser),
        searchableByUsername: Boolean(sessionUser.searchableByUsername),
        searchableByEmail: Boolean(sessionUser.searchableByEmail),
        searchableByName: Boolean(sessionUser.searchableByName),
        allowFriendRequests: Boolean(sessionUser.allowFriendRequests),
      };
    }
  }
  const fallback = resolveFallbackHeaderIdentity(requestHeaders, {
    isDev: Boolean(import.meta.env.DEV),
    allowTestAuthHeaders: env.ALLOW_TEST_AUTH_HEADERS === "1",
  });
  return fallback
    ? {
        ...fallback,
        username:
          "local_" +
          fallback.userId
            .replace(/[^a-z0-9]/gi, "")
            .slice(0, 14)
            .toLowerCase(),
        avatarStyle: "blue",
        bio: "",
        avatarUrl: null,
        searchableByUsername: true,
        searchableByEmail: false,
        searchableByName: false,
        allowFriendRequests: true,
      }
    : null;
}
