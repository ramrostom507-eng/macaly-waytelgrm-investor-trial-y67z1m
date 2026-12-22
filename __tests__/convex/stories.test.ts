// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { describe, expect, it } from "vitest"
import { api, mk, regular, M, Q } from "./helpers"

describe("stories", () => {
  it("creates and lists a text story for its owner", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const created = await M(owner.client, api.stories.create, { text: "Hello stories", visibility: "contacts" })
    expect(created.ok).toBe(true)
    const list = await Q(owner.client, api.stories.list)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ text: "Hello stories", mine: true, hasMedia: false })
  })

  it("does not expose a contacts-only story to unrelated users", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const stranger = await regular(t, "story-stranger")
    await M(owner.client, api.stories.create, { text: "Private to contacts", visibility: "contacts" })
    expect(await Q(stranger.client, api.stories.list)).toEqual([])
  })

  it("shows a contacts-only story to a user who shares a conversation with its author", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const contact = await regular(t, "story-contact")
    const conversationId = await t.run(ctx => ctx.db.insert("conversations", {
      type: "direct",
      createdBy: owner.id,
      lastMessageAt: Date.now(),
    }))
    await t.run(async ctx => {
      for (const userId of [owner.id, contact.id]) {
        await ctx.db.insert("members", {
          conversationId,
          userId,
          role: "member",
          joinedAt: Date.now(),
          lastMessageAt: Date.now(),
          unreadCount: 0,
        })
      }
    })
    await M(owner.client, api.stories.create, { text: "Only my contacts", visibility: "contacts" })
    expect(await Q(contact.client, api.stories.list)).toMatchObject([
      { text: "Only my contacts", mine: false },
    ])
  })

  it("makes an all-visible story available to another signed-in user", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const viewer = await regular(t, "story-viewer")
    await M(owner.client, api.stories.create, { text: "Public story", visibility: "all" })
    const list = await Q(viewer.client, api.stories.list)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ text: "Public story", mine: false })
  })

  it("rejects empty text and allows the owner to remove a story", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const empty = await M(owner.client, api.stories.create, { text: "  ", visibility: "all" })
    expect(empty).toMatchObject({ ok: false, reason: "empty" })
    const created = await M(owner.client, api.stories.create, { text: "Remove me", visibility: "all" })
    expect((await M(owner.client, api.stories.remove, { storyId: created.storyId })).ok).toBe(true)
    expect(await Q(owner.client, api.stories.list)).toEqual([])
  })

  it("records a view once and lets a viewer toggle a story reaction", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const viewer = await regular(t, "story-viewer")
    const created = await M(owner.client, api.stories.create, { text: "React to me", visibility: "all" })

    expect(await M(viewer.client, api.stories.markViewed, { storyId: created.storyId })).toMatchObject({ ok: true })
    expect(await M(viewer.client, api.stories.markViewed, { storyId: created.storyId })).toMatchObject({ ok: true })
    expect(await Q(viewer.client, api.stories.list)).toMatchObject([
      { _id: created.storyId, viewed: true, mine: false },
    ])

    expect(await M(viewer.client, api.stories.react, { storyId: created.storyId, emoji: "❤️" })).toMatchObject({ ok: true, removed: false })
    expect(await Q(owner.client, api.stories.list)).toMatchObject([
      { _id: created.storyId, reactionCounts: [{ emoji: "❤️", count: 1 }] },
    ])
    expect(await M(viewer.client, api.stories.react, { storyId: created.storyId, emoji: "❤️" })).toMatchObject({ ok: true, removed: true })
    expect(await Q(owner.client, api.stories.list)).toMatchObject([
      { _id: created.storyId, reactionCounts: [] },
    ])
  })

  it("does not allow viewers to react to their own story or delete another user's story", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const viewer = await regular(t, "story-viewer")
    const created = await M(owner.client, api.stories.create, { text: "Protected", visibility: "all" })

    expect(await M(owner.client, api.stories.react, { storyId: created.storyId, emoji: "👍" })).toMatchObject({ ok: false, reason: "unavailable" })
    expect(await M(viewer.client, api.stories.remove, { storyId: created.storyId })).toMatchObject({ ok: false })
    expect(await Q(owner.client, api.stories.list)).toHaveLength(1)
  })
})
