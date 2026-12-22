// Append-only, hash-chained audit log.
// There is intentionally NO update/delete function for `auditLog`.
// Retention: rows are never removed by the application (minimum 1 year).
import { v } from "convex/values"
import { query } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import type { Id } from "./_generated/dataModel"
import { sha256Hex } from "./cryptoUtil"
import { queryGuard } from "./adminSession"

export type AuditEntry = {
  actorId?: Id<"users">
  action: string
  targetType?: string
  targetId?: string
  reason?: string
  result: "success" | "denied" | "error"
  metadata?: Record<string, unknown>
}

/**
 * Writes one audit row chained to the previous one. Never put secrets,
 * codes, full emails or message bodies in `metadata`.
 */
export async function writeAudit(ctx: MutationCtx, e: AuditEntry): Promise<void> {
  const last = await ctx.db
    .query("auditLog")
    .withIndex("by_createdAt")
    .order("desc")
    .first()
  const prevHash = last?.hash ?? "GENESIS"
  const createdAt = Math.max(Date.now(), last?.createdAt ?? 0)
  const metadata = e.metadata ? JSON.stringify(e.metadata).slice(0, 2000) : undefined
  const hash = await sha256Hex(
    JSON.stringify([
      prevHash, createdAt, e.actorId ?? null, e.action, e.targetType ?? null,
      e.targetId ?? null, e.reason ?? null, e.result, metadata ?? null,
    ]),
  )
  await ctx.db.insert("auditLog", {
    actorId: e.actorId,
    action: e.action,
    targetType: e.targetType,
    targetId: e.targetId,
    reason: e.reason,
    result: e.result,
    metadata,
    createdAt,
    prevHash,
    hash,
  })
}

export const list = query({
  args: { adminToken: v.string(), limit: v.optional(v.number()), action: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "audit.view" })
    if (!staff) return null
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200)
    const filter = args.action
    const rows = filter
      ? await ctx.db
          .query("auditLog")
          .withIndex("by_action", (q) => q.eq("action", filter))
          .order("desc")
          .take(limit)
      : await ctx.db.query("auditLog").withIndex("by_createdAt").order("desc").take(limit)
    return rows.map((r) => ({
      id: r._id,
      actorId: r.actorId,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      result: r.result,
      createdAt: r.createdAt,
    }))
  },
})

/** Recomputes the chain from the oldest row to detect tampering. */
export const verifyChain = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "audit.view" })
    if (!staff || staff.role !== "super_admin") return null
    const rows = await ctx.db
      .query("auditLog")
      .withIndex("by_createdAt")
      .order("asc")
      .take(2000)
    let prev = "GENESIS"
    for (const r of rows) {
      const expected = await sha256Hex(
        JSON.stringify([
          prev, r.createdAt, r.actorId ?? null, r.action, r.targetType ?? null,
          r.targetId ?? null, r.reason ?? null, r.result, r.metadata ?? null,
        ]),
      )
      if (r.prevHash !== prev || r.hash !== expected) {
        return { ok: false as const, checked: rows.length, brokenAt: r._id }
      }
      prev = r.hash
    }
    return { ok: true as const, checked: rows.length }
  },
})
