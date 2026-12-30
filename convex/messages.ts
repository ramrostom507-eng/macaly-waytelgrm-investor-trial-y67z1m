import { isFlagOn } from "./rbac"
import { getActiveUserId as getAuthUserId, isBlockedBetween, mayInteract } from "./enforce"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type DatabaseReader,
  type MutationCtx,
} from "./_generated/server"
import {
  completeAppFile,
  createAppFileDownloadUrl,
  deleteAppFile,
} from "./appFiles"
import { scheduleForNewMessage } from "./translation"

const MAX_TEXT = 4000

/** Insert a message and fan out list ordering + unread counters to members. */
async function insertMessage(
  ctx: MutationCtx,
  args: {
    conversationId: Id<"conversations">
    senderId: Id<"users">
    kind: "text" | "image" | "file"
    text?: string
    fileId?: string
    fileName?: string
    fileType?: string
    fileSize?: number
    replyToMessageId?: Id<"messages">
  },
) {
  const now = Date.now()
  // Keep chat history durable. A conversation-level expiry value must never
  // silently remove newly sent messages from the user's history.
  const messageId = await ctx.db.insert("messages", { ...args })
  const preview =
    args.kind === "text" ? (args.text ?? "").slice(0, 120) : (args.fileName ?? "")
  await ctx.db.patch(args.conversationId, {
    lastMessageAt: now,
    lastMessagePreview: preview,
    lastMessageKind: args.kind,
    lastMessageSenderId: args.senderId,
  })
  const members = await ctx.db
    .query("members")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", args.conversationId),
    )
    .take(300)
  for (const m of members) {
    await ctx.db.patch(m._id, {
      lastMessageAt: now,
      unreadCount: m.userId === args.senderId ? 0 : m.unreadCount + 1,
    })
  }
  if (await isFlagOn(ctx, "push_notifications")) {
    await ctx.scheduler.runAfter(0, internal.push.fanoutMessage, { messageId })
  }
  if (args.text) {
    await scheduleForNewMessage(ctx, {
      messageId,
      conversationId: args.conversationId,
      senderId: args.senderId,
    })
  }
  return messageId
}

async function isMember(
  ctx: { db: DatabaseReader },
  conversationId: Id<"conversations">,
  userId: Id<"users">,
) {
  const m = await ctx.db
    .query("members")
    .withIndex("by_conversation_and_user", (q) =>
      q.eq("conversationId", conversationId).eq("userId", userId),
    )
    .unique()
  return m !== null
}

export const list = query({
  args: { conversationId: v.id("conversations"), limit: v.number() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    if (!(await isMember(ctx, args.conversationId, userId))) return null
    // "Delete chat" for me: older history is never shown again.
    const mine = await ctx.db
      .query("members")
      .withIndex("by_conversation_and_user", (q) =>
        q.eq("conversationId", args.conversationId).eq("userId", userId),
      )
      .unique()
    const clearedBefore = mine?.clearedBefore
    const limit = Math.min(Math.max(args.limit, 1), 500)
    const newest = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .order("desc")
      .take(limit + 1)
    const hasMore = newest.length > limit
    const page = newest.slice(0, limit).reverse()
    const viewer = await ctx.db.get(userId)
    const viewerLang = viewer?.language
    const conversationMembers = await ctx.db.query("members")
      .withIndex("by_conversation", q => q.eq("conversationId", args.conversationId))
      .take(300)
    const recipientCount = conversationMembers.filter(member => member.userId !== userId).length

    const names = new Map<Id<"users">, string>()
    const avatars = new Map<Id<"users">, string>()
    const out: Array<{
      _id: Id<"messages">
      _creationTime: number
      senderId: Id<"users">
      senderName: string
      senderAvatarUrl: string
      mine: boolean
      kind: "text" | "image" | "file"
      text: string
      fileName: string
      fileType: string
      fileSize: number
      deleted: boolean
      edited: boolean
      replyTo: { senderName: string; text: string; kind: "text" | "image" | "file" } | null
      sourceLang: string
      translation: {
        status: "pending" | "done" | "failed"
        text: string
      } | null
      reactionCounts: Array<{ emoji: string; count: number }>
      myReaction: string | null
      readByCount: number
      recipientCount: number
    }> = []
    // Read everything the loop needs in parallel; the loop keeps the message order.
    const visible = page.filter(m => !m.hiddenFor?.includes(userId) && !(clearedBefore !== undefined && m._creationTime <= clearedBefore))
    const reactionRows = new Map(await Promise.all(visible.map(async m => [m._id, m.deletedAt ? [] : await ctx.db.query("messageReactions").withIndex("by_message", q => q.eq("messageId", m._id)).collect()] as const)))
    const translationRows = new Map(await Promise.all(visible.map(async m => [m._id, !m.deletedAt && m.text && m.senderId !== userId && viewerLang
      ? await ctx.db.query("translations").withIndex("by_message_and_lang", q => q.eq("messageId", m._id).eq("field", "text").eq("lang", viewerLang)).unique()
      : null] as const)))
    const senders = new Map(await Promise.all([...new Set(visible.map(m => m.senderId))].map(async id => [id, await ctx.db.get(id)] as const)))
    for (const m of page) {
      if (m.hiddenFor?.includes(userId)) continue
      if (clearedBefore !== undefined && m._creationTime <= clearedBefore) continue
      const reactions = reactionRows.get(m._id) ?? []
      const reactionCounts = [...reactions.reduce((counts, reaction) => counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1), new Map<string, number>())].map(([emoji, count]) => ({ emoji, count }))
      const myReaction = reactions.find(reaction => reaction.userId === userId)?.emoji ?? null
      if (!names.has(m.senderId)) {
        const u = senders.get(m.senderId)
        names.set(m.senderId, u?.name || u?.phone || "")
        avatars.set(m.senderId, u?.avatarUrl ?? "")
      }
      let translation: {
        status: "pending" | "done" | "failed"
        text: string
      } | null = null
      if (m.deletedAt) {
        out.push({
          sourceLang: "",
          translation: null,
          _id: m._id,
          _creationTime: m._creationTime,
          senderId: m.senderId,
          senderName: names.get(m.senderId) ?? "",
          senderAvatarUrl: avatars.get(m.senderId) ?? "",
          mine: m.senderId === userId,
          kind: "text",
          text: "",
          fileName: "",
          fileType: "",
          fileSize: 0,
          deleted: true,
          edited: false,
          replyTo: null,
          reactionCounts: [],
          myReaction: null,
          readByCount: 0,
          recipientCount,
        })
        continue
      }
      if (m.text && m.senderId !== userId && viewerLang) {
        const row = translationRows.get(m._id)
        if (row) translation = { status: row.status, text: row.text ?? "" }
      }
      let replyTo: { senderName: string; text: string; kind: "text" | "image" | "file" } | null = null
      if (m.replyToMessageId) {
        const target = await ctx.db.get(m.replyToMessageId)
        if (target && target.conversationId === args.conversationId && !target.deletedAt) {
          const sender = names.has(target.senderId)
            ? names.get(target.senderId)!
            : ((await ctx.db.get(target.senderId))?.name || "")
          replyTo = {
            senderName: sender,
            text: target.kind === "text" ? (target.text ?? "") : (target.fileName ?? ""),
            kind: target.kind,
          }
        }
      }
      out.push({
        replyTo,
        sourceLang: m.sourceLang ?? "",
        translation,
        _id: m._id,
        _creationTime: m._creationTime,
        senderId: m.senderId,
        senderName: names.get(m.senderId) ?? "",
        senderAvatarUrl: avatars.get(m.senderId) ?? "",
        mine: m.senderId === userId,
        kind: m.kind,
        text: m.text ?? "",
        fileName: m.fileName ?? "",
        fileType: m.fileType ?? "",
        fileSize: m.fileSize ?? 0,
        deleted: false,
        edited: m.editedAt !== undefined,
        reactionCounts,
        myReaction,
        readByCount: conversationMembers.filter(member => member.userId !== userId && (member.lastReadAt ?? 0) >= m._creationTime).length,
        recipientCount,
      })
    }
    return { messages: out, hasMore }
  },
})

/** Toggle the caller's emoji reaction on a message in a conversation they belong to. */
export const react = mutation({
  args: {
    messageId: v.id("messages"),
    emoji: v.union(v.literal("❤️"), v.literal("😍"), v.literal("😂"), v.literal("😮"), v.literal("👍"), v.literal("👏"), v.literal("🔥"), v.literal("🥰"), v.literal("😘"), v.literal("😊"), v.literal("😁"), v.literal("🤣"), v.literal("😭"), v.literal("😢"), v.literal("😡"), v.literal("🙏"), v.literal("💯"), v.literal("🎉"), v.literal("✨"), v.literal("💔"), v.literal("🤔"), v.literal("🙄"), v.literal("😴"), v.literal("🤗"), v.literal("😎"), v.literal("🥳"), v.literal("🤩"), v.literal("😇"), v.literal("😅"), v.literal("😋"), v.literal("😜"), v.literal("🤝"), v.literal("👀"), v.literal("💪"), v.literal("👌"), v.literal("✌️"), v.literal("🫶"), v.literal("❤️‍🔥"), v.literal("💖"), v.literal("🌹"), v.literal("☀️"), v.literal("🌙"), v.literal("⭐"), v.literal("☕"), v.literal("🍕"), v.literal("⚽"), v.literal("🏆"), v.literal("🎂"), v.literal("🚀"), v.literal("❤️‍🩹")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const message = await ctx.db.get(args.messageId)
    if (!message || message.deletedAt || !(await isMember(ctx, message.conversationId, userId))) return { ok: false as const, reason: "unavailable" as const }
    if (!(await mayInteract(ctx, userId))) return { ok: false as const, reason: "unverified" as const }
    if (!(await canDeliver(ctx, message.conversationId, userId))) return { ok: false as const, reason: "unavailable" as const }
    const existing = await ctx.db.query("messageReactions").withIndex("by_message_and_user", q => q.eq("messageId", message._id).eq("userId", userId)).unique()
    if (existing?.emoji === args.emoji) {
      await ctx.db.delete(existing._id)
      return { ok: true as const, removed: true as const }
    }
    const now = Date.now()
    if (existing) await ctx.db.patch(existing._id, { emoji: args.emoji, updatedAt: now })
    else await ctx.db.insert("messageReactions", { messageId: message._id, conversationId: message.conversationId, userId, emoji: args.emoji, createdAt: now, updatedAt: now })
    return { ok: true as const, removed: false as const }
  },
})

/** Edit a recent text message. Only its sender may edit it. */
export const editMessage = mutation({
  args: { messageId: v.id("messages"), text: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const message = await ctx.db.get(args.messageId)
    if (!message || message.senderId !== userId || message.deletedAt) {
      return { ok: false as const, reason: "forbidden" as const }
    }
    if (message.kind !== "text") return { ok: false as const, reason: "not_text" as const }
    if (Date.now() - message._creationTime > 15 * 60 * 1000) {
      return { ok: false as const, reason: "expired" as const }
    }
    const text = args.text.trim().slice(0, MAX_TEXT)
    if (!text) return { ok: false as const, reason: "empty" as const }
    await ctx.db.patch(message._id, { text, editedAt: Date.now() })
    const latest = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", message.conversationId))
      .order("desc")
      .first()
    if (latest?._id === message._id) {
      await ctx.db.patch(message.conversationId, {
        lastMessagePreview: text.slice(0, 120),
        lastMessageKind: "text",
        lastMessageSenderId: userId,
      })
    }
    return { ok: true as const }
  },
})

/** Permanently purge expired disappearing messages and their stored attachments. */
export const purgeExpired = internalMutation({
  args: {},
  handler: async (ctx) => {
    const expired = await ctx.db.query("messages").withIndex("by_expiresAt", q => q.lt("expiresAt", Date.now())).take(100)
    for (const message of expired) {
      const translations = await ctx.db.query("translations").withIndex("by_message_and_lang", q => q.eq("messageId", message._id)).take(100)
      for (const row of translations) await ctx.db.delete(row._id)
      if (message.fileId) await ctx.scheduler.runAfter(0, internal.messages.purgeFile, { fileId: message.fileId })
      await ctx.db.delete(message._id)
    }
    if (expired.length === 100) await ctx.scheduler.runAfter(0, internal.messages.purgeExpired, {})
  },
})

/** Delete for me: hides a message from the caller's own view only. */
export const hideMessage = mutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const message = await ctx.db.get(args.messageId)
    if (!message) return { ok: false as const }
    if (!(await isMember(ctx, message.conversationId, userId))) {
      return { ok: false as const }
    }
    const hidden = message.hiddenFor ?? []
    if (!hidden.includes(userId)) {
      await ctx.db.patch(message._id, { hiddenFor: [...hidden, userId] })
    }
    return { ok: true as const }
  },
})

/** Erases a file from App Files after its message was deleted. */
export const purgeFile = internalAction({
  args: { fileId: v.string() },
  handler: async (ctx, args) => {
    await deleteAppFile(ctx, args.fileId).catch(() => undefined)
    return null
  },
})

/**
 * Delete for everyone. Only the sender can do it. The text, the translations
 * and the attached file are erased; a "message deleted" placeholder stays.
 */
export const deleteMessage = mutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const message = await ctx.db.get(args.messageId)
    if (!message || message.senderId !== userId) return { ok: false as const }
    if (message.deletedAt) return { ok: true as const }

    const fileId = message.fileId
    await ctx.db.patch(message._id, {
      deletedAt: Date.now(),
      text: undefined,
      fileId: undefined,
      fileName: undefined,
      fileType: undefined,
      fileSize: undefined,
      sourceLang: undefined,
    })

    const rows = await ctx.db
      .query("translations")
      .withIndex("by_message_and_lang", (q) => q.eq("messageId", message._id))
      .take(100)
    for (const row of rows) await ctx.db.delete(row._id)

    if (fileId) {
      await ctx.scheduler.runAfter(0, internal.messages.purgeFile, { fileId })
    }

    // If this was the newest message, the chat list should preview the last
    // message that still exists (the order of chats does not change).
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", message.conversationId),
      )
      .order("desc")
      .take(20)
    if (recent[0]?._id === message._id) {
      const last = recent.find((m) => !m.deletedAt)
      await ctx.db.patch(message.conversationId, {
        lastMessagePreview: last
          ? last.kind === "text"
            ? (last.text ?? "").slice(0, 120)
            : (last.fileName ?? "")
          : "",
        lastMessageKind: last?.kind ?? "text",
        lastMessageSenderId: last?.senderId,
      })
    }
    return { ok: true as const }
  },
})

/**
 * In a direct chat, nothing is delivered when either side has blocked the
 * other (only while the `blocking` feature is on). The sender is not told why.
 */
async function canDeliver(
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  senderId: Id<"users">,
) {
  const convo = await ctx.db.get(conversationId)
  if (!convo || convo.type !== "direct") return true
  const members = await ctx.db
    .query("members")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .take(3)
  const other = members.find((m) => m.userId !== senderId)
  if (!other) return true
  return !(await isBlockedBetween(ctx, senderId, other.userId))
}

export const send = mutation({
  args: {
    conversationId: v.id("conversations"),
    text: v.string(),
    replyToMessageId: v.optional(v.id("messages")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    if (!(await isMember(ctx, args.conversationId, userId))) {
      return { ok: false as const }
    }
    if (!(await mayInteract(ctx, userId))) {
      return { ok: false as const, reason: "unverified" as const }
    }
    if (!(await canDeliver(ctx, args.conversationId, userId))) {
      return { ok: false as const, reason: "unavailable" as const }
    }
    const text = args.text.trim().slice(0, MAX_TEXT)
    if (!text) return { ok: false as const }
    if (args.replyToMessageId) {
      const target = await ctx.db.get(args.replyToMessageId)
      if (!target || target.conversationId !== args.conversationId || target.deletedAt) {
        return { ok: false as const }
      }
    }
    await insertMessage(ctx, {
      conversationId: args.conversationId,
      senderId: userId,
      kind: "text",
      text,
      ...(args.replyToMessageId ? { replyToMessageId: args.replyToMessageId } : {}),
    })
    return { ok: true as const }
  },
})

export const membershipForUpload = internalQuery({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return false
    return isMember(ctx, args.conversationId, userId)
  },
})

export const insertAttachment = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    senderId: v.id("users"),
    fileId: v.string(),
    fileName: v.string(),
    fileType: v.string(),
    fileSize: v.number(),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (!(await isMember(ctx, args.conversationId, args.senderId))) {
      throw new Error("Not a member")
    }
    if (!(await canDeliver(ctx, args.conversationId, args.senderId))) {
      throw new Error("Unavailable")
    }
    const caption = args.caption?.trim().slice(0, MAX_TEXT)
    return insertMessage(ctx, {
      conversationId: args.conversationId,
      senderId: args.senderId,
      kind: args.fileType.startsWith("image/") ? "image" : "file",
      text: caption || undefined,
      fileId: args.fileId,
      fileName: args.fileName.slice(0, 200),
      fileType: args.fileType,
      fileSize: args.fileSize,
    })
  },
})

/** Step 2 of an upload: after the browser PUT, confirm and create the message. */
export const finalizeAttachment = action({
  args: {
    conversationId: v.id("conversations"),
    fileId: v.string(),
    fileName: v.string(),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const allowed = await ctx.runQuery(internal.messages.membershipForUpload, {
      conversationId: args.conversationId,
    })
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    if (!allowed) {
      await deleteAppFile(ctx, args.fileId).catch(() => undefined)
      return { ok: false as const }
    }
    const uploaded = await completeAppFile(ctx, args.fileId)
    try {
      await ctx.runMutation(internal.messages.insertAttachment, {
        conversationId: args.conversationId,
        senderId: userId,
        fileId: uploaded.fileId,
        fileName: args.fileName,
        fileType: uploaded.contentType,
        fileSize: uploaded.fileSize,
        caption: args.caption,
      })
    } catch (error) {
      await deleteAppFile(ctx, uploaded.fileId).catch(() => undefined)
      throw error
    }
    return { ok: true as const }
  },
})

export const getForDownload = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const message = await ctx.db.get(args.messageId)
    if (!message?.fileId) return null
    if (!(await isMember(ctx, message.conversationId, userId))) return null
    return { fileId: message.fileId }
  },
})

/** Mints a short-lived private URL, only for members of the conversation. */
export const getAttachmentUrl = action({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const found = await ctx.runQuery(internal.messages.getForDownload, args)
    if (!found) return null
    const download = await createAppFileDownloadUrl(ctx, found.fileId)
    return { url: download.url, expiresAt: download.expiresAt }
  },
})
