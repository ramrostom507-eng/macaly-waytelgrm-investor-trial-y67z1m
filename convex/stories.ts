import { v } from "convex/values"
import { getActiveUserId } from "./enforce"
import { internal } from "./_generated/api"
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server"
import { completeAppFile, createAppFileDownloadUrl, deleteAppFile } from "./appFiles"

type StoryMembershipContext = {
  viewerConversations: Set<string>
  authorConversations: Map<string, Promise<Set<string>>>
}

async function canViewStory(
  ctx: any,
  story: any,
  viewerId: any,
  membershipContext?: StoryMembershipContext,
) {
  if (story.userId === viewerId) return true
  if (story.expiresAt <= Date.now() || story.excludedUserIds.includes(viewerId)) return false
  if (story.visibility === "all") return true

  const viewerConversations = membershipContext?.viewerConversations ?? new Set(
    (await ctx.db.query("members")
      .withIndex("by_user_and_lastMessageAt", (q: any) => q.eq("userId", viewerId))
      .take(300))
      .map((membership: any) => String(membership.conversationId)),
  )
  if (viewerConversations.size === 0) return false

  const authorKey = String(story.userId)
  let authorConversationsPromise: Promise<Set<string>> | undefined =
    membershipContext?.authorConversations.get(authorKey)
  if (!authorConversationsPromise) {
    authorConversationsPromise = ctx.db.query("members")
      .withIndex("by_user_and_lastMessageAt", (q: any) => q.eq("userId", story.userId))
      .take(300)
      .then((memberships: any[]) => new Set(memberships.map(membership => String(membership.conversationId))))
    membershipContext?.authorConversations.set(authorKey, authorConversationsPromise!)
  }
  const authorConversations = await authorConversationsPromise!
  for (const conversationId of authorConversations) {
    if (viewerConversations.has(conversationId)) return true
  }
  return false
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const viewerId = await getActiveUserId(ctx)
    if (!viewerId) return []
    const now = Date.now()
    const active = await ctx.db.query("stories").withIndex("by_expiry", q => q.gt("expiresAt", now)).order("desc").take(200)
    const viewerMemberships = await ctx.db.query("members")
      .withIndex("by_user_and_lastMessageAt", q => q.eq("userId", viewerId))
      .take(300)
    const membershipContext: StoryMembershipContext = {
      viewerConversations: new Set(viewerMemberships.map(membership => String(membership.conversationId))),
      authorConversations: new Map(),
    }
    // Resolve each story's visibility concurrently. The membership context
    // shares the viewer's conversation set and de-duplicates author lookups.
    const visibility = await Promise.all(
      active.map(story => canViewStory(ctx, story, viewerId, membershipContext)),
    )
    const visible = active.filter((_, index) => visibility[index])
    return await Promise.all(visible.map(async story => {
      const author = await ctx.db.get(story.userId)
      const myView = await ctx.db.query("storyViews").withIndex("by_story_and_viewer", q => q.eq("storyId", story._id).eq("viewerId", viewerId)).unique()
      const views = story.userId === viewerId ? await ctx.db.query("storyViews").withIndex("by_story", q => q.eq("storyId", story._id)).take(500) : []
      const reactions = await ctx.db.query("storyReactions").withIndex("by_story", q => q.eq("storyId", story._id)).take(500)
      const reactionCounts = [...reactions.reduce((counts, reaction) => counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1), new Map<string, number>())].map(([emoji, count]) => ({ emoji, count }))
      const myReaction = reactions.find(reaction => reaction.viewerId === viewerId)?.emoji ?? null
      return {
        _id: story._id, userId: story.userId, authorName: author?.name || author?.phone || "",
        authorAvatar: author?.avatarUrl ?? "", text: story.text ?? "",
        mediaType: story.mediaType ?? "", mediaName: story.mediaName ?? "",
        hasMedia: !!story.mediaFileId,
        createdAt: story.createdAt, expiresAt: story.expiresAt,
        viewed: !!myView, viewCount: views.length, mine: story.userId === viewerId,
        reactionCounts, myReaction,
      }
    }))
  },
})

export const create = mutation({
  args: {
    text: v.optional(v.string()),
    visibility: v.union(v.literal("all"), v.literal("contacts")),
    excludedUserIds: v.optional(v.array(v.id("users"))),
  },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    const text = args.text?.trim().slice(0, 700)
    if (!text) return { ok: false as const, reason: "empty" as const }
    const createdAt = Date.now()
    const storyId = await ctx.db.insert("stories", {
      userId, text, visibility: args.visibility,
      excludedUserIds: (args.excludedUserIds ?? []).slice(0, 200),
      createdAt, expiresAt: createdAt + 24 * 60 * 60 * 1000,
    })
    return { ok: true as const, storyId }
  },
})

export const saveMediaStory = internalMutation({
  args: {
    userId: v.id("users"),
    fileId: v.string(),
    text: v.optional(v.string()),
    visibility: v.union(v.literal("all"), v.literal("contacts")),
    mediaType: v.union(v.literal("image"), v.literal("video")),
    mediaName: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = args.userId
    const text = args.text?.trim().slice(0, 700)
    const createdAt = Date.now()
    return await ctx.db.insert("stories", {
      userId, text: text || undefined, mediaFileId: args.fileId,
      mediaType: args.mediaType, mediaName: args.mediaName.slice(0, 180),
      visibility: args.visibility, excludedUserIds: [],
      createdAt, expiresAt: createdAt + 24 * 60 * 60 * 1000,
    })
  },
})

export const publishMedia = action({
  args: {
    fileId: v.string(),
    text: v.optional(v.string()),
    visibility: v.union(v.literal("all"), v.literal("contacts")),
    mediaType: v.union(v.literal("image"), v.literal("video")),
    mediaName: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    const uploaded = await completeAppFile(ctx, args.fileId)
    const expected = args.mediaType === "image" ? uploaded.contentType.startsWith("image/") : uploaded.contentType.startsWith("video/")
    if (!expected || uploaded.visibility !== "private") {
      await deleteAppFile(ctx, uploaded.fileId).catch(() => undefined)
      throw new Error("Unsupported or invalid story media")
    }
    try {
      const storyId = await ctx.runMutation(internal.stories.saveMediaStory, {
        userId, fileId: uploaded.fileId, text: args.text, visibility: args.visibility,
        mediaType: args.mediaType, mediaName: args.mediaName,
      })
      return { ok: true as const, storyId }
    } catch (error) {
      await deleteAppFile(ctx, uploaded.fileId).catch(() => undefined)
      throw error
    }
  },
})

export const getMediaUrl = action({
  args: { storyId: v.id("stories") },
  handler: async (ctx, args) => {
    const story = await ctx.runQuery(internal.stories.getStoryForMedia, { storyId: args.storyId })
    if (!story) throw new Error("Story media is unavailable")
    const download = await createAppFileDownloadUrl(ctx, story.fileId)
    return { url: download.url, expiresAt: download.expiresAt, mediaType: story.mediaType }
  },
})

export const getStoryForMedia = internalQuery({
  args: { storyId: v.id("stories") },
  handler: async (ctx, args) => {
    const viewerId = await getActiveUserId(ctx)
    if (!viewerId) return null
    const story = await ctx.db.get(args.storyId)
    if (!story?.mediaFileId || !(await canViewStory(ctx, story, viewerId))) return null
    return { fileId: story.mediaFileId, mediaType: story.mediaType ?? "image" }
  },
})

export const markViewed = mutation({
  args: { storyId: v.id("stories") },
  handler: async (ctx, args) => {
    const viewerId = await getActiveUserId(ctx)
    if (!viewerId) return { ok: false as const }
    const story = await ctx.db.get(args.storyId)
    if (!story || story.expiresAt <= Date.now() || story.userId === viewerId || !(await canViewStory(ctx, story, viewerId))) return { ok: false as const }
    const existing = await ctx.db.query("storyViews").withIndex("by_story_and_viewer", q => q.eq("storyId", story._id).eq("viewerId", viewerId)).unique()
    if (!existing) await ctx.db.insert("storyViews", { storyId: story._id, viewerId, viewedAt: Date.now() })
    return { ok: true as const }
  },
})

export const react = mutation({
  args: {
    storyId: v.id("stories"),
    emoji: v.union(v.literal("❤️"), v.literal("😍"), v.literal("😂"), v.literal("😮"), v.literal("👍"), v.literal("👏"), v.literal("🔥"), v.literal("🥰"), v.literal("😘"), v.literal("😊"), v.literal("😁"), v.literal("🤣"), v.literal("😭"), v.literal("😢"), v.literal("😡"), v.literal("🙏"), v.literal("💯"), v.literal("🎉"), v.literal("✨"), v.literal("💔"), v.literal("🤔"), v.literal("🙄"), v.literal("😴"), v.literal("🤗"), v.literal("😎"), v.literal("🥳"), v.literal("🤩"), v.literal("😇"), v.literal("😅"), v.literal("😋"), v.literal("😜"), v.literal("🤝"), v.literal("👀"), v.literal("💪"), v.literal("👌"), v.literal("✌️"), v.literal("🫶"), v.literal("❤️‍🔥"), v.literal("💖"), v.literal("🌹"), v.literal("☀️"), v.literal("🌙"), v.literal("⭐"), v.literal("☕"), v.literal("🍕"), v.literal("⚽"), v.literal("🏆"), v.literal("🎂"), v.literal("🚀"), v.literal("❤️‍🩹")),
  },
  handler: async (ctx, args) => {
    const viewerId = await getActiveUserId(ctx)
    if (!viewerId) return { ok: false as const, reason: "unauthenticated" as const }
    const story = await ctx.db.get(args.storyId)
    if (!story || story.userId === viewerId || story.expiresAt <= Date.now() || !(await canViewStory(ctx, story, viewerId))) {
      return { ok: false as const, reason: "unavailable" as const }
    }
    const existing = await ctx.db.query("storyReactions").withIndex("by_story_and_viewer", q => q.eq("storyId", story._id).eq("viewerId", viewerId)).unique()
    if (existing?.emoji === args.emoji) {
      await ctx.db.delete(existing._id)
      return { ok: true as const, removed: true as const }
    }
    const now = Date.now()
    if (existing) await ctx.db.patch(existing._id, { emoji: args.emoji, updatedAt: now })
    else await ctx.db.insert("storyReactions", { storyId: story._id, viewerId, emoji: args.emoji, createdAt: now, updatedAt: now })
    return { ok: true as const, removed: false as const }
  },
})

export const deleteStoryRecord = internalMutation({
  args: { storyId: v.id("stories"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const story = await ctx.db.get(args.storyId)
    if (!story || story.userId !== args.userId) return null
    const views = await ctx.db.query("storyViews").withIndex("by_story", q => q.eq("storyId", story._id)).collect()
    for (const view of views) await ctx.db.delete(view._id)
    const reactions = await ctx.db.query("storyReactions").withIndex("by_story", q => q.eq("storyId", story._id)).collect()
    for (const reaction of reactions) await ctx.db.delete(reaction._id)
    await ctx.db.delete(story._id)
    return { fileId: story.mediaFileId ?? null }
  },
})

export const remove = mutation({
  args: { storyId: v.id("stories") },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    const story = await ctx.db.get(args.storyId)
    if (!story || story.userId !== userId) return { ok: false as const }
    const views = await ctx.db.query("storyViews").withIndex("by_story", q => q.eq("storyId", story._id)).collect()
    for (const view of views) await ctx.db.delete(view._id)
    const reactions = await ctx.db.query("storyReactions").withIndex("by_story", q => q.eq("storyId", story._id)).collect()
    for (const reaction of reactions) await ctx.db.delete(reaction._id)
    await ctx.db.delete(story._id)
    return { ok: true as const }
  },
})

export const removeWithCleanup = action({
  args: { storyId: v.id("stories") },
  handler: async (ctx, args) => {
    const userId = await ctx.runQuery(internal.appFiles.getCurrentAppUserId, {})
    const deleted = await ctx.runMutation(internal.stories.deleteStoryRecord, { storyId: args.storyId, userId })
    if (!deleted) return { ok: false as const }
    if (deleted.fileId) await deleteAppFile(ctx, deleted.fileId)
    return { ok: true as const }
  },
})
