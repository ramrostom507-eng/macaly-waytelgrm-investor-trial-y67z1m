import { getActiveUserId as getAuthUserId, isBlockedBetween, mayInteract } from "./enforce"
import { isAccountActive } from "./rbac"
import { v } from "convex/values"
import type { Id } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { normalizePhone } from "./phone"

const MAX_GROUP_MEMBERS = 256

async function getMembership(
  ctx: QueryCtx,
  conversationId: Id<"conversations">,
  userId: Id<"users">,
) {
  return ctx.db
    .query("members")
    .withIndex("by_conversation_and_user", (q) =>
      q.eq("conversationId", conversationId).eq("userId", userId),
    )
    .unique()
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const memberships = await ctx.db
      .query("members")
      .withIndex("by_user_and_lastMessageAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100)

    const items: Array<{
      conversationId: Id<"conversations">
      type: "direct" | "group"
      title: string
      subtitle: string
      avatarUrl: string
      lastMessageAt: number
      lastMessagePreview: string
      lastMessageKind: "text" | "image" | "file"
      lastFromMe: boolean
      unreadCount: number
      /** Until when this chat is muted for the caller (null = not muted). Lets the app skip in-app sounds. */
      mutedUntil: number | null
    }> = []
    const row = (item: (typeof items)[number]) => item
    // Chats are read in parallel; Promise.all keeps the membership order.
    const rows = await Promise.all(memberships.map(async (m) => {
      // "Delete chat": hidden until a newer message arrives.
      if (m.hiddenAt !== undefined && m.lastMessageAt <= m.hiddenAt) return null
      const convo = await ctx.db.get(m.conversationId)
      if (!convo) return null
      let title = convo.title ?? ""
      let subtitle = ""
      let avatarUrl = ""
      if (convo.type === "direct") {
        const others = await ctx.db
          .query("members")
          .withIndex("by_conversation", (q) =>
            q.eq("conversationId", convo._id),
          )
          .take(2)
        const other = others.find((o) => o.userId !== userId)
        const otherUser = other ? await ctx.db.get(other.userId) : null
        title = otherUser?.name || otherUser?.phone || ""
        subtitle = otherUser?.phone ?? ""
        avatarUrl = otherUser?.avatarUrl ?? ""
      } else {
        avatarUrl = convo.avatarUrl ?? ""
      }
      return row({
        conversationId: convo._id,
        type: convo.type,
        title,
        subtitle,
        avatarUrl,
        lastMessageAt: convo.lastMessageAt,
        lastMessagePreview: convo.lastMessagePreview ?? "",
        lastMessageKind: convo.lastMessageKind ?? ("text" as const),
        lastFromMe: convo.lastMessageSenderId === userId,
        unreadCount: m.unreadCount,
        mutedUntil: m.mutedUntil ?? null,
      })
    }))
    for (const item of rows) if (item) items.push(item)
    return items
  },
})

export const get = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const membership = await getMembership(ctx, args.conversationId, userId)
    if (!membership) return null
    const convo = await ctx.db.get(args.conversationId)
    if (!convo) return null
    const memberDocs = await ctx.db
      .query("members")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .take(MAX_GROUP_MEMBERS)
    const members: Array<{
      userId: Id<"users">
      name: string
      phone: string
      bio: string
      avatarUrl: string
      role: "admin" | "member"
      isOnline: boolean
    }> = []
    for (const m of memberDocs) {
      const u = await ctx.db.get(m.userId)
      members.push({
        userId: m.userId,
        name: u?.name ?? "",
        phone: u?.phone ?? "",
        bio: u?.bio ?? "",
        avatarUrl: u?.avatarUrl ?? "",
        role: m.role,
        isOnline: (u?.lastActiveAt ?? 0) > Date.now() - 90_000,
      })
    }
    let title = convo.title ?? ""
    if (convo.type === "direct") {
      const other = members.find((m) => m.userId !== userId)
      title = other?.name || other?.phone || ""
    }
    return {
      _id: convo._id,
      type: convo.type,
      title,
      avatarUrl: convo.type === "group" ? convo.avatarUrl ?? "" : "",
      members,
      meId: userId,
      mySettings: { mutedUntil: membership.mutedUntil ?? null, favorite: membership.favorite ?? false, chatTheme: membership.chatTheme ?? "default" },
      disappearingAfterMs: convo.disappearingAfterMs ?? 0,
    }
  },
})

export const startDirect = mutation({
  args: { phone: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    if (!(await mayInteract(ctx, userId))) return { status: "unverified" as const }
    const phone = normalizePhone(args.phone)
    if (!phone) return { status: "invalid" as const }
    const other = await ctx.db
      .query("users")
      .withIndex("phone", (q) => q.eq("phone", phone))
      .unique()
    if (!other) return { status: "not_found" as const }
    if (other._id === userId) return { status: "self" as const }
    // Suspended/banned accounts and blocked pairs are simply unreachable.
    if (!isAccountActive(other)) return { status: "not_found" as const }
    if (await isBlockedBetween(ctx, userId, other._id)) {
      return { status: "unavailable" as const }
    }

    const directKey = [userId, other._id].sort().join("_")
    const existing = await ctx.db
      .query("conversations")
      .withIndex("by_directKey", (q) => q.eq("directKey", directKey))
      .unique()
    if (existing) {
      const mine = await getMembership(ctx, existing._id, userId)
      if (mine && mine.hiddenAt !== undefined) {
        await ctx.db.patch(mine._id, { hiddenAt: undefined })
      }
      return { status: "ok" as const, conversationId: existing._id }
    }
    const now = Date.now()
    const conversationId = await ctx.db.insert("conversations", {
      type: "direct",
      createdBy: userId,
      directKey,
      lastMessageAt: now,
    })
    for (const uid of [userId, other._id]) {
      await ctx.db.insert("members", {
        conversationId,
        userId: uid,
        role: "member",
        joinedAt: now,
        lastMessageAt: now,
        unreadCount: 0,
      })
    }
    return { status: "ok" as const, conversationId }
  },
})

export const createGroup = mutation({
  args: { title: v.string(), phones: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    if (!(await mayInteract(ctx, userId))) return { status: "unverified" as const }
    const title = args.title.trim().slice(0, 80)
    if (!title) return { status: "no_title" as const }

    const memberIds = new Set<Id<"users">>()
    const missing: string[] = []
    for (const raw of args.phones) {
      if (!raw.trim()) continue
      const phone = normalizePhone(raw)
      if (!phone) {
        missing.push(raw.trim())
        continue
      }
      const u = await ctx.db
        .query("users")
        .withIndex("phone", (q) => q.eq("phone", phone))
        .unique()
      if (!u || !isAccountActive(u)) missing.push(phone)
      else if (u._id !== userId) memberIds.add(u._id)
    }
    if (missing.length > 0) return { status: "missing" as const, missing }
    if (memberIds.size === 0) return { status: "no_members" as const }
    if (memberIds.size + 1 > MAX_GROUP_MEMBERS) {
      return { status: "too_many" as const }
    }

    const now = Date.now()
    const conversationId = await ctx.db.insert("conversations", {
      type: "group",
      title,
      createdBy: userId,
      lastMessageAt: now,
    })
    await ctx.db.insert("members", {
      conversationId,
      userId,
      role: "admin",
      joinedAt: now,
      lastMessageAt: now,
      unreadCount: 0,
    })
    for (const uid of memberIds) {
      await ctx.db.insert("members", {
        conversationId,
        userId: uid,
        role: "member",
        joinedAt: now,
        lastMessageAt: now,
        unreadCount: 0,
      })
    }
    return { status: "ok" as const, conversationId }
  },
})

export const updateMySettings = mutation({
  args: {
    conversationId: v.id("conversations"),
    mutedUntil: v.optional(v.union(v.number(), v.null())),
    favorite: v.optional(v.boolean()),
    chatTheme: v.optional(v.string()),
    disappearingAfterMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine) return { status: "not_member" as const }
    const patch: { mutedUntil?: number; favorite?: boolean; chatTheme?: string } = {}
    if (args.mutedUntil !== undefined) patch.mutedUntil = args.mutedUntil ?? undefined
    if (args.favorite !== undefined) patch.favorite = args.favorite
    if (args.chatTheme !== undefined) patch.chatTheme = ["default", "ocean", "forest", "sunset"].includes(args.chatTheme) ? args.chatTheme : "default"
    if (Object.keys(patch).length) await ctx.db.patch(mine._id, patch)
    if (args.disappearingAfterMs !== undefined) {
      if (![0, 86400000, 604800000, 7776000000].includes(args.disappearingAfterMs)) return { status: "invalid_duration" as const }
      await ctx.db.patch(args.conversationId, { disappearingAfterMs: args.disappearingAfterMs || undefined })
    }
    return { status: "ok" as const }
  },
})

export const markRead = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const m = await ctx.db
      .query("members")
      .withIndex("by_conversation_and_user", (q) =>
        q.eq("conversationId", args.conversationId).eq("userId", userId),
      )
      .unique()
    if (m) await ctx.db.patch(m._id, { unreadCount: 0, lastReadAt: Date.now() })
    return null
  },
})

/** Group admin adds registered people (by phone number) to a group. */
export const addMembers = mutation({
  args: { conversationId: v.id("conversations"), phones: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return { status: "not_group" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine) return { status: "forbidden" as const }
    if (mine.role !== "admin") return { status: "forbidden" as const }

    const existing = await ctx.db
      .query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .take(MAX_GROUP_MEMBERS + 1)
    const already = new Set(existing.map((m) => m.userId))

    const toAdd = new Map<Id<"users">, string>()
    const missing: string[] = []
    for (const raw of args.phones.slice(0, 50)) {
      if (!raw.trim()) continue
      const phone = normalizePhone(raw)
      if (!phone) {
        missing.push(raw.trim())
        continue
      }
      const u = await ctx.db
        .query("users")
        .withIndex("phone", (q) => q.eq("phone", phone))
        .unique()
      if (!u || !isAccountActive(u)) missing.push(phone)
      else if (!already.has(u._id)) toAdd.set(u._id, u.name || u.phone || "")
    }
    if (missing.length > 0) return { status: "missing" as const, missing }
    if (toAdd.size === 0) return { status: "nothing_to_add" as const }
    if (existing.length + toAdd.size > MAX_GROUP_MEMBERS) {
      return { status: "too_many" as const }
    }
    const now = Date.now()
    for (const uid of toAdd.keys()) {
      await ctx.db.insert("members", {
        conversationId: args.conversationId,
        userId: uid,
        role: "member",
        joinedAt: now,
        lastMessageAt: convo.lastMessageAt,
        unreadCount: 0,
      })
    }
    return { status: "ok" as const, added: Array.from(toAdd.values()) }
  },
})

/** Group admin removes a member (not themselves: use `leave`). */
export const removeMember = mutation({
  args: { conversationId: v.id("conversations"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return { status: "not_group" as const }
    if (args.userId === userId) return { status: "use_leave" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine || mine.role !== "admin") return { status: "forbidden" as const }
    const target = await getMembership(ctx, args.conversationId, args.userId)
    if (!target) return { status: "not_member" as const }
    // Only the group creator may remove another admin.
    if (target.role === "admin" && convo.createdBy !== userId) {
      return { status: "forbidden" as const }
    }
    await ctx.db.delete(target._id)
    return { status: "ok" as const }
  },
})

/** Leave a group. If no admin remains, the longest-standing member becomes admin. */
export const leave = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return { status: "not_group" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine) return { status: "not_member" as const }
    await ctx.db.delete(mine._id)
    const rest = await ctx.db
      .query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .take(MAX_GROUP_MEMBERS)
    if (rest.length > 0 && !rest.some((m) => m.role === "admin")) {
      const next = [...rest].sort((a, b) => a.joinedAt - b.joinedAt)[0]
      await ctx.db.patch(next._id, { role: "admin" })
    }
    return { status: "ok" as const }
  },
})

/**
 * Delete a chat FOR ME: the chat disappears from my list and its existing
 * history is never shown to me again. The other people keep their copy, and
 * the chat reappears (with new messages only) if someone writes again.
 */
export const clearMessages = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine) return { status: "not_member" as const }
    await ctx.db.patch(mine._id, { clearedBefore: Date.now(), unreadCount: 0 })
    return { status: "ok" as const }
  },
})

export const deleteChat = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { status: "unauthenticated" as const }
    const mine = await getMembership(ctx, args.conversationId, userId)
    if (!mine) return { status: "not_member" as const }
    const now = Date.now()
    await ctx.db.patch(mine._id, { hiddenAt: now, clearedBefore: now, unreadCount: 0 })
    return { status: "ok" as const }
  },
})
