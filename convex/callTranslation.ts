import { getActiveUserId as getAuthUserId } from "./enforce"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { action, internalMutation, internalQuery, query } from "./_generated/server"
import { runTranslation } from "./translationEngine"

const MAX_CAPTION = 700

export const getContext = internalQuery({
  args: { callId: v.id("calls") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const speakerId = await getAuthUserId(ctx)
    if (!speakerId) return null
    const call = await ctx.db.get(args.callId)
    if (!call || call.status !== "active") return null
    const participantIds = new Set<Id<"users">>()
    if (call.conferenceId) {
      const legs = await ctx.db.query("calls")
        .withIndex("by_conference", q => q.eq("conferenceId", call.conferenceId!))
        .take(100)
      for (const leg of legs) {
        if (leg.status !== "active") continue
        participantIds.add(leg.callerId)
        participantIds.add(leg.calleeId)
      }
    } else if (call.conversationId) {
      const conversation = await ctx.db.get(call.conversationId)
      if (conversation?.type === "group") {
        const legs = await ctx.db.query("calls")
          .withIndex("by_conversation", q => q.eq("conversationId", call.conversationId!))
          .take(100)
        for (const leg of legs) {
          if (leg.status !== "active") continue
          participantIds.add(leg.callerId)
          participantIds.add(leg.calleeId)
        }
      } else {
        participantIds.add(call.callerId)
        participantIds.add(call.calleeId)
      }
    } else {
      participantIds.add(call.callerId)
      participantIds.add(call.calleeId)
    }
    if (!participantIds.has(speakerId)) return null
    const speaker = await ctx.db.get(speakerId)
    const recipients: Array<{ userId: Id<"users">; language: string }> = []
    for (const id of participantIds) {
      if (id === speakerId) continue
      const user = await ctx.db.get(id)
      if (user?.language) recipients.push({ userId: id, language: user.language })
    }
    return {
      speakerId,
      speakerName: speaker?.name || speaker?.phone || "Participant",
      sourceLanguage: speaker?.language ?? "en",
      recipients,
    }
  },
})

export const save = internalMutation({
  args: {
    callId: v.id("calls"),
    speakerId: v.id("users"),
    speakerName: v.string(),
    originalText: v.string(),
    sourceLanguage: v.string(),
    rows: v.array(v.object({
      recipientId: v.id("users"),
      targetLanguage: v.string(),
      translatedText: v.string(),
    })),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const row of args.rows) {
      await ctx.db.insert("callCaptions", {
        callId: args.callId,
        speakerId: args.speakerId,
        recipientId: row.recipientId,
        speakerName: args.speakerName,
        originalText: args.originalText.slice(0, MAX_CAPTION),
        translatedText: row.translatedText.slice(0, MAX_CAPTION * 3),
        sourceLanguage: args.sourceLanguage,
        targetLanguage: row.targetLanguage,
        createdAt: Date.now(),
      })
      const old = await ctx.db.query("callCaptions")
        .withIndex("by_call_and_recipient", q => q.eq("callId", args.callId).eq("recipientId", row.recipientId))
        .order("desc")
        .take(25)
      for (const item of old.slice(20)) await ctx.db.delete(item._id)
    }
    return null
  },
})

export const translate = action({
  args: { callId: v.id("calls"), text: v.string() },
  returns: v.any(),
  handler: async (ctx, args) => {
    const text = args.text.trim().slice(0, MAX_CAPTION)
    if (!text) return { ok: false, reason: "empty" }
    const context = await ctx.runQuery(internal.callTranslation.getContext, { callId: args.callId })
    if (!context) return { ok: false, reason: "call_not_active_or_not_participant" }
    const recipients = context.recipients as Array<{ userId: Id<"users">; language: string }>
    const targets: string[] = Array.from(new Set(recipients.map(row => row.language)))
    if (!targets.length) return { ok: true, delivered: 0 }
    const translated = await runTranslation({
      pref: undefined,
      text,
      context: [],
      langs: targets,
      requestId: `call:${args.callId}:${context.speakerId}:${Date.now()}`,
    })
    const translationResults = Array.isArray(translated?.results) ? translated.results : []
    const rows = recipients.flatMap(recipient => {
      const result = translationResults.find(item => item?.lang === recipient.language)
      return result && typeof result.text === "string" && result.text.trim()
        ? [{ recipientId: recipient.userId, targetLanguage: recipient.language, translatedText: result.text }]
        : []
    })
    if (!rows.length) return { ok: false, reason: "translation_failed" }
    await ctx.runMutation(internal.callTranslation.save, {
      callId: args.callId,
      speakerId: context.speakerId,
      speakerName: context.speakerName,
      originalText: text,
      sourceLanguage: translated.sourceLang ?? context.sourceLanguage,
      rows,
    })
    return { ok: true, delivered: rows.length }
  },
})

export const list = query({
  args: { callId: v.id("calls") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return []
    const call = await ctx.db.get(args.callId)
    if (!call || call.status !== "active") return []
    const participantIds = new Set<Id<"users">>()
    if (call.conferenceId) {
      const legs = await ctx.db.query("calls")
        .withIndex("by_conference", q => q.eq("conferenceId", call.conferenceId!))
        .take(100)
      for (const leg of legs) {
        if (leg.status !== "active") continue
        participantIds.add(leg.callerId)
        participantIds.add(leg.calleeId)
      }
    } else if (call.conversationId) {
      const conversation = await ctx.db.get(call.conversationId)
      if (conversation?.type === "group") {
        const legs = await ctx.db.query("calls")
          .withIndex("by_conversation", q => q.eq("conversationId", call.conversationId!))
          .take(100)
        for (const leg of legs) {
          if (leg.status !== "active") continue
          participantIds.add(leg.callerId)
          participantIds.add(leg.calleeId)
        }
      } else {
        participantIds.add(call.callerId)
        participantIds.add(call.calleeId)
      }
    } else {
      participantIds.add(call.callerId)
      participantIds.add(call.calleeId)
    }
    if (!participantIds.has(userId)) return []
    return await ctx.db.query("callCaptions")
      .withIndex("by_call_and_recipient", q => q.eq("callId", args.callId).eq("recipientId", userId))
      .order("desc")
      .take(8)
  },
})
