// User-facing block/report foundation + staff report review.
// Moderators never browse chats: the only message content they can see is the
// limited `snapshot` captured when a member reports a message of a chat they
// belong to. Enforcement of blocks inside messaging is planned for 1C.
import { getActiveUserId } from "./enforce"
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import type { Id } from "./_generated/dataModel"
import { writeAudit } from "./audit"
import { guard, queryGuard } from "./guard"
import { isFlagOn, validReason } from "./rbac"

const MAX_REPORTS_PER_DAY = 10
const SNAPSHOT_MAX_CHARS = 500

export const blockUser = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "blocking"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    if (args.userId === me) return { ok: false as const, error: "SELF" as const }
    const target = await ctx.db.get(args.userId)
    if (!target) return { ok: false as const, error: "NOT_FOUND" as const }
    const existing = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", me).eq("blockedId", args.userId))
      .unique()
    if (!existing) {
      await ctx.db.insert("blocks", { blockerId: me, blockedId: args.userId, createdAt: Date.now() })
    }
    return { ok: true as const }
  },
})

export const unblockUser = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "blocking"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const existing = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", me).eq("blockedId", args.userId))
      .unique()
    if (existing) await ctx.db.delete(existing._id)
    return { ok: true as const }
  },
})

/** Only the caller's own block list. */
export const myBlocks = query({
  args: {},
  handler: async (ctx) => {
    const me = await getActiveUserId(ctx)
    if (!me) return null
    if (!(await isFlagOn(ctx, "blocking"))) return []
    const rows = await ctx.db
      .query("blocks")
      .withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", me))
      .collect()
    return rows.map((r) => r.blockedId)
  },
})

export const reportUser = mutation({
  args: {
    reportedId: v.id("users"),
    category: v.union(
      v.literal("spam"), v.literal("harassment"), v.literal("scam"),
      v.literal("inappropriate"), v.literal("impersonation"), v.literal("other"),
    ),
    details: v.optional(v.string()),
    messageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args) => {
    const me = await getActiveUserId(ctx)
    if (!me) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "reporting"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    if (args.reportedId === me) return { ok: false as const, error: "SELF" as const }
    const reported = await ctx.db.get(args.reportedId)
    if (!reported) return { ok: false as const, error: "NOT_FOUND" as const }

    const since = Date.now() - 24 * 60 * 60 * 1000
    const recent = await ctx.db
      .query("reports")
      .withIndex("by_reporter_and_createdAt", (q) => q.eq("reporterId", me).gt("createdAt", since))
      .collect()
    if (recent.length >= MAX_REPORTS_PER_DAY) return { ok: false as const, error: "RATE_LIMITED" as const }

    let conversationId: Id<"conversations"> | undefined
    let snapshot:
      | { kind: string; text?: string; senderId: typeof args.reportedId; sentAt: number }
      | undefined
    if (args.messageId) {
      const msg = await ctx.db.get(args.messageId)
      if (!msg || msg.senderId !== args.reportedId || msg.deletedAt !== undefined) {
        return { ok: false as const, error: "BAD_MESSAGE" as const }
      }
      // The reporter must themselves be a member of that conversation.
      const membership = await ctx.db
        .query("members")
        .withIndex("by_conversation_and_user", (q) =>
          q.eq("conversationId", msg.conversationId).eq("userId", me),
        )
        .unique()
      if (!membership) return { ok: false as const, error: "BAD_MESSAGE" as const }
      conversationId = msg.conversationId
      snapshot = {
        kind: msg.kind,
        text: msg.text ? msg.text.slice(0, SNAPSHOT_MAX_CHARS) : undefined,
        senderId: msg.senderId,
        sentAt: msg._creationTime,
      }
    }

    const id = await ctx.db.insert("reports", {
      reporterId: me,
      reportedId: args.reportedId,
      conversationId,
      messageId: args.messageId,
      category: args.category,
      details: args.details?.trim().slice(0, 500) || undefined,
      snapshot,
      status: "open",
      createdAt: Date.now(),
    })
    await writeAudit(ctx, {
      actorId: me, action: "report.create", targetType: "user", targetId: args.reportedId,
      result: "success", metadata: { category: args.category, withSnapshot: !!snapshot },
    })
    return { ok: true as const, reportId: id }
  },
})

/** Staff list — metadata only, never message content. */
export const listReports = query({
  args: {
    adminToken: v.string(),
    status: v.optional(v.union(v.literal("open"), v.literal("reviewing"), v.literal("resolved"), v.literal("dismissed"))),
  },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "reporting", perm: "reports.view" })
    if (!staff) return null
    const status = args.status ?? "open"
    const rows = await ctx.db
      .query("reports")
      .withIndex("by_status_and_createdAt", (q) => q.eq("status", status))
      .order("desc")
      .take(100)
    return rows.map((r) => ({
      id: r._id, reportedId: r.reportedId, category: r.category,
      hasSnapshot: !!r.snapshot, status: r.status, createdAt: r.createdAt,
    }))
  },
})

/** Reveals the limited snapshot. This is a sensitive disclosure → always audited. */
export const openReport = mutation({
  args: { adminToken: v.string(), reportId: v.id("reports") },
  handler: async (ctx, args) => {
    const action = "report.view_snapshot"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "reporting", perm: "reports.view", action,
      targetType: "report", targetId: args.reportId,
    })
    if (!g.ok) return g
    const report = await ctx.db.get(args.reportId)
    if (!report) return { ok: false as const, error: "NOT_FOUND" as const }
    if (report.status === "open") {
      await ctx.db.patch(report._id, { status: "reviewing", reviewedBy: g.staff.userId })
    }
    await writeAudit(ctx, {
      actorId: g.staff.userId, action, targetType: "report", targetId: report._id,
      result: "success", metadata: { disclosedSnapshot: !!report.snapshot },
    })
    return {
      ok: true as const,
      report: {
        id: report._id, reportedId: report.reportedId, category: report.category,
        details: report.details ?? null, snapshot: report.snapshot ?? null,
        status: report.status === "open" ? ("reviewing" as const) : report.status,
      },
    }
  },
})

export const resolveReport = mutation({
  args: {
    adminToken: v.string(),
    reportId: v.id("reports"),
    outcome: v.union(v.literal("resolved"), v.literal("dismissed")),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const action = "report.resolve"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "reporting", perm: "reports.review", action,
      targetType: "report", targetId: args.reportId,
    })
    if (!g.ok) return g
    if (!validReason(args.reason)) {
      await writeAudit(ctx, {
        actorId: g.staff.userId, action, targetType: "report", targetId: args.reportId,
        reason: args.reason, result: "denied", metadata: { error: "REASON_REQUIRED" },
      })
      return { ok: false as const, error: "REASON_REQUIRED" as const }
    }
    const report = await ctx.db.get(args.reportId)
    if (!report || report.status === "resolved" || report.status === "dismissed") {
      return { ok: false as const, error: "NOT_OPEN" as const }
    }
    await ctx.db.patch(report._id, {
      status: args.outcome, reviewedBy: g.staff.userId, resolvedAt: Date.now(),
    })
    await writeAudit(ctx, {
      actorId: g.staff.userId, action, targetType: "report", targetId: report._id,
      reason: args.reason.trim(), result: "success", metadata: { outcome: args.outcome },
    })
    return { ok: true as const }
  },
})

