import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { internalMutation, mutation, query } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import { writeAudit } from "./audit"
import { guard, queryGuard } from "./guard"
import { FLAG_KEYS, type FlagKey, validReason } from "./rbac"

const flagKeyValidator = v.union(...FLAG_KEYS.map((k) => v.literal(k)))

async function upsert(
  ctx: MutationCtx,
  key: FlagKey,
  enabled: boolean,
  updatedBy?: import("./_generated/dataModel").Id<"users">,
) {
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique()
  if (row) await ctx.db.patch(row._id, { enabled, updatedBy, updatedAt: Date.now() })
  else await ctx.db.insert("featureFlags", { key, enabled, updatedBy, updatedAt: Date.now() })
}

/** Flag states for signed-in clients (flags are not secrets). Missing = false. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const out: Record<string, boolean> = {}
    for (const k of FLAG_KEYS) out[k] = false
    const rows = await ctx.db.query("featureFlags").collect()
    for (const r of rows) if (r.key in out) out[r.key] = r.enabled
    return out
  },
})

/** Flags that gate the security system itself: only an owner may change them. */
const OWNER_ONLY_FLAGS: FlagKey[] = [
  "owner_registration", "admin_rbac", "account_status", "require_phone_verification",
]

/** Staff view of flags with last-change info. */
export const listAdmin = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "settings.manage" })
    if (!staff) return null
    const rows = await ctx.db.query("featureFlags").collect()
    return FLAG_KEYS.map((k) => {
      const r = rows.find((x) => x.key === k)
      return {
        key: k,
        enabled: r?.enabled === true,
        updatedAt: r?.updatedAt ?? null,
        ownerOnly: OWNER_ONLY_FLAGS.includes(k),
      }
    })
  },
})

/** Staff toggle (super_admin only via the permission matrix). Audited, re-verified. */
export const setFlag = mutation({
  args: { adminToken: v.string(), key: flagKeyValidator, enabled: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    const g = await guard(ctx, {
      adminToken: args.adminToken,
      perm: "flags.manage",
      action: "flag.set",
      targetType: "flag",
      targetId: args.key,
      sensitive: true,
    })
    if (!g.ok) return g
    if (OWNER_ONLY_FLAGS.includes(args.key) && !g.staff.ownerTier) {
      await writeAudit(ctx, {
        actorId: g.staff.userId, action: "flag.set", targetType: "flag",
        targetId: args.key, result: "denied", metadata: { error: "OWNER_ONLY_FLAG" },
      })
      return { ok: false as const, error: "OWNER_ONLY_FLAG" as const }
    }
    if (!validReason(args.reason)) {
      await writeAudit(ctx, {
        actorId: g.staff.userId, action: "flag.set", targetType: "flag",
        targetId: args.key, result: "denied", metadata: { error: "REASON_REQUIRED" },
      })
      return { ok: false as const, error: "REASON_REQUIRED" as const }
    }
    await upsert(ctx, args.key, args.enabled, g.staff.userId)
    await writeAudit(ctx, {
      actorId: g.staff.userId, action: "flag.set", targetType: "flag",
      targetId: args.key, reason: args.reason.trim(), result: "success",
      metadata: { enabled: args.enabled },
    })
    return { ok: true as const }
  },
})

/**
 * Bootstrap/ops toggle. Internal: callable only from the Convex dashboard or
 * other server code, never from clients. Needed because the first owner cannot
 * exist before `owner_registration` is on.
 */
export const setFlagInternal = internalMutation({
  args: { key: flagKeyValidator, enabled: v.boolean() },
  handler: async (ctx, args) => {
    await upsert(ctx, args.key, args.enabled)
    await writeAudit(ctx, {
      action: "flag.set_internal", targetType: "flag", targetId: args.key,
      result: "success", metadata: { enabled: args.enabled },
    })
  },
})
