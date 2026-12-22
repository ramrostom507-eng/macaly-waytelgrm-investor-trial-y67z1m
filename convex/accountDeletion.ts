// Account deletion.
//
// Safe by design:
//  * Two steps: the person requests deletion (typed confirmation), the account
//    keeps working for a 7-day grace period and the request can be cancelled.
//  * Staff and owners cannot delete themselves here (a superior must remove
//    their role first), so ownership can never be lost by accident.
//  * Execution is batched and idempotent. It removes login data, memberships in
//    groups, contacts and blocks, and anonymises the profile. The user row stays
//    as an anonymous tombstone ("deleted account") so other people's chats,
//    reports and the audit log never point at a missing record.
//  * Other people's data is never touched: the messages this person SENT stay in
//    the chats of the people who received them, unless the person explicitly
//    chose "also erase my messages" (then they are erased for everyone, exactly
//    like "delete for everyone" does).
import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { internalMutation, mutation, query } from "./_generated/server"
import { writeAudit } from "./audit"

export const DELETION_GRACE_MS = 7 * 24 * 60 * 60 * 1000
const DELETED_NAME = "حساب محذوف · Deleted account"
const CONFIRM_WORDS = ["DELETE", "حذف"]

export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    return { scheduledFor: user?.deletionScheduledFor ?? null }
  },
})

export const request = mutation({
  args: { confirm: v.string(), eraseMessages: v.boolean() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const user = await ctx.db.get(userId)
    if (!user || user.deletedAt !== undefined) return { status: "unauthenticated" as const }
    if (!CONFIRM_WORDS.includes(args.confirm.trim())) return { status: "bad_confirmation" as const }

    const staff = await ctx.db.query("staffRoles").withIndex("by_user", (q) => q.eq("userId", userId)).unique()
    if (staff?.active) {
      await writeAudit(ctx, { actorId: userId, action: "account.delete_request", result: "denied", metadata: { why: "staff_account" } })
      return { status: "staff_account" as const }
    }
    if (user.deletionScheduledFor !== undefined) {
      return { status: "ok" as const, scheduledFor: user.deletionScheduledFor }
    }
    const due = Date.now() + DELETION_GRACE_MS
    await ctx.db.patch(userId, { deletionScheduledFor: due })
    await ctx.scheduler.runAt(due, internal.accountDeletion.execute, {
      userId, due, erase: args.eraseMessages, phase: "auth",
    })
    await writeAudit(ctx, {
      actorId: userId, action: "account.delete_request", result: "success",
      metadata: { eraseMessages: args.eraseMessages },
    })
    return { status: "ok" as const, scheduledFor: due }
  },
})

export const cancel = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const user = await ctx.db.get(userId)
    if (!user || user.deletionScheduledFor === undefined) return { status: "nothing_scheduled" as const }
    await ctx.db.patch(userId, { deletionScheduledFor: undefined })
    await writeAudit(ctx, { actorId: userId, action: "account.delete_cancel", result: "success" })
    return { status: "ok" as const }
  },
})

const phase = v.union(v.literal("auth"), v.literal("erase"), v.literal("relations"), v.literal("stories"), v.literal("finalize"))

export const execute = internalMutation({
  args: {
    userId: v.id("users"),
    due: v.number(),
    erase: v.boolean(),
    phase,
    // cursors for the batched phases
    mCursor: v.optional(v.union(v.string(), v.null())),
    convId: v.optional(v.union(v.id("conversations"), v.null())),
    msgCursor: v.optional(v.union(v.string(), v.null())),
    sCursor: v.optional(v.union(v.string(), v.null())),
    viewStoryId: v.optional(v.id("stories")),
    viewCursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId)
    // Cancelled, already done, re-requested with a different date, or too early: do nothing.
    if (!user || user.deletedAt !== undefined || user.deletionScheduledFor !== args.due) return
    if (Date.now() < args.due) return
    const staff = await ctx.db.query("staffRoles").withIndex("by_user", (q) => q.eq("userId", args.userId)).unique()
    if (staff?.active) return // became staff meanwhile: never delete an owner/staff account

    const base = { userId: args.userId, due: args.due, erase: args.erase }
    const next = (p: typeof args.phase, extra: Record<string, unknown> = {}) =>
      ctx.scheduler.runAfter(0, internal.accountDeletion.execute, { ...base, phase: p, ...extra } as never)

    if (args.phase === "auth") {
      const sessions = await ctx.db.query("authSessions").withIndex("userId", (q) => q.eq("userId", args.userId)).take(50)
      for (const s of sessions) {
        const tokens = await ctx.db.query("authRefreshTokens").withIndex("sessionId", (q) => q.eq("sessionId", s._id)).collect()
        for (const t of tokens) await ctx.db.delete(t._id)
        await ctx.db.delete(s._id)
      }
      const accounts = await ctx.db.query("authAccounts").withIndex("userIdAndProvider", (q) => q.eq("userId", args.userId)).take(50)
      for (const a of accounts) {
        const codes = await ctx.db.query("authVerificationCodes").withIndex("accountId", (q) => q.eq("accountId", a._id)).take(100)
        for (const c of codes) await ctx.db.delete(c._id)
        await ctx.db.delete(a._id)
      }
      if (sessions.length === 50 || accounts.length === 50) return void (await next("auth"))
      return void (await next(args.erase ? "erase" : "relations"))
    }

    if (args.phase === "erase") {
      // One conversation at a time, 100 messages per run.
      if (!args.convId) {
        const page = await ctx.db
          .query("members")
          .withIndex("by_user_and_lastMessageAt", (q) => q.eq("userId", args.userId))
          .paginate({ numItems: 1, cursor: args.mCursor ?? null })
        if (page.page.length === 0) return void (await next("relations"))
        return void (await next("erase", { mCursor: page.continueCursor, convId: page.page[0].conversationId, msgCursor: null }))
      }
      const page = await ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) => q.eq("conversationId", args.convId as Id<"conversations">))
        .paginate({ numItems: 100, cursor: args.msgCursor ?? null })
      for (const m of page.page) {
        if (m.senderId !== args.userId || m.deletedAt !== undefined) continue
        await ctx.db.patch(m._id, {
          deletedAt: Date.now(), text: undefined, fileId: undefined, fileName: undefined,
          fileType: undefined, fileSize: undefined, sourceLang: undefined,
        })
        const rows = await ctx.db.query("translations").withIndex("by_message_and_lang", (q) => q.eq("messageId", m._id)).take(100)
        for (const r of rows) await ctx.db.delete(r._id)
        if (m.fileId) await ctx.scheduler.runAfter(0, internal.appFiles.purgeOwnedFile, { fileId: m.fileId, userId: args.userId })
      }
      if (!page.isDone) return void (await next("erase", { mCursor: args.mCursor ?? null, convId: args.convId, msgCursor: page.continueCursor }))
      const convo = await ctx.db.get(args.convId as Id<"conversations">)
      if (convo?.lastMessageSenderId === args.userId) {
        await ctx.db.patch(convo._id, { lastMessagePreview: undefined })
      }
      return void (await next("erase", { mCursor: args.mCursor ?? null, convId: null, msgCursor: null }))
    }

    if (args.phase === "relations") {
      // Group memberships go (an admin is promoted if needed); direct chats keep
      // the row so the other person still sees the chat, with "deleted account".
      const page = await ctx.db
        .query("members")
        .withIndex("by_user_and_lastMessageAt", (q) => q.eq("userId", args.userId))
        .paginate({ numItems: 100, cursor: args.mCursor ?? null })
      for (const m of page.page) {
        const convo = await ctx.db.get(m.conversationId)
        if (!convo || convo.type !== "group") continue
        await ctx.db.delete(m._id)
        const rest = await ctx.db.query("members").withIndex("by_conversation", (q) => q.eq("conversationId", convo._id)).take(500)
        if (rest.length > 0 && !rest.some((r) => r.role === "admin")) {
          const first = [...rest].sort((a, b) => a.joinedAt - b.joinedAt)[0]
          await ctx.db.patch(first._id, { role: "admin" })
        }
      }
      if (!page.isDone) return void (await next("relations", { mCursor: page.continueCursor }))

      for (const c of await ctx.db.query("contacts").withIndex("by_owner", (q) => q.eq("ownerId", args.userId)).take(1000)) await ctx.db.delete(c._id)
      for (const c of await ctx.db.query("contacts").withIndex("by_contactUserId", (q) => q.eq("contactUserId", args.userId)).take(1000)) await ctx.db.delete(c._id)
      for (const b of await ctx.db.query("blocks").withIndex("by_blocker_and_blocked", (q) => q.eq("blockerId", args.userId)).take(1000)) await ctx.db.delete(b._id)
      for (const b of await ctx.db.query("blocks").withIndex("by_blocked", (q) => q.eq("blockedId", args.userId)).take(1000)) await ctx.db.delete(b._id)
      // Phone-verification requests hold the phone number: erase them too.
      for (const r of await ctx.db.query("otpRequests").withIndex("by_user_and_createdAt", (q) => q.eq("userId", args.userId)).take(500)) {
        await ctx.db.delete(r._id)
      }
      for (const d of await ctx.db.query("pushDevices").withIndex("by_user", (q) => q.eq("userId", args.userId)).take(100)) await ctx.db.delete(d._id)
      for (const d of await ctx.db.query("pushDeliveries").withIndex("by_user_and_createdAt", (q) => q.eq("userId", args.userId)).take(500)) await ctx.db.delete(d._id)
      return void (await next("stories", { sCursor: null, viewStoryId: undefined, viewCursor: null }))
    }

    if (args.phase === "stories") {
      // Process one story at a time so its potentially large view list can be
      // removed in bounded pages without losing the parent-story cursor.
      if (args.viewStoryId) {
        const views = await ctx.db
          .query("storyViews")
          .withIndex("by_story", (q) => q.eq("storyId", args.viewStoryId!))
          .paginate({ numItems: 100, cursor: args.viewCursor ?? null })
        for (const view of views.page) await ctx.db.delete(view._id)
        if (!views.isDone) {
          return void (await next("stories", {
            sCursor: args.sCursor ?? null,
            viewStoryId: args.viewStoryId,
            viewCursor: views.continueCursor,
          }))
        }

        const story = await ctx.db.get(args.viewStoryId)
        if (story?.mediaFileId) {
          await ctx.scheduler.runAfter(0, internal.appFiles.purgeOwnedFile, {
            fileId: story.mediaFileId,
            userId: args.userId,
          })
        }
        if (story) await ctx.db.delete(story._id)
        return void (await next("stories", {
          sCursor: args.sCursor ?? null,
          viewStoryId: undefined,
          viewCursor: null,
        }))
      }

      const stories = await ctx.db
        .query("stories")
        .withIndex("by_user_and_createdAt", (q) => q.eq("userId", args.userId))
        .paginate({ numItems: 1, cursor: args.sCursor ?? null })
      if (stories.page.length === 0) return void (await next("finalize"))
      return void (await next("stories", {
        sCursor: stories.continueCursor,
        viewStoryId: stories.page[0]._id,
        viewCursor: null,
      }))
    }

    // finalize: anonymise the profile (the row itself stays as a tombstone)
    if (user.avatarFileId) await ctx.scheduler.runAfter(0, internal.appFiles.purgeOwnedFile, { fileId: user.avatarFileId, userId: args.userId })
    await ctx.db.patch(args.userId, {
      name: DELETED_NAME, phone: undefined, email: undefined, image: undefined,
      avatarUrl: undefined, avatarFileId: undefined, bio: undefined, language: undefined,
      translationView: undefined, emailVerificationTime: undefined, phoneVerificationTime: undefined,
      deletionScheduledFor: undefined, deletedAt: Date.now(),
    })
    await writeAudit(ctx, { actorId: args.userId, action: "account.deleted", result: "success", metadata: { erasedMessages: args.erase } })
  },
})
