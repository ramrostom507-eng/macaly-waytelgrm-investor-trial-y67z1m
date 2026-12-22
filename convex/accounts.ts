// Account status management (suspend / ban / reinstate).
// 1A prepares the data model and the staff action only. Enforcing the status
// at sign-in and on messaging is deliberately NOT wired into existing
// functions yet (planned for 1C) so current behaviour cannot change.
import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { writeAudit } from "./audit"
import { revokeAllSessions } from "./adminSession"
import { endAllLoginSessions } from "./enforce"
import { guard } from "./guard"
import { type Permission, isAccountActive, staffRank, validReason } from "./rbac"
import { ownerTierForPhone } from "./owners"

const MAX_SUSPENSION_MS = 365 * 24 * 60 * 60 * 1000

export const setAccountStatus = mutation({
  args: {
    adminToken: v.string(),
    targetUserId: v.id("users"),
    status: v.union(v.literal("active"), v.literal("suspended"), v.literal("banned")),
    until: v.optional(v.number()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const action = `account.${args.status === "active" ? "reinstate" : args.status === "banned" ? "ban" : "suspend"}`
    const perm: Permission =
      args.status === "banned" ? "users.ban" : args.status === "suspended" ? "users.suspend" : "users.reinstate"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "account_status", perm, action,
      targetType: "user", targetId: args.targetUserId, sensitive: true,
    })
    if (!g.ok) return g
    const actor = g.staff
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
        reason: args.reason, result: "denied", metadata: { error },
      })
      return { ok: false as const, error }
    }

    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    if (args.targetUserId === actor.userId) return deny("SELF_CHANGE")
    const target = await ctx.db.get(args.targetUserId)
    if (!target) return deny("NOT_FOUND")

    const targetStaff = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", args.targetUserId))
      .unique()
    // Defense in depth: protect owners by immutable owner tier AND the server-side
    // phone allowlist. A missing/stale staffRoles row must never expose the owner
    // account to suspension or ban actions.
    if (targetStaff?.ownerTier || (target.phone && ownerTierForPhone(target.phone))) {
      return deny("OWNER_PROTECTED")
    }
    if (targetStaff?.active && staffRank(targetStaff) >= actor.rank) return deny("TARGET_PROTECTED")

    const now = Date.now()
    let until: number | undefined
    if (args.status === "suspended" && args.until !== undefined) {
      if (args.until <= now || args.until > now + MAX_SUSPENSION_MS) return deny("BAD_DURATION")
      until = args.until
    }
    await ctx.db.patch(args.targetUserId, {
      accountStatus: args.status,
      statusUntil: until,
      statusChangedAt: now,
    })
    // Make the restriction real: sign the user out everywhere right now.
    let endedSessions = 0
    if (args.status !== "active") {
      endedSessions = await endAllLoginSessions(ctx, args.targetUserId)
      await revokeAllSessions(ctx, args.targetUserId)
    }
    await writeAudit(ctx, {
      actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
      reason: args.reason.trim(), result: "success",
      metadata: { status: args.status, until: until ?? null, endedSessions },
    })
    return { ok: true as const }
  },
})

/** The caller's own account status (no reason or staff details). */
export const myAccountStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    if (!user) return null
    return {
      active: isAccountActive(user),
      status: user.accountStatus ?? ("active" as const),
      until: user.statusUntil ?? null,
    }
  },
})
