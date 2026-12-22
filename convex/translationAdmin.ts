// Admin: translation provider settings, health and self-test.
// Server-enforced like every admin endpoint (2FA admin session + permission).
// Secrets (API URL/key) are NEVER read back: only "is it configured" booleans.
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { mutation, query } from "./_generated/server"
import { queryGuard } from "./adminSession"
import { writeAudit } from "./audit"
import { guard } from "./guard"
import { validReason } from "./rbac"
import { activeProvider, configPresence } from "./translationEngine"

const providerValidator = v.union(v.literal("auto"), v.literal("wateel"), v.literal("llm"))
const TEST_COOLDOWN_MS = 30_000

export const status = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "settings.manage" })
    if (!staff) return null
    const settings = await ctx.db.query("translationSettings").first()
    const pref = settings?.provider ?? ("auto" as const)
    const recent = await ctx.db.query("translations").withIndex("by_requestedAt").order("desc").take(500)
    const codes = new Map<string, number>()
    let done = 0
    let failed = 0
    let pending = 0
    for (const r of recent) {
      if (r.status === "done") done++
      else if (r.status === "pending") pending++
      else {
        failed++
        const c = r.errorCode ?? "UNKNOWN"
        codes.set(c, (codes.get(c) ?? 0) + 1)
      }
    }
    return {
      preference: pref,
      activeProvider: activeProvider(pref),
      config: configPresence(),
      lastTest: settings?.lastTest ?? null,
      window: recent.length,
      done,
      failed,
      pending,
      topErrors: [...codes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code, count]) => ({ code, count })),
    }
  },
})

export const setProvider = mutation({
  args: { adminToken: v.string(), provider: providerValidator, reason: v.string() },
  handler: async (ctx, args) => {
    const action = "translation.set_provider"
    const g = await guard(ctx, {
      adminToken: args.adminToken, perm: "settings.manage", action, targetType: "setting",
      targetId: "translation", sensitive: true,
    })
    if (!g.ok) return g
    if (!validReason(args.reason)) {
      await writeAudit(ctx, {
        actorId: g.staff.userId, action, targetType: "setting", targetId: "translation",
        reason: args.reason, result: "denied", metadata: { error: "REASON_REQUIRED" },
      })
      return { ok: false as const, error: "REASON_REQUIRED" as const }
    }
    const row = await ctx.db.query("translationSettings").first()
    if (row) {
      await ctx.db.patch(row._id, { provider: args.provider, updatedBy: g.staff.userId, updatedAt: Date.now() })
    } else {
      await ctx.db.insert("translationSettings", {
        provider: args.provider, updatedBy: g.staff.userId, updatedAt: Date.now(),
      })
    }
    await writeAudit(ctx, {
      actorId: g.staff.userId, action, targetType: "setting", targetId: "translation",
      reason: args.reason.trim(), result: "success", metadata: { provider: args.provider },
    })
    return { ok: true as const }
  },
})

/** Starts one real test translation (costs one provider call; rate-limited). */
export const requestTest = mutation({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const action = "translation.self_test"
    const g = await guard(ctx, {
      adminToken: args.adminToken, perm: "settings.manage", action, targetType: "setting",
      targetId: "translation", sensitive: true,
    })
    if (!g.ok) return g
    const row = await ctx.db.query("translationSettings").first()
    if (row?.lastTest && Date.now() - row.lastTest.at < TEST_COOLDOWN_MS) {
      return { ok: false as const, error: "TOO_SOON" as const }
    }
    await ctx.scheduler.runAfter(0, internal.translationDiag.runTest, {})
    await writeAudit(ctx, { actorId: g.staff.userId, action, targetType: "setting", targetId: "translation", result: "success" })
    return { ok: true as const }
  },
})
