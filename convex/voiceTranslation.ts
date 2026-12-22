import { getActiveUserId as getAuthUserId } from "./enforce"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action, internalMutation, internalQuery, query } from "./_generated/server"
import { createAppFileDownloadUrl } from "./appFiles"
import { callMacalyJson } from "./macaly"
import { runTranslation } from "./translationEngine"

function indexOfBytes(data: Uint8Array, pattern: number[], limit: number): number {
  const end = Math.min(data.length - pattern.length, limit)
  outer: for (let i = 0; i <= end; i++) {
    for (let j = 0; j < pattern.length; j++) if (data[i + j] !== pattern[j]) continue outer
    return i
  }
  return -1
}

/**
 * Detects the real container from the bytes (the stored MIME type is often
 * application/octet-stream) and repairs recordings that carry stray bytes in
 * front of the WebM header, which the transcription provider rejects.
 */
export function normalizeAudio(data: Uint8Array, fallbackExt: string): { bytes: Uint8Array; ext: string } {
  const EBML = [0x1a, 0x45, 0xdf, 0xa3]
  const ebmlAt = indexOfBytes(data, EBML, 256 * 1024)
  if (ebmlAt >= 0) return { bytes: ebmlAt > 0 ? data.subarray(ebmlAt) : data, ext: "webm" }
  const ascii = (from: number, text: string) => text.split("").every((c, i) => data[from + i] === c.charCodeAt(0))
  if (ascii(0, "OggS")) return { bytes: data, ext: "ogg" }
  if (ascii(0, "RIFF")) return { bytes: data, ext: "wav" }
  if (ascii(0, "fLaC")) return { bytes: data, ext: "flac" }
  if (ascii(4, "ftyp")) return { bytes: data, ext: fallbackExt === "mp4" ? "mp4" : "m4a" }
  if (ascii(0, "ID3") || (data[0] === 0xff && (data[1] & 0xe0) === 0xe0)) return { bytes: data, ext: "mp3" }
  return { bytes: data, ext: fallbackExt }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export const getInput = internalQuery({
  args: { messageId: v.id("messages") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const message = await ctx.db.get(args.messageId)
    if (!message || message.deletedAt || !message.fileId) return null
    const member = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", message.conversationId).eq("userId", userId))
      .unique()
    if (!member) return null
    const me = await ctx.db.get(userId)
    if (!me?.language) return null
    const cached = await ctx.db.query("translations")
      .withIndex("by_message_and_lang", q => q.eq("messageId", message._id).eq("field", "transcript").eq("lang", me.language!))
      .unique()
    return {
      messageId: message._id,
      fileId: message.fileId,
      fileName: message.fileName ?? "voice-message.webm",
      fileType: message.fileType ?? "",
      fileSize: message.fileSize ?? 0,
      transcript: message.voiceTranscript ?? null,
      sourceLanguage: message.voiceSourceLang ?? null,
      targetLanguage: me.language,
      cachedTranslation: cached?.status === "done" ? cached.text ?? null : null,
      cachedAudioUrl: cached?.status === "done" ? cached.audioUrl ?? null : null,
    }
  },
})

export const save = internalMutation({
  args: {
    messageId: v.id("messages"),
    transcript: v.string(),
    sourceLanguage: v.string(),
    targetLanguage: v.string(),
    translatedText: v.string(),
    audioUrl: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const message = await ctx.db.get(args.messageId)
    if (!message || message.deletedAt) return null
    await ctx.db.patch(message._id, {
      voiceTranscript: args.transcript.slice(0, 40000),
      voiceSourceLang: args.sourceLanguage.slice(0, 20),
    })
    const existing = await ctx.db.query("translations")
      .withIndex("by_message_and_lang", q => q.eq("messageId", message._id).eq("field", "transcript").eq("lang", args.targetLanguage))
      .unique()
    const values = {
      text: args.translatedText.slice(0, 8000),
      audioUrl: args.audioUrl,
      status: "done" as const,
      requestedAt: Date.now(),
    }
    if (existing) await ctx.db.patch(existing._id, values)
    else await ctx.db.insert("translations", {
      messageId: message._id,
      field: "transcript",
      lang: args.targetLanguage,
      ...values,
    })
    return null
  },
})

export const getForMessage = query({
  args: { messageId: v.id("messages") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const message = await ctx.db.get(args.messageId)
    if (!message || message.deletedAt) return null
    const member = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", message.conversationId).eq("userId", userId))
      .unique()
    if (!member) return null
    const me = await ctx.db.get(userId)
    if (!me?.language) return { transcript: message.voiceTranscript ?? null, translatedText: null, sourceLanguage: message.voiceSourceLang ?? null }
    const row = await ctx.db.query("translations")
      .withIndex("by_message_and_lang", q => q.eq("messageId", message._id).eq("field", "transcript").eq("lang", me.language!))
      .unique()
    return {
      transcript: message.voiceTranscript ?? null,
      translatedText: row?.status === "done" ? row.text ?? null : null,
      translatedAudioUrl: row?.status === "done" ? row.audioUrl ?? null : null,
      sourceLanguage: message.voiceSourceLang ?? null,
      targetLanguage: me.language,
    }
  },
})

export const getAudioForShare = action({
  args: { messageId: v.id("messages") },
  returns: v.union(v.object({ url: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const message = await ctx.runQuery(internal.voiceTranslation.getShareAudio, args)
    return message?.audioUrl ? { url: message.audioUrl } : null
  },
})

export const getShareAudio = internalQuery({
  args: { messageId: v.id("messages") },
  returns: v.union(v.object({ audioUrl: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const message = await ctx.db.get(args.messageId)
    if (!message || message.deletedAt) return null
    const member = await ctx.db.query("members")
      .withIndex("by_conversation_and_user", q => q.eq("conversationId", message.conversationId).eq("userId", userId))
      .unique()
    if (!member) return null
    const me = await ctx.db.get(userId)
    if (!me?.language) return null
    const preferred = await ctx.db.query("translations")
      .withIndex("by_message_and_lang", q => q.eq("messageId", args.messageId).eq("field", "transcript").eq("lang", me.language!))
      .unique()
    if (preferred?.status === "done" && preferred.audioUrl) return { audioUrl: preferred.audioUrl }
    // The sender may use a different display language from the recipient. If
    // their own language has no audio row, share an already-generated voice
    // translation for this message rather than incorrectly reporting none.
    const available = await ctx.db.query("translations")
      .withIndex("by_message_and_field", q => q.eq("messageId", args.messageId).eq("field", "transcript"))
      .collect()
    const audio = available.find(row => row.status === "done" && !!row.audioUrl)
    return audio?.audioUrl ? { audioUrl: audio.audioUrl } : null
  },
})

export const translate = action({
  args: { messageId: v.id("messages") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const input = await ctx.runQuery(internal.voiceTranslation.getInput, args)
    if (!input) return { ok: false, reason: "unavailable" }
    if (!input.fileType.startsWith("audio/") && !/^voice-\d+\.(webm|m4a|ogg|mp4|wav)$/i.test(input.fileName)) {
      return { ok: false, reason: "not_audio" }
    }
    if (input.fileSize > 25 * 1024 * 1024) return { ok: false, reason: "audio_too_large" }
    if (input.cachedTranslation && input.transcript && input.cachedAudioUrl) {
      return { ok: true, transcript: input.transcript, translatedText: input.cachedTranslation, translatedAudioUrl: input.cachedAudioUrl, sourceLanguage: input.sourceLanguage, targetLanguage: input.targetLanguage, cached: true }
    }
    let transcript = input.transcript as string | null
    if (!transcript) {
      const download = await createAppFileDownloadUrl(ctx, input.fileId)
      const ext = (input.fileName.match(/\.(mp3|mp4|mpeg|mpga|m4a|wav|webm|ogg|flac)$/i)?.[1] ?? "webm").toLowerCase()
      let payload: Record<string, unknown> = { audio: download.url }
      try {
        // Fetch the audio here so the provider never needs to reach a private URL.
        const audioResponse = await fetch(download.url)
        if (audioResponse.ok) {
          const fixed = normalizeAudio(new Uint8Array(await audioResponse.arrayBuffer()), ext)
          if (fixed.bytes.length > 0 && fixed.bytes.length <= 3 * 1024 * 1024) {
            payload = { audio: bytesToBase64(fixed.bytes), filename: `voice.${fixed.ext}` }
          }
        }
      } catch (error) {
        console.error("voice audio prefetch failed", error)
      }
      const result = await callMacalyJson("/api/client-app/transcription", payload)
      transcript = typeof result.text === "string" ? result.text.trim() : ""
      if (!transcript) throw new Error("VOICE_TRANSCRIPTION_EMPTY")
    }
    let translatedText = input.cachedTranslation as string | null
    let sourceLanguage = input.sourceLanguage ?? "und"
    if (!translatedText) {
      const translated = await runTranslation({
        pref: undefined,
        text: transcript,
        context: [],
        langs: [input.targetLanguage],
        requestId: `voice:${input.messageId}:${input.targetLanguage}`,
      })
      const translationResults = Array.isArray(translated?.results) ? translated.results : []
      const item = translationResults.find(row => row?.lang === input.targetLanguage)
      if (!item || typeof item.text !== "string" || !item.text.trim()) {
        throw new Error(item?.errorCode || "VOICE_TRANSLATION_FAILED")
      }
      translatedText = item.text
      sourceLanguage = translated.sourceLang ?? sourceLanguage
    }
    let translatedAudioUrl = input.cachedAudioUrl as string | null
    // The speech service accepts up to 2,000 characters per clip. Keep the
    // written translation intact when a longer message needs audio chunking.
    if (!translatedAudioUrl && translatedText.length <= 2000) {
      try {
        const speech = await callMacalyJson("/api/client-app/text-to-voice", {
          text: translatedText,
          provider: "gemini",
          voice: "kore",
          speed: 1,
          providerOptions: {
            languageCode: input.targetLanguage,
            style: "Clear, natural, warm conversational speech. Speak at a steady pace.",
          },
        })
        if (speech.success !== true || typeof speech.audioUrl !== "string" || !speech.audioUrl) {
          throw new Error(typeof speech.message === "string" ? speech.message : "VOICE_SPEECH_GENERATION_FAILED")
        }
        translatedAudioUrl = speech.audioUrl
      } catch (error) {
        console.error("voice translation speech generation failed", error)
        throw new Error(error instanceof Error ? error.message : "VOICE_SPEECH_GENERATION_FAILED")
      }
    }
    if (!translatedAudioUrl) throw new Error("VOICE_SPEECH_GENERATION_FAILED")
    await ctx.runMutation(internal.voiceTranslation.save, {
      messageId: input.messageId,
      transcript,
      sourceLanguage,
      targetLanguage: input.targetLanguage,
      translatedText,
      audioUrl: translatedAudioUrl ?? undefined,
    })
    return { ok: true, transcript, translatedText, translatedAudioUrl, sourceLanguage, targetLanguage: input.targetLanguage, cached: false }
  },
})
