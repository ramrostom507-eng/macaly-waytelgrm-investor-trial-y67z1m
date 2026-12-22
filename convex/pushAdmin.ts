// Admin: push notification health. Server-enforced (2FA admin session).
// Never returns endpoints, tokens or keys: counts and safe error codes only.
import { v } from "convex/values"
import { query } from "./_generated/server"
import { queryGuard } from "./adminSession"
import { isFlagOn } from "./rbac"
import { fcmConfigured } from "./pushFcm"
import { vapidConfigured } from "./pushWeb"

const DAY = 24 * 3_600_000

export const status = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, perm: "settings.manage" })
    if (!staff) return null
    const devices = await ctx.db.query("pushDevices").take(5000)
    const count = { web: 0, android: 0, ios: 0, inactive: 0 }
    for (const d of devices) {
      if (!d.active) count.inactive++
      else count[d.platform]++
    }
    const since = Date.now() - DAY
    const rows = await ctx.db.query("pushDeliveries").withIndex("by_createdAt", (q) => q.gt("createdAt", since)).take(5000)
    const byProvider: Record<string, { sent: number; failed: number; gone: number; queued: number }> = {
      webpush: { sent: 0, failed: 0, gone: 0, queued: 0 },
      fcm: { sent: 0, failed: 0, gone: 0, queued: 0 },
    }
    const errors = new Map<string, number>()
    let oldestQueued: number | null = null
    for (const r of rows) {
      byProvider[r.provider][r.status]++
      if (r.status === "failed" || r.status === "gone") errors.set(r.errorCode ?? "UNKNOWN", (errors.get(r.errorCode ?? "UNKNOWN") ?? 0) + 1)
      if (r.status === "queued") oldestQueued = Math.min(oldestQueued ?? r.createdAt, r.createdAt)
    }
    const total = rows.length
    const sent = byProvider.webpush.sent + byProvider.fcm.sent
    return {
      enabled: await isFlagOn(ctx, "push_notifications"),
      config: { vapid: vapidConfigured(), fcm: fcmConfigured() },
      devices: count,
      last24h: { total, sent, successRate: total ? Math.round((sent / total) * 100) : null, byProvider },
      queuedAgeSeconds: oldestQueued ? Math.round((Date.now() - oldestQueued) / 1000) : null,
      topErrors: [...errors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([code, n]) => ({ code, count: n })),
    }
  },
})
