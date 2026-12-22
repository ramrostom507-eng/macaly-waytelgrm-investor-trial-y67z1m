import { v } from "convex/values"
import { query, mutation } from "./_generated/server"
import { getActiveUserId } from "./enforce"

export const list = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return null
    const membership = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", args.conversationId).eq("userId", userId)).unique()
    if (!membership) return null
    const rows = await ctx.db.query("polls")
      .withIndex("by_conversation_and_createdAt", q => q.eq("conversationId", args.conversationId))
      .order("desc").take(50)
    const result: Array<{ _id: typeof rows[number]["_id"]; question: string; options: string[]; closed: boolean; createdAt: number; counts: number[]; myVote: number | null }> = []
    for (const poll of rows) {
      const votes = await ctx.db.query("pollVotes").withIndex("by_poll", q => q.eq("pollId", poll._id)).collect()
      result.push({
        _id: poll._id, question: poll.question, options: poll.options,
        closed: poll.closedAt !== undefined, createdAt: poll.createdAt,
        counts: poll.options.map((_, i) => votes.filter(vote => vote.optionIndex === i).length),
        myVote: votes.find(vote => vote.userId === userId)?.optionIndex ?? null,
      })
    }
    return result
  },
})

export const create = mutation({
  args: { conversationId: v.id("conversations"), question: v.string(), options: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const membership = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", args.conversationId).eq("userId", userId)).unique()
    if (!membership) return { ok: false as const, reason: "not_member" as const }
    const question = args.question.trim().slice(0, 240)
    const options = args.options.map(option => option.trim().slice(0, 100)).filter(Boolean)
    if (!question || options.length < 2 || options.length > 10 || new Set(options.map(x => x.toLocaleLowerCase())).size !== options.length) {
      return { ok: false as const, reason: "invalid" as const }
    }
    const pollId = await ctx.db.insert("polls", { conversationId: args.conversationId, creatorId: userId, question, options, createdAt: Date.now() })
    return { ok: true as const, pollId }
  },
})

export const vote = mutation({
  args: { pollId: v.id("polls"), optionIndex: v.number() },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const poll = await ctx.db.get(args.pollId)
    if (!poll || poll.closedAt !== undefined || args.optionIndex < 0 || args.optionIndex >= poll.options.length) return { ok: false as const, reason: "invalid" as const }
    const membership = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", poll.conversationId).eq("userId", userId)).unique()
    if (!membership) return { ok: false as const, reason: "not_member" as const }
    const existing = await ctx.db.query("pollVotes").withIndex("by_poll_and_user", q => q.eq("pollId", args.pollId).eq("userId", userId)).unique()
    if (existing) await ctx.db.patch(existing._id, { optionIndex: args.optionIndex, createdAt: Date.now() })
    else await ctx.db.insert("pollVotes", { pollId: args.pollId, userId, optionIndex: args.optionIndex, createdAt: Date.now() })
    return { ok: true as const }
  },
})

export const close = mutation({
  args: { pollId: v.id("polls") },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    const poll = await ctx.db.get(args.pollId)
    if (!poll || poll.creatorId !== userId) return { ok: false as const }
    await ctx.db.patch(args.pollId, { closedAt: Date.now() })
    return { ok: true as const }
  },
})
