// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  M, Q, REASON, allFlags, api, internal, mk, regular, setupEnv, staffActor, teardownEnv, type T,
} from "./helpers"

beforeEach(() => {
  setupEnv()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-06T10:00:00Z"))
})
afterEach(teardownEnv)

const DAY = 86_400_000
const phoneOf = (t: T, id: any) => t.run(async (ctx) => (await ctx.db.get(id))!.phone as string)
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers)
const user = (t: T, id: any) => t.run((ctx) => ctx.db.get(id))

async function withAuthData(t: T, id: any) {
  await t.run(async (ctx) => {
    const acc = await ctx.db.insert("authAccounts", { userId: id, provider: "password", providerAccountId: `acc-${id}`, secret: "hash" } as any)
    await ctx.db.insert("authVerificationCodes", { accountId: acc, provider: "password", code: "c", expirationTime: Date.now() + 1000 } as any)
  })
}

describe("request / cancel (grace period)", () => {
  it("needs the typed confirmation; the account keeps working during the 7 days", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    expect(await M(a.client, api.accountDeletion.request, { confirm: "yes", eraseMessages: false })).toMatchObject({ status: "bad_confirmation" })
    const r = await M(a.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    expect(r.status).toBe("ok")
    expect(Math.abs(r.scheduledFor - (Date.now() + 7 * DAY))).toBeLessThan(1000)
    expect(await Q(a.client, api.accountDeletion.status)).toMatchObject({ scheduledFor: r.scheduledFor })
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    expect((await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "still here" })).ok).toBe(true)
  })

  it("can be cancelled, and the old scheduled job then does nothing", async () => {
    const t = mk()
    const a = await regular(t, "a")
    await M(a.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    expect(await M(a.client, api.accountDeletion.cancel)).toMatchObject({ status: "ok" })
    expect(await Q(a.client, api.accountDeletion.status)).toMatchObject({ scheduledFor: null })
    vi.setSystemTime(Date.now() + 8 * DAY)
    await settle(t)
    expect((await user(t, a.id))?.deletedAt).toBeUndefined()
    expect((await Q(a.client, api.users.me))?._id).toBe(a.id)
  })

  it("a cancelled-then-renewed request is not executed by the OLD job", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const first = await M(a.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    await M(a.client, api.accountDeletion.cancel)
    vi.setSystemTime(Date.now() + 3 * DAY)
    const second = await M(a.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    expect(second.scheduledFor).not.toBe(first.scheduledFor)
    vi.setSystemTime(first.scheduledFor + 1000) // the OLD job is due, the new one is not
    await t.mutation(internal.accountDeletion.execute, { userId: a.id, due: first.scheduledFor, erase: false, phase: "finalize" })
    expect((await user(t, a.id))?.deletedAt).toBeUndefined()
    expect((await user(t, a.id))?.deletionScheduledFor).toBe(second.scheduledFor)
  })

  it("never runs before the due time even if triggered directly", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const r = await M(a.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    vi.setSystemTime(Date.now() + 2 * DAY)
    await t.mutation(internal.accountDeletion.execute, { userId: a.id, due: r.scheduledFor, erase: false, phase: "finalize" })
    expect((await user(t, a.id))?.deletedAt).toBeUndefined()
  })

  it("staff and owners cannot delete themselves; the attempt is audited", async () => {
    const t = mk()
    await allFlags(t)
    const owner = await staffActor(t, "super_admin", "primary")
    expect(await M(owner.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })).toMatchObject({ status: "staff_account" })
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.some((l) => l.action === "account.delete_request" && l.result === "denied")).toBe(true)
    // …even if they became staff AFTER requesting
    const u = await regular(t, "later")
    const r = await M(u.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    await t.run((ctx) => ctx.db.insert("staffRoles", { userId: u.id, role: "admin", active: true, grantedAt: Date.now() }))
    vi.setSystemTime(Date.now() + 8 * DAY)
    await settle(t)
    expect((await user(t, u.id))?.deletedAt).toBeUndefined()
    void r
  })
})

describe("execution", () => {
  async function scenario(erase: boolean) {
    const t = mk()
    const gone = await regular(t, "gone")
    const friend = await regular(t, "friend")
    const third = await regular(t, "third")
    await withAuthData(t, gone.id)
    const phone = await phoneOf(t, gone.id)
    const d = await M(gone.client, api.conversations.startDirect, { phone: await phoneOf(t, friend.id) })
    await M(gone.client, api.messages.send, { conversationId: d.conversationId, text: "from gone" })
    await M(friend.client, api.messages.send, { conversationId: d.conversationId, text: "from friend" })
    const g = await M(gone.client, api.conversations.createGroup, { title: "G", phones: [await phoneOf(t, third.id)] })
    await M(friend.client, api.contacts.add, { phone })
    await M(gone.client, api.contacts.add, { phone: await phoneOf(t, third.id) })
    await t.run((ctx) => ctx.db.insert("blocks", { blockerId: third.id, blockedId: gone.id, createdAt: Date.now() }))
    await t.run((ctx) => ctx.db.insert("otpRequests", { userId: gone.id, phone, country: "SY", status: "sent", attempts: 0, expiresAt: Date.now(), createdAt: Date.now() }))
    await M(gone.client, api.accountDeletion.request, { confirm: "حذف", eraseMessages: erase })
    vi.setSystemTime(Date.now() + 8 * DAY)
    await settle(t)
    return { t, gone, friend, third, phone, d, g }
  }

  it("removes login data, anonymises the profile and frees the phone number", async () => {
    const { t, gone, phone } = await scenario(false)
    const u = await user(t, gone.id)
    expect(u).toMatchObject({ name: "حساب محذوف · Deleted account" })
    expect(u?.phone).toBeUndefined()
    expect(u?.deletedAt).toBeDefined()
    expect(await t.run((ctx) => ctx.db.query("authAccounts").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("authVerificationCodes").collect())).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("authSessions").withIndex("userId", (q) => q.eq("userId", gone.id)).collect())).toEqual([])
    expect(await Q(gone.client, api.users.me)).toBeNull()
    // the same number can register again as a brand-new user
    const fresh = await t.run((ctx) => ctx.db.insert("users", { name: "new", phone }))
    expect(fresh).not.toBe(gone.id)
    expect(await t.run((ctx) => ctx.db.query("users").withIndex("phone", (q) => q.eq("phone", phone)).collect())).toHaveLength(1)
  })

  it("other people's chats and messages are NOT harmed (default)", async () => {
    const { friend, d } = await scenario(false)
    const msgs = (await Q(friend.client, api.messages.list, { conversationId: d.conversationId, limit: 50 })).messages
    expect(msgs.map((m: any) => m.text)).toEqual(["from gone", "from friend"])
    const list = await Q(friend.client, api.conversations.list)
    expect(list.some((c: any) => c.conversationId === d.conversationId)).toBe(true)
  })

  it("'also erase my messages' erases them for everyone and clears the chat preview", async () => {
    const { t, friend, d } = await scenario(true)
    const msgs = (await Q(friend.client, api.messages.list, { conversationId: d.conversationId, limit: 50 })).messages
    expect(msgs.find((m: any) => m.deleted || m.text === undefined || m.text === null)).toBeDefined()
    expect(msgs.map((m: any) => m.text)).not.toContain("from gone")
    expect(msgs.map((m: any) => m.text)).toContain("from friend") // the friend's own messages stay
    const raw = await t.run((ctx) => ctx.db.query("messages").collect())
    expect(JSON.stringify(raw)).not.toContain("from gone")
  })

  it("leaves groups cleanly (admin handed over), removes contacts and blocks both ways", async () => {
    const { t, gone, third, g } = await scenario(false)
    const info = await Q(third.client, api.conversations.get, { conversationId: g.conversationId })
    expect(info.members).toHaveLength(1)
    expect(info.members[0].role).toBe("admin")
    const contacts = await t.run((ctx) => ctx.db.query("contacts").collect())
    expect(contacts.filter((c) => c.ownerId === gone.id || c.contactUserId === gone.id)).toEqual([])
    const blocks = await t.run((ctx) => ctx.db.query("blocks").collect())
    expect(blocks).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("otpRequests").collect())).toEqual([]) // phone number erased
  })

  it("a deleted account can no longer be found, added or messaged", async () => {
    const { t, friend, phone } = await scenario(false)
    expect(await M(friend.client, api.conversations.startDirect, { phone })).toMatchObject({ status: "not_found" })
    // Account deletion erases the phone from the user row. A later attempt
    // to save that number is therefore treated exactly like any unregistered
    // number: it remains a private invite entry and never recreates a user contact.
    expect(await M(friend.client, api.contacts.add, { phone })).toMatchObject({ status: "pending" })
    const saved = await t.run((ctx) => ctx.db.query("savedPhoneContacts").collect())
    expect(saved.some((c) => c.phone === phone && c.ownerId === friend.id)).toBe(true)
    const liveContacts = await t.run((ctx) => ctx.db.query("contacts").collect())
    expect(liveContacts.some((c) => c.contactUserId !== friend.id)).toBe(false)
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.filter((l) => l.action.startsWith("account.delete") || l.action === "account.deleted").map((l) => l.action).sort())
      .toEqual(["account.delete_request", "account.deleted"])
    expect(JSON.stringify(logs)).not.toContain(phone)
  })

  it("deletes every owned story and paginates through more than 100 story views", async () => {
    const t = mk()
    const owner = await regular(t, "story-owner")
    const viewers = await Promise.all(Array.from({ length: 101 }, (_, i) => regular(t, `story-viewer-${i}`)))
    const storyIds = await t.run(async (ctx) => {
      const first = await ctx.db.insert("stories", {
        userId: owner.id, text: "first", visibility: "all", excludedUserIds: [],
        createdAt: Date.now(), expiresAt: Date.now() + DAY,
      })
      const second = await ctx.db.insert("stories", {
        userId: owner.id, text: "second", mediaFileId: "private-story-media",
        mediaType: "image", visibility: "all", excludedUserIds: [],
        createdAt: Date.now() + 1, expiresAt: Date.now() + DAY,
      })
      for (const viewer of viewers) {
        await ctx.db.insert("storyViews", { storyId: second, viewerId: viewer.id, viewedAt: Date.now() })
      }
      return [first, second]
    })
    await M(owner.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    vi.setSystemTime(Date.now() + 8 * DAY)
    await settle(t)
    const remainingStories = await t.run((ctx) => ctx.db.query("stories").collect())
    const remainingViews = await t.run((ctx) => ctx.db.query("storyViews").collect())
    expect(remainingStories.some((story) => storyIds.includes(story._id))).toBe(false)
    expect(remainingViews).toEqual([])
    expect((await user(t, owner.id))?.deletedAt).toBeDefined()
  })

  it("is idempotent: running the job again changes nothing", async () => {
    const { t, gone } = await scenario(false)
    const before = JSON.stringify(await user(t, gone.id))
    await t.mutation(internal.accountDeletion.execute, { userId: gone.id, due: 1, erase: false, phase: "finalize" })
    expect(JSON.stringify(await user(t, gone.id))).toBe(before)
  })
})
