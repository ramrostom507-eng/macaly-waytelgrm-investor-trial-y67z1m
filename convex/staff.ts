// Staff role management. Never touches `ownerTier` (see owners.ts).
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { writeAudit } from "./audit"
import { guard, queryGuard } from "./guard"
import { ROLES, type Role, isAccountActive, roleRank, staffRank, validReason } from "./rbac"

const roleValidator = v.union(...ROLES.map((r) => v.literal(r)))

export const grantRole = mutation({
  args: { adminToken: v.string(), targetUserId: v.id("users"), role: roleValidator, reason: v.string() },
  handler: async (ctx, args) => {
    const action = "staff.grant"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.manage", action,
      targetType: "user", targetId: args.targetUserId, sensitive: true,
    })
    if (!g.ok) return g
    const actor = g.staff
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
        reason: args.reason, result: "denied", metadata: { error, role: args.role },
      })
      return { ok: false as const, error }
    }

    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    if (args.targetUserId === actor.userId) return deny("SELF_CHANGE")
    const target = await ctx.db.get(args.targetUserId)
    if (!target) return deny("NOT_FOUND")
    if (!isAccountActive(target)) return deny("TARGET_NOT_ACTIVE")

    // super_admin can only be granted by the primary owner.
    if (args.role === "super_admin") {
      if (actor.ownerTier !== "primary") return deny("PRIMARY_OWNER_ONLY")
    } else if (roleRank(args.role as Role) >= actor.rank) {
      return deny("RANK_TOO_LOW")
    }

    const existing = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", args.targetUserId))
      .unique()
    if (existing?.ownerTier) return deny("OWNER_PROTECTED")
    if (existing?.active && staffRank(existing) >= actor.rank) return deny("RANK_TOO_LOW")

    if (existing) {
      await ctx.db.patch(existing._id, {
        role: args.role, active: true, grantedBy: actor.userId, grantedAt: Date.now(),
      })
    } else {
      await ctx.db.insert("staffRoles", {
        userId: args.targetUserId, role: args.role, active: true,
        grantedBy: actor.userId, grantedAt: Date.now(),
      })
    }
    await writeAudit(ctx, {
      actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
      reason: args.reason.trim(), result: "success", metadata: { role: args.role },
    })
    return { ok: true as const }
  },
})

export const revokeRole = mutation({
  args: { adminToken: v.string(), targetUserId: v.id("users"), reason: v.string() },
  handler: async (ctx, args) => {
    const action = "staff.revoke"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.manage", action,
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
    const rec = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", args.targetUserId))
      .unique()
    if (!rec || !rec.active) return deny("NOT_STAFF")
    if (rec.ownerTier) return deny("OWNER_PROTECTED")
    if (staffRank(rec) >= actor.rank) return deny("RANK_TOO_LOW")

    await ctx.db.patch(rec._id, { active: false })
    await writeAudit(ctx, {
      actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
      reason: args.reason.trim(), result: "success", metadata: { role: rec.role },
    })
    return { ok: true as const }
  },
})

export const listStaff = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.view" })
    if (!staff) return null
    const rows = await ctx.db.query("staffRoles").collect()
    const active = rows.filter((r) => r.active)
    return Promise.all(
      active.map(async (r) => ({
        userId: r.userId,
        name: (await ctx.db.get(r.userId))?.name ?? null,
        role: r.role,
        ownerTier: r.ownerTier ?? null,
        grantedAt: r.grantedAt,
      })),
    )
  },
})
