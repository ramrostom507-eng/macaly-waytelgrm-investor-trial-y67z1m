import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { guard, queryGuard } from "./guard"
import { writeAudit } from "./audit"
import { validReason } from "./rbac"

const CONTROL_KEY = "global"

/** Public, minimal status so the app can show maintenance before sign-in. */
export const publicStatus = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("appControl")
      .withIndex("by_key", (q) => q.eq("key", CONTROL_KEY))
      .unique()
    return {
      paused: row?.paused === true,
      message: row?.message ?? null,
    }
  },
})

/** Only the primary owner can view and change the global service switch. */
export const adminStatus = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "settings.manage" })
    if (!staff || staff.ownerTier !== "primary") return null
    const row = await ctx.db
      .query("appControl")
      .withIndex("by_key", (q) => q.eq("key", CONTROL_KEY))
      .unique()
    return {
      paused: row?.paused === true,
      message: row?.message ?? "",
      updatedAt: row?.updatedAt ?? null,
    }
  },
})

export const setPaused = mutation({
  args: {
    adminToken: v.string(),
    paused: v.boolean(),
    message: v.optional(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const action = args.paused ? "app.pause" : "app.resume"
    const g = await guard(ctx, {
      adminToken: args.adminToken,
      perm: "settings.manage",
      action,
      targetType: "app",
      targetId: CONTROL_KEY,
      sensitive: true,
    })
    if (!g.ok) return g
    if (g.staff.ownerTier !== "primary") {
      await writeAudit(ctx, {
        actorId: g.staff.userId,
        action,
        targetType: "app",
        targetId: CONTROL_KEY,
        result: "denied",
        metadata: { error: "PRIMARY_OWNER_ONLY" },
      })
      return { ok: false as const, error: "PRIMARY_OWNER_ONLY" as const }
    }
    if (!validReason(args.reason)) {
      await writeAudit(ctx, {
        actorId: g.staff.userId,
        action,
        targetType: "app",
        targetId: CONTROL_KEY,
        result: "denied",
        metadata: { error: "REASON_REQUIRED" },
      })
      return { ok: false as const, error: "REASON_REQUIRED" as const }
    }
    const message = args.paused ? args.message?.trim().slice(0, 240) || undefined : undefined
    const existing = await ctx.db
      .query("appControl")
      .withIndex("by_key", (q) => q.eq("key", CONTROL_KEY))
      .unique()
    const now = Date.now()
    const values = { paused: args.paused, message, changedBy: g.staff.userId, updatedAt: now }
    if (existing) await ctx.db.patch(existing._id, values)
    else await ctx.db.insert("appControl", { key: CONTROL_KEY, ...values })
    await writeAudit(ctx, {
      actorId: g.staff.userId,
      action,
      targetType: "app",
      targetId: CONTROL_KEY,
      reason: args.reason.trim(),
      result: "success",
      metadata: { paused: args.paused, message: message ?? null },
    })
    return { ok: true as const }
  },
})
