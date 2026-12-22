import { getActiveUserId as getAuthUserId } from "./enforce"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type DatabaseReader,
  type MutationCtx,
} from "./_generated/server"
import { isSupportedLanguage } from "./languages"
import { errorCodeOf, isTransient, runTranslation } from "./translationEngine"

/**
 * Automatic message translation.
 *
 * - The original message text is never modified.
 * - Each (message, target language) pair is translated once and cached in the
 *   `translations` table, so a message costs at most one model call.
 * - One model call translates a message into all languages that need it.
 * - Everything is keyed by `field` so voice-message transcripts can reuse this.
 */

const FIELD_TEXT = "text"

async function getTranslation(
  db: DatabaseReader,
  messageId: Id<"messages">,
  lang: string,
) {
  return db
    .query("translations")
    .withIndex("by_message_and_lang", (q) =>
      q.eq("messageId", messageId).eq("field", FIELD_TEXT).eq("lang", lang),
    )
    .unique()
}

/** Called when a message is created: translate for every other member's language. */
export async function scheduleForNewMessage(
  ctx: MutationCtx,
  args: {
    messageId: Id<"messages">
    conversationId: Id<"conversations">
    senderId: Id<"users">
  },
) {
  const sender = await ctx.db.get(args.senderId)
  const members = await ctx.db
    .query("members")
    .withIndex("by_conversation", (q) =>
      q.eq("conversationId", args.conversationId),
    )
    .take(300)
  const langs = new Set<string>()
  for (const m of members) {
    if (m.userId === args.senderId) continue
    const u = await ctx.db.get(m.userId)
    // A sender without a language setting never blocks translation: the engine
    // detects the source language and returns the text unchanged if it matches.
    if (u?.language && (!sender?.language || u.language !== sender.language)) {
      langs.add(u.language)
    }
  }
  await queueLanguages(ctx, args.messageId, [...langs])
}

async function queueLanguages(
  ctx: MutationCtx,
  messageId: Id<"messages">,
  langs: string[],
) {
  const toTranslate: string[] = []
  for (const lang of langs) {
    if (!isSupportedLanguage(lang)) continue
    const existing = await getTranslation(ctx.db, messageId, lang)
    if (existing && existing.status !== "failed") continue
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: "pending",
        requestedAt: Date.now(),
        errorCode: undefined,
      })
    } else {
      await ctx.db.insert("translations", {
        messageId,
        field: FIELD_TEXT,
        lang,
        status: "pending",
        requestedAt: Date.now(),
      })
    }
    toTranslate.push(lang)
  }
  if (toTranslate.length > 0) {
    await ctx.scheduler.runAfter(0, internal.translation.translateMessage, {
      messageId,
      langs: toTranslate,
      requestId: crypto.randomUUID(),
    })
  }
}

/**
 * Lazy path: a viewer whose language has no translation yet for some messages
 * (older messages, or they changed language) asks for them. Members only.
 */
export const ensureForViewer = mutation({
  args: {
    conversationId: v.id("conversations"),
    messageIds: v.array(v.id("messages")),
    retry: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const membership = await ctx.db
      .query("members")
      .withIndex("by_conversation_and_user", (q) =>
        q.eq("conversationId", args.conversationId).eq("userId", userId),
      )
      .unique()
    if (!membership) return null
    const me = await ctx.db.get(userId)
    if (!me?.language) return null

    for (const messageId of args.messageIds.slice(0, 30)) {
      const message = await ctx.db.get(messageId)
      if (!message || message.conversationId !== args.conversationId) continue
      if (message.senderId === userId || !message.text) continue
      if (message.sourceLang && message.sourceLang === me.language) continue
      const existing = await getTranslation(ctx.db, messageId, me.language)
      if (existing && !(existing.status === "failed" && args.retry)) continue
      await queueLanguages(ctx, messageId, [me.language])
    }
    return null
  },
})

export const loadForTranslation = internalQuery({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId)
    if (!message?.text) return null
    const recent = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", message.conversationId),
      )
      .order("desc")
      .take(8)
    const context: string[] = []
    for (const r of recent) {
      if (r._creationTime >= message._creationTime) continue
      if (r.text) context.push(r.text.slice(0, 300))
      if (context.length >= 4) break
    }
    const settings = await ctx.db.query("translationSettings").first()
    return {
      text: message.text,
      context: context.reverse(),
      provider: settings?.provider ?? ("auto" as const),
    }
  },
})

export const saveResults = internalMutation({
  args: {
    messageId: v.id("messages"),
    sourceLang: v.optional(v.string()),
    results: v.array(
      v.object({
        lang: v.string(),
        text: v.optional(v.string()),
        errorCode: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId)
    // The message may have been deleted while it was being translated.
    if (!message || message.deletedAt) return
    if (
      !message.sourceLang &&
      args.sourceLang &&
      isSupportedLanguage(args.sourceLang)
    ) {
      await ctx.db.patch(args.messageId, { sourceLang: args.sourceLang })
    }
    for (const r of args.results) {
      const existing = await getTranslation(ctx.db, args.messageId, r.lang)
      const patch = r.text
        ? { status: "done" as const, text: r.text, errorCode: undefined }
        : { status: "failed" as const, errorCode: r.errorCode ?? "UNKNOWN" }
      if (existing) await ctx.db.patch(existing._id, patch)
      else {
        await ctx.db.insert("translations", {
          messageId: args.messageId,
          field: FIELD_TEXT,
          lang: r.lang,
          requestedAt: Date.now(),
          ...patch,
        })
      }
    }
  },
})

const MAX_AUTO_RETRIES = 2

export const translateMessage = internalAction({
  args: {
    messageId: v.id("messages"),
    langs: v.array(v.string()),
    requestId: v.optional(v.string()),
    attempt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const requestId = args.requestId ?? crypto.randomUUID()
    const attempt = args.attempt ?? 0
    const failAll = (errorCode: string) =>
      ctx.runMutation(internal.translation.saveResults, {
        messageId: args.messageId,
        results: args.langs.map((lang) => ({ lang, errorCode })),
      })

    const data = await ctx.runQuery(internal.translation.loadForTranslation, {
      messageId: args.messageId,
    })
    if (!data) return await failAll("NO_TEXT")

    let result
    try {
      result = await runTranslation({
        pref: data.provider,
        text: data.text,
        context: data.context,
        langs: args.langs,
        requestId,
      })
    } catch (e) {
      return await failAll(errorCodeOf(e))
    }

    // Temporary failures (network, 429, 5xx) are retried automatically a
    // couple of times; they stay "pending" for the reader meanwhile.
    const transient = result.results
      .filter((r) => !r.text && r.errorCode && isTransient(r.errorCode))
      .map((r) => r.lang)
    const willRetry = transient.length > 0 && attempt < MAX_AUTO_RETRIES
    const retryLangs = willRetry ? transient : []
    // What is final now: everything except the languages that will be retried.
    const final = result.results.filter((r) => !retryLangs.includes(r.lang))

    const failed = final.filter((r) => !r.text)
    if (failed.length > 0) {
      // Only the reason code is logged: never keys, bodies or message text.
      console.error(
        `translation failed provider=${result.provider} codes=${[...new Set(failed.map((f) => f.errorCode))].join(",")}`,
      )
    }

    if (willRetry) {
      await ctx.scheduler.runAfter(15_000 * (attempt + 1), internal.translation.translateMessage, {
        messageId: args.messageId,
        langs: retryLangs,
        requestId,
        attempt: attempt + 1,
      })
    }

    if (final.length > 0) {
      await ctx.runMutation(internal.translation.saveResults, {
        messageId: args.messageId,
        sourceLang: result.sourceLang,
        results: final,
      })
    }
  },
})
