// Enforcement of account status (suspended / banned) and user blocks.
// Existing app functions import `getActiveUserId` instead of `getAuthUserId`:
// for an active account the result is identical; for a suspended or banned
// account it is null, i.e. the same as "not signed in". Nothing changes for
// accounts that were never restricted.
import { getAuthUserId } from "@convex-dev/auth/server"
import type { Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { isAccountActive, isFlagOn } from "./rbac"

export async function getActiveUserId(ctx: QueryCtx): Promise<Id<"users"> | null> {
  const id = await getAuthUserId(ctx)
  if (!id) return null
  const user = await ctx.db.get(id)
  if (!user) return id
  return isAccountActive(user) ? id : null
}

/** True when either user has blocked the other (only when the `blocking` flag is on). */
export async function isBlockedBetween(
  ctx: QueryCtx,
  a: Id<"users">,
  b: Id<"users">,
): Promise<boolean> {
  if (!(await isFlagOn(ctx, "blocking"))) return false
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const row = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", x).eq("blockedId", y))
      .unique()
    if (row) return true
  }
  return false
}

/**
 * Ends every login session of a user (refresh tokens + sessions) so a
 * suspended/banned account is signed out everywhere. Session records only;
 * no user content is touched.
 */
export async function endAllLoginSessions(ctx: MutationCtx, userId: Id<"users">): Promise<number> {
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect()
  for (const s of sessions) {
    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q) => q.eq("sessionId", s._id))
      .collect()
    for (const t of tokens) await ctx.db.delete(t._id)
    await ctx.db.delete(s._id)
  }
  return sessions.length
}

/**
 * When `require_phone_verification` is on, only accounts with a verified phone
 * may start chats or send messages. Off by default: nothing changes for anyone.
 */
export async function mayInteract(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  if (!(await isFlagOn(ctx, "require_phone_verification"))) return true
  const user = await ctx.db.get(userId)
  return user?.phoneVerificationTime !== undefined
}
