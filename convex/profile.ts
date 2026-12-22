import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action, internalMutation, internalQuery } from "./_generated/server"
import { completeAppFile, deleteAppFile } from "./appFiles"

/**
 * Profile photo backend. Every function here acts ONLY on the signed-in user:
 * there is no user id argument anywhere, the account always comes from the
 * auth session, so nobody can edit another person's profile.
 */

type Cleanup = "none" | "deleted" | "pending" | "failed"

async function cleanupFile(
  ctx: Parameters<typeof deleteAppFile>[0],
  fileId: string | null,
): Promise<Cleanup> {
  if (!fileId) return "none"
  try {
    const res = await deleteAppFile(ctx, fileId)
    if (!res.success) return "failed"
    return res.cleanupPending ? "pending" : "deleted"
  } catch {
    return "failed"
  }
}

/** The file id of the user's current avatar (used to make finalize retry-safe). */
export const currentAvatarFileId = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId)
    return user?.avatarFileId ?? null
  },
})

/** Swap the avatar fields and hand back the previous file id (to delete it). */
export const swapAvatar = internalMutation({
  args: {
    userId: v.id("users"),
    fileId: v.optional(v.string()),
    url: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId)
    if (!user) return null
    const previous = user.avatarFileId ?? null
    await ctx.db.patch(args.userId, {
      avatarFileId: args.fileId,
      avatarUrl: args.url,
    })
    return previous
  },
})

/** Step 2 of an avatar upload: confirm the file, then point the profile at it. */
export const finalizeAvatar = action({
  args: { fileId: v.string() },
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    // Retry-safe: if this very file is already the avatar, the first attempt
    // succeeded and only its confirmation was lost. Nothing more to do.
    const current = await ctx.runQuery(internal.profile.currentAvatarFileId, {
      userId,
    })
    if (current === args.fileId) {
      return { ok: true as const, previous: "none" as Cleanup }
    }
    const file = await completeAppFile(ctx, args.fileId)
    if (!file.url || !file.contentType.startsWith("image/")) {
      await cleanupFile(ctx, file.fileId)
      return { ok: false as const, previous: "none" as Cleanup }
    }
    const previousId = await ctx.runMutation(internal.profile.swapAvatar, {
      userId,
      fileId: file.fileId,
      url: file.url,
    })
    const previous = await cleanupFile(
      ctx,
      previousId && previousId !== file.fileId ? previousId : null,
    )
    return { ok: true as const, previous }
  },
})

/** Current group photo; authorization is checked again inside the final mutation. */
export const currentGroupAvatar = internalQuery({
  args: { conversationId: v.id("conversations"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return null
    const membership = await ctx.db.query("members").withIndex("by_conversation_and_user", q => q.eq("conversationId", args.conversationId).eq("userId", args.userId)).unique()
    if (!membership || membership.role !== "admin") return null
    return { fileId: convo.avatarFileId ?? null }
  },
})

export const swapGroupAvatar = internalMutation({
  args: { conversationId: v.id("conversations"), userId: v.id("users"), fileId: v.optional(v.string()), url: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return null
    const membership = await ctx.db.query("members").withIndex("by_conversation_and_user", q => q.eq("conversationId", args.conversationId).eq("userId", args.userId)).unique()
    if (!membership || membership.role !== "admin") return null
    const previous = convo.avatarFileId ?? null
    await ctx.db.patch(args.conversationId, { avatarFileId: args.fileId, avatarUrl: args.url })
    return { previous }
  },
})

export const finalizeGroupAvatar = action({
  args: { conversationId: v.id("conversations"), fileId: v.string() },
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    const current = await ctx.runQuery(internal.profile.currentGroupAvatar, { conversationId: args.conversationId, userId })
    if (!current) return { ok: false as const }
    if (current.fileId === args.fileId) return { ok: true as const }
    const file = await completeAppFile(ctx, args.fileId)
    if (!file.url || file.visibility !== "public" || !file.contentType.startsWith("image/")) {
      await cleanupFile(ctx, file.fileId)
      return { ok: false as const }
    }
    const swapped = await ctx.runMutation(internal.profile.swapGroupAvatar, { conversationId: args.conversationId, userId, fileId: file.fileId, url: file.url })
    if (swapped === null) { await cleanupFile(ctx, file.fileId); return { ok: false as const } }
    await cleanupFile(ctx, swapped.previous && swapped.previous !== file.fileId ? swapped.previous : null)
    return { ok: true as const }
  },
})

export const removeGroupAvatar = action({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    const swapped = await ctx.runMutation(internal.profile.swapGroupAvatar, { conversationId: args.conversationId, userId })
    if (swapped === null) return { ok: false as const }
    await cleanupFile(ctx, swapped.previous)
    return { ok: true as const }
  },
})

/** Removes the profile PHOTO only. The account and the rest of the profile stay. */
export const removeAvatar = action({
  args: {},
  handler: async (ctx) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    const previousId = await ctx.runMutation(internal.profile.swapAvatar, {
      userId,
    })
    const previous = await cleanupFile(ctx, previousId)
    return { ok: true as const, previous }
  },
})
