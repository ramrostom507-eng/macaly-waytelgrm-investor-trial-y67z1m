// Read endpoints for the admin dashboard. Every one requires a live
// 2FA-backed admin session plus the matching permission (checked on the server).
import { v } from "convex/values"
import { query } from "./_generated/server"
import { queryGuard } from "./adminSession"
import { ownerTierForPhone } from "./owners"

const CAP = 10_000

function maskPhone(p: string | undefined): string | null {
  if (!p) return null
  if (p.length <= 6) return "•••"
  return `${p.slice(0, 4)}•••${p.slice(-2)}`
}

export const overview = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "stats.view" })
    if (!staff) return null
    const cap = async (rows: Promise<unknown[]>) => {
      const n = (await rows).length
      return { count: Math.min(n, CAP), capped: n > CAP }
    }
    const [users, conversations, messages, calls] = await Promise.all([
      cap(ctx.db.query("users").take(CAP + 1)),
      cap(ctx.db.query("conversations").take(CAP + 1)),
      cap(ctx.db.query("messages").take(CAP + 1)),
      cap(ctx.db.query("calls").take(CAP + 1)),
    ])
    const openReports = (
      await ctx.db.query("reports").withIndex("by_status_and_createdAt", (q) => q.eq("status", "open")).take(CAP)
    ).length
    const staffCount = (await ctx.db.query("staffRoles").collect()).filter((r) => r.active).length
    const since = Date.now() - 24 * 60 * 60 * 1000
    const recentAudit = await ctx.db.query("auditLog").withIndex("by_createdAt", (q) => q.gt("createdAt", since)).take(CAP)
    return {
      users, conversations, messages, calls,
      openReports,
      staffCount,
      auditLast24h: recentAudit.length,
      deniedLast24h: recentAudit.filter((r) => r.result === "denied").length,
    }
  },
})

/** Metadata only: never conversations, messages or unmasked phone numbers. */
export const listUsers = query({
  args: { adminToken: v.string(), search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "users.view" })
    if (!staff) return null
    const term = args.search?.trim()
    let rows
    if (term) {
      const byPhone = await ctx.db.query("users").withIndex("phone", (q) => q.eq("phone", term)).take(5)
      const scan = await ctx.db.query("users").order("desc").take(500)
      const t = term.toLowerCase()
      const byName = scan.filter((u) => (u.name ?? "").toLowerCase().includes(t)).slice(0, 50)
      const seen = new Set<string>()
      rows = [...byPhone, ...byName].filter((u) => (seen.has(u._id) ? false : (seen.add(u._id), true)))
    } else {
      rows = await ctx.db.query("users").order("desc").take(50)
    }
    return Promise.all(rows.map(async (u) => {
      const staffRole = await ctx.db
        .query("staffRoles")
        .withIndex("by_user", (q) => q.eq("userId", u._id))
        .unique()
      return {
        id: u._id,
        name: u.name ?? null,
        phone: maskPhone(u.phone),
        status: u.accountStatus ?? ("active" as const),
        statusUntil: u.statusUntil ?? null,
        createdAt: u._creationTime,
        ownerProtected: !!staffRole?.ownerTier || !!(u.phone && ownerTierForPhone(u.phone)),
      }
    }))
  },
})
