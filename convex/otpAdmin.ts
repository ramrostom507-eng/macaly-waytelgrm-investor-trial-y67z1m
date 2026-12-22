// Admin: SMS routing, budgets and health. Server-enforced (2FA admin session).
// Provider secrets are never returned: only "configured yes/no".
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { queryGuard } from "./adminSession"
import { writeAudit } from "./audit"
import { guard } from "./guard"
import { validReason } from "./rbac"
import { DEFAULT_DAILY_CAP } from "./otp"
import { KNOWN_PROVIDERS, providerConfigured } from "./smsProviders"

const DAY = 24 * 3_600_000

export const status = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "sms.manage" })
    if (!staff) return null
    const settings = await ctx.db.query("otpSettings").first()
    const rows = await ctx.db.query("otpRequests").withIndex("by_country_and_createdAt").order("desc").take(1000)
    const since = Date.now() - DAY
    const byCountry = new Map<string, { requested: number; sent: number; failed: number; verified: number }>()
    const errors = new Map<string, number>()
    for (const r of rows) {
      if (r.createdAt < since) continue
      const c = byCountry.get(r.country) ?? { requested: 0, sent: 0, failed: 0, verified: 0 }
      c.requested++
      if (r.status === "sent") c.sent++
      if (r.status === "verified") { c.sent++; c.verified++ }
      if (r.status === "failed") { c.failed++; errors.set(r.errorCode ?? "UNKNOWN", (errors.get(r.errorCode ?? "UNKNOWN") ?? 0) + 1) }
      byCountry.set(r.country, c)
    }
    return {
      providers: KNOWN_PROVIDERS.filter((p) => p !== "test").map((p) => ({ name: p, configured: providerConfigured(p) })),
      order: settings?.providers ?? ["infobip", "vonage", "http"],
      dailyCapPerCountry: settings?.dailyCapPerCountry ?? DEFAULT_DAILY_CAP,
      blockedCountries: settings?.blockedCountries ?? [],
      last24h: [...byCountry.entries()].map(([country, s]) => ({ country, ...s })).sort((a, b) => b.requested - a.requested),
      topErrors: [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([code, count]) => ({ code, count })),
    }
  },
})

export const setSettings = mutation({
  args: {
    adminToken: v.string(),
    providers: v.array(v.string()),
    dailyCapPerCountry: v.number(),
    blockedCountries: v.array(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const action = "sms.set_settings"
    const g = await guard(ctx, {
      adminToken: args.adminToken, perm: "sms.manage", action, targetType: "setting", targetId: "sms", sensitive: true,
    })
    if (!g.ok) return g
    const deny = async (error: string) => {
      await writeAudit(ctx, { actorId: g.staff.userId, action, targetType: "setting", targetId: "sms", reason: args.reason, result: "denied", metadata: { error } })
      return { ok: false as const, error }
    }
    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    const providers = [...new Set(args.providers)].filter((p) => p !== "test")
    if (providers.some((p) => !(KNOWN_PROVIDERS as readonly string[]).includes(p))) return deny("UNKNOWN_PROVIDER")
    if (!Number.isInteger(args.dailyCapPerCountry) || args.dailyCapPerCountry < 1 || args.dailyCapPerCountry > 100_000) return deny("BAD_CAP")
    const blocked = [...new Set(args.blockedCountries.map((c) => c.trim().toUpperCase()))]
    if (blocked.some((c) => !/^[A-Z]{2}$/.test(c))) return deny("BAD_COUNTRY")
    const row = await ctx.db.query("otpSettings").first()
    const value = { providers, dailyCapPerCountry: args.dailyCapPerCountry, blockedCountries: blocked, updatedBy: g.staff.userId, updatedAt: Date.now() }
    if (row) await ctx.db.patch(row._id, value)
    else await ctx.db.insert("otpSettings", value)
    await writeAudit(ctx, {
      actorId: g.staff.userId, action, targetType: "setting", targetId: "sms", reason: args.reason.trim(), result: "success",
      metadata: { providers, cap: args.dailyCapPerCountry, blocked },
    })
    return { ok: true as const }
  },
})
