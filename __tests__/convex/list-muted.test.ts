// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { M, Q, api, mk, regular, setupEnv, teardownEnv, type T } from "./helpers"

beforeEach(setupEnv)
afterEach(teardownEnv)

const phoneOf = (t: T, id: any) => t.run(async (ctx) => (await ctx.db.get(id))!.phone as string)

describe("conversation list carries the mute time (used by the in-app alert)", () => {
  it("is null for a chat that was never muted, and the other fields are unchanged", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    expect((await M(b.client, api.messages.send, { conversationId: d.conversationId, text: "hello there" })).ok).toBe(true)
    const list = await Q(a.client, api.conversations.list, {})
    const item = list.find((x: any) => x.conversationId === d.conversationId)
    expect(item.mutedUntil).toBeNull()
    expect(item.unreadCount).toBe(1)
    expect(item.lastMessagePreview).toContain("hello there")
  })

  it("shows the time while muted, per person, and goes back to null when unmuted", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    const until = Date.now() + 3_600_000
    await M(a.client, api.conversations.updateMySettings, { conversationId: d.conversationId, mutedUntil: until })
    const mine = (await Q(a.client, api.conversations.list, {})).find((x: any) => x.conversationId === d.conversationId)
    const theirs = (await Q(b.client, api.conversations.list, {})).find((x: any) => x.conversationId === d.conversationId)
    expect(mine.mutedUntil).toBe(until)
    expect(theirs.mutedUntil).toBeNull() // muting is personal
    await M(a.client, api.conversations.updateMySettings, { conversationId: d.conversationId, mutedUntil: null })
    const after = (await Q(a.client, api.conversations.list, {})).find((x: any) => x.conversationId === d.conversationId)
    expect(after.mutedUntil).toBeNull()
  })
})
