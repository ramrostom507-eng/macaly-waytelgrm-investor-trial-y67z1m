import { getActiveUserId as getAuthUserId } from "./enforce"
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import { isSupportedLanguage } from "./languages"
import { normalizePhone } from "./phone"

/** Refresh the signed-in user presence while the app is active. */
export const heartbeat = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    await ctx.db.patch(userId, { lastActiveAt: Date.now() })
    return { ok: true as const }
  },
})

export const me = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    if (!user) return null
    return {
      _id: user._id,
      name: user.name ?? "",
      phone: user.phone ?? "",
      bio: user.bio ?? "",
      avatarUrl: user.avatarUrl ?? "",
      language: user.language ?? "",
      translationView: user.translationView ?? ("translated" as const),
    }
  },
})

/** Profile: display name and short bio. */
export const updateProfile = mutation({
  args: { name: v.string(), bio: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const name = args.name.trim().slice(0, 60)
    if (!name) return { ok: false as const }
    await ctx.db.patch(userId, { name, bio: args.bio.trim().slice(0, 140) })
    return { ok: true as const }
  },
})

/** Account settings: the person's own language and how translations are shown. */
export const updateSettings = mutation({
  args: {
    language: v.optional(v.string()),
    translationView: v.optional(
      v.union(v.literal("translated"), v.literal("both"), v.literal("original")),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const patch: {
      language?: string
      translationView?: "translated" | "both" | "original"
    } = {}
    if (args.language !== undefined) {
      if (!isSupportedLanguage(args.language)) return { ok: false as const }
      patch.language = args.language
    }
    if (args.translationView !== undefined) {
      patch.translationView = args.translationView
    }
    await ctx.db.patch(userId, patch)
    return { ok: true as const }
  },
})

export const updateName = mutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const name = args.name.trim().slice(0, 60)
    if (!name) return { ok: false as const }
    await ctx.db.patch(userId, { name })
    return { ok: true as const }
  },
})

/** Exact-match contact lookup by phone number (no directory browsing). */
export const findByPhone = query({
  args: { phone: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const phone = normalizePhone(args.phone)
    if (!phone) return { status: "invalid" as const }
    const user = await ctx.db
      .query("users")
      .withIndex("phone", (q) => q.eq("phone", phone))
      .unique()
    if (!user) return { status: "not_found" as const }
    return {
      status: "found" as const,
      user: { _id: user._id, name: user.name ?? "", phone: user.phone ?? "" },
      isSelf: user._id === userId,
    }
  },
})
