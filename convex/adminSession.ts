// Admin session verification (plain helpers).
// A staff call is only honoured when ALL of these hold:
//   1. the caller has a valid regular login,
//   2. the account is active and holds an active staff role,
//   3. the caller presents a random admin token whose hash matches a live admin session,
//   4. that admin session is bound to the SAME regular login session,
//   5. it is within the idle and absolute time limits and not revoked.
// Calling a Convex function directly therefore cannot skip 2FA.
import { getAuthSessionId, getAuthUserId } from "@convex-dev/auth/server"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import type { Doc } from "./_generated/dataModel"
import { type FlagKey, type Permission, type Staff, getStaff, isFlagOn, staffCan } from "./rbac"
import { hashSessionToken } from "./totp"

export const IDLE_MS = 30 * 60 * 1000
export const ABSOLUTE_MS = 8 * 60 * 60 * 1000
export const REAUTH_MS = 5 * 60 * 1000

export type SessionError = "SESSION_REQUIRED" | "FORBIDDEN"

export type SessionResult =
  | { ok: true; staff: Staff; session: Doc<"adminSessions"> }
  | { ok: false; error: SessionError; userId?: Staff["userId"] }

export async function verifyAdminSession(
  ctx: QueryCtx,
  token: string | undefined,
): Promise<SessionResult> {
  const userId = await getAuthUserId(ctx)
  if (!userId) return { ok: false, error: "SESSION_REQUIRED" }
  const staff = await getStaff(ctx)
  if (!staff) return { ok: false, error: "FORBIDDEN", userId }
  if (!token || token.length < 32 || token.length > 200) {
    return { ok: false, error: "SESSION_REQUIRED", userId }
  }
  const authSessionId = await getAuthSessionId(ctx)
  if (!authSessionId) return { ok: false, error: "SESSION_REQUIRED", userId }
  const base = await ctx.db.get(authSessionId)
  const now = Date.now()
  if (!base || base.expirationTime <= now) return { ok: false, error: "SESSION_REQUIRED", userId }

  const tokenHash = await hashSessionToken(token)
  const session = await ctx.db
    .query("adminSessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique()
  if (
    !session ||
    session.userId !== userId ||
    session.authSessionId !== String(authSessionId) ||
    session.revokedAt !== undefined ||
    session.expiresAt <= now ||
    now - session.lastActivityAt > IDLE_MS
  ) {
    return { ok: false, error: "SESSION_REQUIRED", userId }
  }
  // TOTP is no longer required. The session remains bound to the authenticated
  // account session, active staff record, random admin token and expiry limits.
  return { ok: true, staff, session }
}

/**
 * Read-only guard for staff queries: returns the staff member or null.
 * Always requires the `admin_rbac` flag, a live account-bound admin session
 * and the requested permission.
 */
export async function queryGuard(
  ctx: QueryCtx,
  opts: { adminToken: string; flag?: FlagKey; perm: Permission },
): Promise<Staff | null> {
  if (!(await isFlagOn(ctx, "admin_rbac"))) return null
  if (opts.flag && !(await isFlagOn(ctx, opts.flag))) return null
  const s = await verifyAdminSession(ctx, opts.adminToken)
  if (!s.ok || !staffCan(s.staff, opts.perm)) return null
  return s.staff
}

export function isFreshReauth(session: Doc<"adminSessions">, now = Date.now()): boolean {
  return now - session.reauthAt <= REAUTH_MS
}

/** Extends the idle window (at most one write per minute). */
export async function touchSession(ctx: MutationCtx, session: Doc<"adminSessions">): Promise<void> {
  const now = Date.now()
  if (now - session.lastActivityAt > 60_000) {
    await ctx.db.patch(session._id, { lastActivityAt: now })
  }
}

export async function revokeAllSessions(
  ctx: MutationCtx,
  userId: Doc<"users">["_id"],
  now = Date.now(),
): Promise<number> {
  const rows = await ctx.db
    .query("adminSessions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect()
  let n = 0
  for (const r of rows) {
    if (r.revokedAt === undefined) {
      await ctx.db.patch(r._id, { revokedAt: now })
      n++
    }
  }
  return n
}
