// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Core app behaviour: groups, contacts, delete-chat, and real enforcement of
// suspension / ban / blocks.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  M, Q, REASON, allFlags, api, flagOn, internal, mk, newSession, regular, setupEnv, staffActor, teardownEnv, type T,
} from "./helpers"

beforeEach(setupEnv)
afterEach(teardownEnv)

const phoneOf = (t: T, id: any) => t.run(async (ctx) => (await ctx.db.get(id))!.phone as string)

describe("groups", () => {
  async function group(t: T) {
    const admin = await regular(t, "admin")
    const a = await regular(t, "amal")
    const b = await regular(t, "basel")
    const c = await regular(t, "carla")
    const r = await M(admin.client, api.conversations.createGroup, {
      title: "فريق", phones: [await phoneOf(t, a.id)],
    })
    expect(r.status).toBe("ok")
    return { admin, a, b, c, convId: r.conversationId }
  }

  it("an admin can add people by phone number; they appear with their names", async () => {
    const t = mk()
    const { admin, b, c, convId } = await group(t)
    const r = await M(admin.client, api.conversations.addMembers, {
      conversationId: convId, phones: [await phoneOf(t, b.id), await phoneOf(t, c.id)],
    })
    expect(r.status).toBe("ok")
    expect(r.added).toHaveLength(2)
    const info = await Q(admin.client, api.conversations.get, { conversationId: convId })
    expect(info.members).toHaveLength(4)
    expect(info.members.every((m: any) => m.name.length > 0)).toBe(true)
    // the new member sees the group
    const list = await Q(b.client, api.conversations.list)
    expect(list.some((x: any) => x.conversationId === convId)).toBe(true)
  })

  it("only admins add/remove; unknown numbers are reported; no duplicates", async () => {
    const t = mk()
    const { admin, a, b, convId } = await group(t)
    const bPhone = await phoneOf(t, b.id)
    expect(await M(a.client, api.conversations.addMembers, { conversationId: convId, phones: [bPhone] }))
      .toMatchObject({ status: "forbidden" })
    expect(await M(admin.client, api.conversations.addMembers, { conversationId: convId, phones: ["+19990000000"] }))
      .toMatchObject({ status: "missing" })
    await M(admin.client, api.conversations.addMembers, { conversationId: convId, phones: [bPhone] })
    expect(await M(admin.client, api.conversations.addMembers, { conversationId: convId, phones: [bPhone] }))
      .toMatchObject({ status: "nothing_to_add" })
    expect(await M(a.client, api.conversations.removeMember, { conversationId: convId, userId: b.id }))
      .toMatchObject({ status: "forbidden" })
    expect(await M(admin.client, api.conversations.removeMember, { conversationId: convId, userId: b.id }))
      .toMatchObject({ status: "ok" })
    expect((await Q(b.client, api.conversations.list)).some((x: any) => x.conversationId === convId)).toBe(false)
  })

  it("add is refused for direct chats and for suspended accounts", async () => {
    const t = mk()
    await allFlags(t)
    const { admin, b, convId } = await group(t)
    const me = await regular(t, "x")
    const d = await M(admin.client, api.conversations.startDirect, { phone: await phoneOf(t, me.id) })
    expect(await M(admin.client, api.conversations.addMembers, { conversationId: d.conversationId, phones: [await phoneOf(t, b.id)] }))
      .toMatchObject({ status: "not_group" })
    const mod = await staffActor(t, "admin")
    await M(mod.client, api.accounts.setAccountStatus, { adminToken: mod.token, targetUserId: b.id, status: "banned", reason: REASON })
    expect(await M(admin.client, api.conversations.addMembers, { conversationId: convId, phones: [await phoneOf(t, b.id)] }))
      .toMatchObject({ status: "missing" })
  })

  it("leaving hands admin to the longest-standing member", async () => {
    const t = mk()
    const { admin, a, convId } = await group(t)
    await M(admin.client, api.conversations.leave, { conversationId: convId })
    const info = await Q(a.client, api.conversations.get, { conversationId: convId })
    expect(info.members).toHaveLength(1)
    expect(info.members[0].role).toBe("admin")
  })

  it("invites group members into one conference and lets the host end every call leg", async () => {
    const t = mk()
    const { admin, a, b, convId } = await group(t)
    await M(admin.client, api.conversations.addMembers, {
      conversationId: convId, phones: [await phoneOf(t, b.id)],
    })
    const started = await M(admin.client, api.calls.startGroup, {
      conversationId: convId, mode: "video",
    })
    expect(started).toMatchObject({ ok: true, invited: 2 })

    const incomingA = await Q(a.client, api.calls.current)
    const incomingB = await Q(b.client, api.calls.current)
    expect(incomingA).toMatchObject({ isGroup: true, status: "ringing", mode: "video" })
    expect(incomingB).toMatchObject({ isGroup: true, status: "ringing", mode: "video" })

    await M(a.client, api.calls.answer, { callId: incomingA.callId })
    const hostCall = await Q(admin.client, api.calls.current)
    expect(hostCall).toMatchObject({ isGroup: true, status: "active" })

    await M(admin.client, api.calls.end, { callId: hostCall.callId })
    expect(await Q(a.client, api.calls.current)).toBeNull()
    expect(await Q(b.client, api.calls.current)).toBeNull()
  })

  it("4-member group: everyone lands in the same LiveKit room; a decline does not affect others; direct calls untouched", async () => {
    const t = mk()
    const { admin, a, b, c, convId } = await group(t)
    await M(admin.client, api.conversations.addMembers, {
      conversationId: convId, phones: [await phoneOf(t, b.id), await phoneOf(t, c.id)],
    })
    expect((await Q(admin.client, api.conversations.get, { conversationId: convId })).members).toHaveLength(4)

    const started = await M(admin.client, api.calls.startGroup, { conversationId: convId, mode: "video" })
    expect(started).toMatchObject({ ok: true, invited: 3 })

    const host = await Q(admin.client, api.calls.current)
    const ia = await Q(a.client, api.calls.current)
    const ib = await Q(b.client, api.calls.current)
    const ic = await Q(c.client, api.calls.current)
    expect(host).toMatchObject({ isGroup: true, status: "active", mode: "video", role: "caller" })
    for (const i of [ia, ib, ic]) expect(i).toMatchObject({ isGroup: true, status: "ringing", mode: "video" })

    // c declines; a and b answer
    await M(c.client, api.calls.decline, { callId: ic.callId })
    await M(a.client, api.calls.answer, { callId: ia.callId })
    await M(b.client, api.calls.answer, { callId: ib.callId })
    expect(await Q(c.client, api.calls.current)).toBeNull()

    // host + a + b resolve to the SAME room, with distinct identities
    const rooms = await Promise.all([
      Q(admin.client, internal.calls.liveKitAccess, { callId: host.callId }),
      Q(a.client, internal.calls.liveKitAccess, { callId: ia.callId }),
      Q(b.client, internal.calls.liveKitAccess, { callId: ib.callId }),
    ])
    expect(new Set(rooms.map((r: any) => r.roomName)).size).toBe(1)
    expect(rooms[0].roomName).toBe(`waytelgrm-group-${convId}`)
    expect(new Set(rooms.map((r: any) => r.participantIdentity)).size).toBe(3)
    // a non-participant of that call leg is refused
    expect(await Q(c.client, internal.calls.liveKitAccess, { callId: host.callId })).toBeNull()

    // one participant leaving does not end the call for the rest
    await M(a.client, api.calls.end, { callId: ia.callId })
    expect(await Q(admin.client, api.calls.current)).toMatchObject({ status: "active" })
    expect(await Q(b.client, api.calls.current)).toMatchObject({ status: "active" })

    // host ends: everything closes
    await M(admin.client, api.calls.end, { callId: host.callId })
    for (const u of [admin, a, b, c]) expect(await Q(u.client, api.calls.current)).toBeNull()

    // direct calls still work afterwards, and startGroup refuses direct chats
    const d = await M(admin.client, api.conversations.startDirect, { phone: await phoneOf(t, a.id) })
    expect(await M(admin.client, api.calls.start, { conversationId: d.conversationId, mode: "audio" }))
      .toMatchObject({ ok: true })
  })

  it("group call badge: counts participants, a late member joins the same room, host end clears it", async () => {
    const t = mk()
    const { admin, a, b, c, convId } = await group(t)
    await M(admin.client, api.conversations.addMembers, {
      conversationId: convId, phones: [await phoneOf(t, b.id), await phoneOf(t, c.id)],
    })
    const badge = (u: any) => Q(u.client, api.calls.activeGroupCall, { conversationId: convId })

    expect(await badge(c)).toMatchObject({ active: false })
    await M(admin.client, api.calls.startGroup, { conversationId: convId, mode: "video" })
    expect(await badge(c)).toMatchObject({ active: true, participants: 1, mode: "video", joined: false })

    const ia = await Q(a.client, api.calls.current)
    await M(a.client, api.calls.answer, { callId: ia.callId })
    expect(await badge(c)).toMatchObject({ participants: 2 })

    // c taps the badge while the invite is still ringing: that answers it
    expect(await M(c.client, api.calls.joinGroup, { conversationId: convId })).toMatchObject({ ok: true })
    const ic = await Q(c.client, api.calls.current)
    expect(ic).toMatchObject({ status: "active", isGroup: true })
    expect(await badge(c)).toMatchObject({ participants: 3, joined: true })
    const host = await Q(admin.client, api.calls.current)
    const r1 = await Q(admin.client, internal.calls.liveKitAccess, { callId: host.callId })
    const r2 = await Q(c.client, internal.calls.liveKitAccess, { callId: ic.callId })
    expect(r2.roomName).toBe(r1.roomName)

    // b declined, then joins late through the badge (a brand-new leg)
    const ib = await Q(b.client, api.calls.current)
    await M(b.client, api.calls.decline, { callId: ib.callId })
    expect(await Q(b.client, api.calls.current)).toBeNull()
    expect(await M(b.client, api.calls.joinGroup, { conversationId: convId })).toMatchObject({ ok: true })
    expect(await badge(admin)).toMatchObject({ participants: 4 })
    const ib2 = await Q(b.client, api.calls.current)
    expect(await Q(b.client, internal.calls.liveKitAccess, { callId: ib2.callId })).toMatchObject({ roomName: r1.roomName })

    // someone who left cannot start a second call; they are told to join
    await M(a.client, api.calls.end, { callId: ia.callId })
    expect(await M(a.client, api.calls.startGroup, { conversationId: convId, mode: "audio" }))
      .toMatchObject({ ok: false, reason: "already_active" })

    // host ends: the badge disappears and nobody is left in a call
    await M(admin.client, api.calls.end, { callId: host.callId })
    expect(await badge(a)).toMatchObject({ active: false })
    for (const u of [admin, a, b, c]) expect(await Q(u.client, api.calls.current)).toBeNull()
    expect(await M(a.client, api.calls.joinGroup, { conversationId: convId })).toMatchObject({ ok: false, reason: "no_call" })
  })

  it("conference call: invites contacts without creating a chat, skips non-contacts, one shared room", async () => {
    const t = mk()
    const { admin, a, b, c } = await group(t)
    const countConvos = () => t.run(async (ctx: any) => (await ctx.db.query("conversations").collect()).length)
    for (const u of [a, b]) await M(admin.client, api.conversations.startDirect, { phone: await phoneOf(t, u.id) })
    const before = await countConvos()

    // c is neither a saved contact nor a chat partner of admin: skipped
    const res = await M(admin.client, api.calls.startConference, { userIds: [a.id, b.id, c.id], mode: "video" })
    expect(res).toMatchObject({ ok: true, invited: 2 })
    expect(await countConvos()).toBe(before)
    expect(await Q(c.client, api.calls.current)).toBeNull()

    const host = await Q(admin.client, api.calls.current)
    const ia = await Q(a.client, api.calls.current)
    const ib = await Q(b.client, api.calls.current)
    expect(host).toMatchObject({ isGroup: true, isConference: true, status: "active", role: "caller" })
    expect(ia).toMatchObject({ isConference: true, status: "ringing", mode: "video", role: "callee" })

    await M(a.client, api.calls.answer, { callId: ia.callId })
    await M(b.client, api.calls.decline, { callId: ib.callId })
    const rh = await Q(admin.client, internal.calls.liveKitAccess, { callId: host.callId })
    const ra = await Q(a.client, internal.calls.liveKitAccess, { callId: ia.callId })
    expect(rh.roomName).toBe(ra.roomName)
    expect(rh.roomName).toMatch(/^waytelgrm-conf-/)
    expect(rh.participantIdentity).not.toBe(ra.participantIdentity)

    await M(admin.client, api.calls.end, { callId: host.callId })
    for (const u of [admin, a, b]) expect(await Q(u.client, api.calls.current)).toBeNull()
    // the host's own join-leg never shows up as a call in history
    const history = await Q(admin.client, api.calls.history)
    expect(history.every((h: any) => h.otherName !== "admin")).toBe(true)

    expect(await M(admin.client, api.calls.startConference, { userIds: [], mode: "audio" }))
      .toMatchObject({ ok: false, reason: "no_invitees" })
    expect(await M(admin.client, api.calls.startConference, { userIds: [c.id], mode: "audio" }))
      .toMatchObject({ ok: false, reason: "all_busy" })
  })
})

describe("message replies", () => {
  it("stores a reply reference and exposes a safe quote; rejects cross-chat targets", async () => {
    const t = mk()
    const a = await regular(t, "reply-a")
    const b = await regular(t, "reply-b")
    const c = await regular(t, "reply-c")
    const direct = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    const other = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, c.id) })
    await M(a.client, api.messages.send, { conversationId: direct.conversationId, text: "Original message" })
    const original = await Q(a.client, api.messages.list, { conversationId: direct.conversationId, limit: 50 })
    const originalId = original.messages[0]._id
    const sent = await M(b.client, api.messages.send, { conversationId: direct.conversationId, text: "My reply", replyToMessageId: originalId })
    expect(sent).toMatchObject({ ok: true })
    const received = await Q(a.client, api.messages.list, { conversationId: direct.conversationId, limit: 50 })
    expect(received.messages[1]).toMatchObject({ text: "My reply", replyTo: { text: "Original message", kind: "text" } })
    await M(a.client, api.messages.send, { conversationId: other.conversationId, text: "Other chat message" })
    const otherList = await Q(a.client, api.messages.list, { conversationId: other.conversationId, limit: 50 })
    const crossChat = await M(b.client, api.messages.send, { conversationId: direct.conversationId, text: "Invalid quote", replyToMessageId: otherList.messages[0]._id })
    expect(crossChat).toMatchObject({ ok: false })
  })
})

describe("delete chat", () => {
  it("hides the chat and old history for me only; reappears with new messages only", async () => {
    const t = mk()
    const me = await regular(t, "me")
    const friend = await regular(t, "friend")
    const d = await M(me.client, api.conversations.startDirect, { phone: await phoneOf(t, friend.id) })
    const id = d.conversationId
    await M(me.client, api.messages.send, { conversationId: id, text: "old message" })
    advanceTick()
    await M(me.client, api.conversations.deleteChat, { conversationId: id })
    expect((await Q(me.client, api.conversations.list)).some((x: any) => x.conversationId === id)).toBe(false)
    // the friend still has everything
    const theirs = await Q(friend.client, api.messages.list, { conversationId: id, limit: 50 })
    expect(theirs.messages.map((m: any) => m.text)).toContain("old message")
    advanceTick()
    await M(friend.client, api.messages.send, { conversationId: id, text: "new message" })
    const mine = await Q(me.client, api.messages.list, { conversationId: id, limit: 50 })
    expect(mine.messages.map((m: any) => m.text)).toEqual(["new message"])
    expect((await Q(me.client, api.conversations.list)).some((x: any) => x.conversationId === id)).toBe(true)
  })

  it("starting a chat again from contacts brings the chat back (history still cleared)", async () => {
    const t = mk()
    const me = await regular(t, "me")
    const friend = await regular(t, "friend")
    const phone = await phoneOf(t, friend.id)
    const d = await M(me.client, api.conversations.startDirect, { phone })
    await M(me.client, api.messages.send, { conversationId: d.conversationId, text: "secret old" })
    advanceTick()
    await M(me.client, api.conversations.deleteChat, { conversationId: d.conversationId })
    const again = await M(me.client, api.conversations.startDirect, { phone })
    expect(again.conversationId).toBe(d.conversationId)
    expect((await Q(me.client, api.messages.list, { conversationId: d.conversationId, limit: 50 })).messages).toEqual([])
  })

  it("cannot delete someone else's chat", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const out = await regular(t, "out")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    expect(await M(out.client, api.conversations.deleteChat, { conversationId: d.conversationId })).toMatchObject({ status: "not_member" })
  })
})

import { advance } from "./helpers"
const advanceTick = () => advance(5)

describe("contacts", () => {
  it("add by phone, shown by name, rename, remove; chats unaffected", async () => {
    const t = mk()
    const me = await regular(t, "me")
    const lina = await regular(t, "lina")
    const added = await M(me.client, api.contacts.add, { phone: await phoneOf(t, lina.id), alias: "ليلى" })
    expect(added.status).toBe("ok")
    let list = await Q(me.client, api.contacts.list)
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ alias: "ليلى", saved: true })
    expect(list[0].name.length).toBeGreaterThan(0)
    await M(me.client, api.contacts.setAlias, { contactUserId: lina.id, alias: "ليلى ٢" })
    expect((await Q(me.client, api.contacts.list))[0].alias).toBe("ليلى ٢")
    const d = await M(me.client, api.conversations.startDirect, { phone: await phoneOf(t, lina.id) })
    await M(me.client, api.contacts.remove, { contactUserId: lina.id })
    list = await Q(me.client, api.contacts.list)
    expect(list[0]).toMatchObject({ saved: false }) // still listed because you chat with her
    expect((await Q(me.client, api.conversations.list)).some((x: any) => x.conversationId === d.conversationId)).toBe(true)
  })

  it("rejects invalid, unknown, self, and is private per owner", async () => {
    const t = mk()
    const me = await regular(t, "me")
    const other = await regular(t, "o")
    expect(await M(me.client, api.contacts.add, { phone: "123" })).toMatchObject({ status: "invalid" })
    expect(await M(me.client, api.contacts.add, { phone: "+19990000000" })).toMatchObject({ status: "pending" })
    expect(await M(me.client, api.contacts.add, { phone: await phoneOf(t, me.id) })).toMatchObject({ status: "self" })
    await M(me.client, api.contacts.add, { phone: await phoneOf(t, other.id) })
    expect(await Q(other.client, api.contacts.list)).toEqual([])
    expect(await t.query(api.contacts.list, {})).toBeNull()
  })
})

describe("suspension and ban are REALLY enforced", () => {
  async function setup() {
    const t = mk()
    await allFlags(t)
    const victim = await regular(t, "victim")
    const friend = await regular(t, "friend")
    const mod = await staffActor(t, "admin")
    const d = await M(victim.client, api.conversations.startDirect, { phone: await phoneOf(t, friend.id) })
    return { t, victim, friend, mod, convId: d.conversationId }
  }
  const ban = (mod: any, id: any, status = "banned", until?: number) =>
    M(mod.client, api.accounts.setAccountStatus, { adminToken: mod.token, targetUserId: id, status, until, reason: REASON })

  it("a banned user is signed out everywhere and loses all access", async () => {
    const { t, victim, mod, convId } = await setup()
    expect((await Q(victim.client, api.users.me))?._id).toBe(victim.id)
    expect((await ban(mod, victim.id)).ok).toBe(true)
    // login sessions are gone from the database
    expect(await t.run((ctx) => ctx.db.query("authSessions").withIndex("userId", (q) => q.eq("userId", victim.id)).collect())).toEqual([])
    // and even a token that still verifies is treated as signed-out by the app
    expect(await Q(victim.client, api.users.me)).toBeNull()
    expect(await Q(victim.client, api.conversations.list)).toBeNull()
    expect(await M(victim.client, api.messages.send, { conversationId: convId, text: "hi" })).toMatchObject({ ok: false })
    expect(await M(victim.client, api.conversations.startDirect, { phone: "+9639000000" })).toMatchObject({ status: "unauthenticated" })
    expect(await Q(victim.client, api.contacts.list)).toBeNull()
    // the account itself can still tell the person why
    expect(await Q(victim.client, api.accounts.myAccountStatus)).toMatchObject({ active: false, status: "banned" })
  })

  it("a suspension ends automatically when its time is over", async () => {
    const { victim, mod, convId } = await setup()
    await ban(mod, victim.id, "suspended", Date.now() + 3600_000)
    expect(await M(victim.client, api.messages.send, { conversationId: convId, text: "hi" })).toMatchObject({ ok: false })
    advance(2 * 3600_000)
    // once the suspension time is over the account is active again
    expect(await Q(victim.client, api.accounts.myAccountStatus)).toMatchObject({ active: true })
    expect((await M(victim.client, api.messages.send, { conversationId: convId, text: "hi" })).ok).toBe(true)
  })

  it("nobody can start a chat with, or add to a group, a restricted account", async () => {
    const { t, victim, friend, mod } = await setup()
    await ban(mod, victim.id)
    expect(await M(friend.client, api.conversations.startDirect, { phone: await phoneOf(t, victim.id) })).toMatchObject({ status: "not_found" })
    expect(await M(friend.client, api.contacts.add, { phone: await phoneOf(t, victim.id) })).toMatchObject({ status: "not_found" })
  })

  it("reinstating restores access (after signing in again)", async () => {
    const { t, victim, mod } = await setup()
    await ban(mod, victim.id)
    expect((await ban(mod, victim.id, "active")).ok).toBe(true)
    const fresh = await newSession(t, victim.id)
    expect((await Q(fresh.client, api.users.me))?._id).toBe(victim.id)
  })

  it("a banned staff member also loses every admin session", async () => {
    const { t, mod } = await setup()
    const boss = await staffActor(t, "super_admin", "primary", "boss")
    await M(boss.client, api.accounts.setAccountStatus, { adminToken: boss.token, targetUserId: mod.id, status: "banned", reason: REASON })
    const sessions = await t.run((ctx) => ctx.db.query("adminSessions").withIndex("by_user", (q) => q.eq("userId", mod.id)).collect())
    expect(sessions.every((s) => s.revokedAt !== undefined)).toBe(true)
    expect(await Q(mod.client, api.admin.overview, { adminToken: mod.token })).toBeNull()
  })
})

describe("blocks are enforced in messaging", () => {
  it("a blocked user cannot start/send in a direct chat, and nothing is revealed", async () => {
    const t = mk()
    await flagOn(t, "blocking")
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    expect((await M(b.client, api.messages.send, { conversationId: d.conversationId, text: "before" })).ok).toBe(true)
    await M(a.client, api.safety.blockUser, { userId: b.id })
    expect(await M(b.client, api.messages.send, { conversationId: d.conversationId, text: "after" })).toMatchObject({ ok: false, reason: "unavailable" })
    expect(await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "me too" })).toMatchObject({ ok: false })
    expect(await M(b.client, api.conversations.startDirect, { phone: await phoneOf(t, a.id) })).toMatchObject({ status: "unavailable" })
    await M(a.client, api.safety.unblockUser, { userId: b.id })
    expect((await M(b.client, api.messages.send, { conversationId: d.conversationId, text: "again" })).ok).toBe(true)
  })

  it("with the blocking feature off, nothing changes", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    await t.run((ctx) => ctx.db.insert("blocks", { blockerId: a.id, blockedId: b.id, createdAt: Date.now() }))
    expect((await M(b.client, api.messages.send, { conversationId: d.conversationId, text: "ok" })).ok).toBe(true)
  })
})
