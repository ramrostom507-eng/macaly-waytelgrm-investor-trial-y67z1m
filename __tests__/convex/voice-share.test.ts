// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Voice-translation sharing: the backend action the "Share translated voice"
// button calls. It must hand members the SAME audio URL the in-chat player uses.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { api, mk, regular, setupEnv, teardownEnv, type T } from "./helpers"

const A = (c: any, fn: any, args: any = {}): Promise<any> => c.action(fn, args)
const AR_URL = "https://assets.example/voice-ar.wav"
const EN_URL = "https://assets.example/voice-en.wav"

beforeEach(() => setupEnv())
afterEach(() => teardownEnv())

async function setup(t: T, language: string) {
  const sender = await regular(t, "sender")
  const reader = await regular(t, "reader")
  const outsider = await regular(t, "outsider")
  await t.run((ctx) => ctx.db.patch(reader.id, { language } as any))
  const ids = await t.run(async (ctx) => {
    const now = Date.now()
    const conversationId = await ctx.db.insert("conversations", { type: "direct", createdBy: sender.id, lastMessageAt: now } as any)
    for (const u of [sender, reader]) {
      await ctx.db.insert("members", { conversationId, userId: u.id, role: "member", joinedAt: now, lastMessageAt: now, unreadCount: 0 } as any)
    }
    const messageId = await ctx.db.insert("messages", {
      conversationId, senderId: sender.id, kind: "file", fileName: "voice-1.webm", fileType: "application/octet-stream", fileId: "f1",
    } as any)
    return { conversationId, messageId }
  })
  return { sender, reader, outsider, ...ids }
}

const row = (t: T, messageId: any, lang: string, status: "done" | "pending" | "failed", audioUrl?: string) =>
  t.run((ctx) =>
    ctx.db.insert("translations", { messageId, field: "transcript", lang, status, audioUrl, text: "x", requestedAt: Date.now() } as any),
  )

describe("voiceTranslation.getAudioForShare", () => {
  it("returns the reader's own-language translated audio URL (same one the player uses)", async () => {
    const t = mk()
    const s = await setup(t, "ar")
    await row(t, s.messageId, "en", "done", EN_URL)
    await row(t, s.messageId, "ar", "done", AR_URL)
    expect(await A(s.reader.client, api.voiceTranslation.getAudioForShare, { messageId: s.messageId })).toEqual({ url: AR_URL })
    const player = await s.reader.client.query(api.voiceTranslation.getForMessage, { messageId: s.messageId })
    expect(player.translatedAudioUrl).toBe(AR_URL)
  })

  it("falls back to another language's generated audio instead of reporting none", async () => {
    const t = mk()
    const s = await setup(t, "fr")
    await row(t, s.messageId, "en", "done", EN_URL)
    expect(await A(s.reader.client, api.voiceTranslation.getAudioForShare, { messageId: s.messageId })).toEqual({ url: EN_URL })
  })

  it("returns null when no translated audio exists (pending, failed or silent rows are ignored)", async () => {
    const t = mk()
    const s = await setup(t, "ar")
    await row(t, s.messageId, "ar", "pending")
    await row(t, s.messageId, "en", "failed")
    await row(t, s.messageId, "de", "done")
    expect(await A(s.reader.client, api.voiceTranslation.getAudioForShare, { messageId: s.messageId })).toBeNull()
  })

  it("never gives the audio to someone outside the conversation", async () => {
    const t = mk()
    const s = await setup(t, "ar")
    await row(t, s.messageId, "ar", "done", AR_URL)
    expect(await A(s.outsider.client, api.voiceTranslation.getAudioForShare, { messageId: s.messageId })).toBeNull()
  })

  it("returns null for a message deleted for everyone", async () => {
    const t = mk()
    const s = await setup(t, "ar")
    await row(t, s.messageId, "ar", "done", AR_URL)
    await t.run((ctx) => ctx.db.patch(s.messageId, { deletedAt: Date.now() } as any))
    expect(await A(s.reader.client, api.voiceTranslation.getAudioForShare, { messageId: s.messageId })).toBeNull()
  })
})
