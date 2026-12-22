import { getActiveUserId as getAuthUserId, isBlockedBetween } from "./enforce"
import { isAccountActive, isFlagOn } from "./rbac"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"

// How long the callee's phone rings before the call counts as missed.
const RING_TIMEOUT_MS = 45_000
// An "active" call this old is certainly a leftover (tab closed mid-call).
const STALE_ACTIVE_MS = 6 * 60 * 60 * 1000
const MAX_PAYLOAD_CHARS = 20_000
const MAX_SIGNALS_PER_CALL = 300
// A conference call has the caller plus at most this many invitees (8 people).
const MAX_CONFERENCE_INVITEES = 7

const signalType = v.union(
  v.literal("offer"),
  v.literal("answer"),
  v.literal("ice-candidate"),
)

// The user's ringing or active call, if any (as caller or callee).
async function findLiveCall(
  ctx: QueryCtx,
  userId: Id<"users">,
): Promise<Doc<"calls"> | null> {
  for (const status of ["active", "ringing"] as const) {
    const asCallee = await ctx.db
      .query("calls")
      .withIndex("by_callee_and_status", (q) =>
        q.eq("calleeId", userId).eq("status", status),
      )
      .order("desc")
      .first()
    if (asCallee) return asCallee
    const asCaller = await ctx.db
      .query("calls")
      .withIndex("by_caller_and_status", (q) =>
        q.eq("callerId", userId).eq("status", status),
      )
      .order("desc")
      .first()
    if (asCaller) return asCaller
  }
  return null
}

// Active (non-stale) legs of the group call running in a conversation, newest first.
async function activeGroupLegs(ctx: QueryCtx, conversationId: Id<"conversations">) {
  const rows = await ctx.db
    .query("calls")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
    .order("desc")
    .take(100)
  const now = Date.now()
  return rows.filter((call) => call.status === "active" && now - call.startedAt <= STALE_ACTIVE_MS)
}

// People this user may invite to a conference call: saved contacts and the
// other side of their direct chats (the same people the contacts picker lists).
async function knownContactIds(ctx: QueryCtx, me: Id<"users">) {
  const known = new Set<Id<"users">>()
  const saved = await ctx.db.query("contacts")
    .withIndex("by_owner", (q) => q.eq("ownerId", me)).take(1000)
  for (const row of saved) known.add(row.contactUserId)
  const memberships = await ctx.db.query("members")
    .withIndex("by_user_and_lastMessageAt", (q) => q.eq("userId", me))
    .order("desc").take(100)
  for (const membership of memberships) {
    const convo = await ctx.db.get(membership.conversationId)
    if (!convo || convo.type !== "direct") continue
    const others = await ctx.db.query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", convo._id)).take(2)
    const other = others.find((m) => m.userId !== me)
    if (other) known.add(other.userId)
  }
  return known
}

async function deleteSignals(ctx: MutationCtx, callId: Id<"calls">) {
  const rows = await ctx.db
    .query("callSignals")
    .withIndex("by_call", (q) => q.eq("callId", callId))
    .take(MAX_SIGNALS_PER_CALL + 50)
  for (const row of rows) await ctx.db.delete(row._id)
}

async function finish(
  ctx: MutationCtx,
  call: Doc<"calls">,
  status: "ended" | "declined" | "missed",
) {
  await ctx.db.patch(call._id, { status, endedAt: Date.now() })
  await deleteSignals(ctx, call._id)
  // Unanswered (timeout, or the caller hung up first): tell the callee even if the app is closed.
  if (status === "missed" && call.callerId !== call.calleeId && (await isFlagOn(ctx, "push_notifications"))) {
    await ctx.scheduler.runAfter(0, internal.push.fanoutMissedCall, { callId: call._id })
  }
}

async function getParticipantCall(
  ctx: QueryCtx,
  callId: Id<"calls">,
  userId: Id<"users">,
) {
  const call = await ctx.db.get(callId)
  if (!call) return null
  if (call.callerId !== userId && call.calleeId !== userId) return null
  return call
}

/** Recent calls visible only to one of their two participants. */
export const history = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const statuses = ["ended", "declined", "missed"] as const
    const byId = new Map<string, Doc<"calls">>()
    for (const status of statuses) {
      const outgoing = await ctx.db.query("calls")
        .withIndex("by_caller_and_status", (q) => q.eq("callerId", userId).eq("status", status))
        .order("desc").take(40)
      const incoming = await ctx.db.query("calls")
        .withIndex("by_callee_and_status", (q) => q.eq("calleeId", userId).eq("status", status))
        .order("desc").take(40)
      for (const call of [...outgoing, ...incoming]) byId.set(call._id, call)
    }
    const recent = [...byId.values()]
      .filter((call) => call.callerId !== call.calleeId) // a group host's own join-leg is not a call
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 100)
    return await Promise.all(recent.map(async (call) => {
      const outgoing = call.callerId === userId
      const other = await ctx.db.get(outgoing ? call.calleeId : call.callerId)
      return {
        _id: call._id,
        conversationId: call.conversationId,
        mode: call.mode,
        status: call.status,
        direction: outgoing ? "outgoing" as const : "incoming" as const,
        startedAt: call.startedAt,
        durationMs: call.answeredAt && call.endedAt ? Math.max(0, call.endedAt - call.answeredAt) : 0,
        otherName: other?.name || other?.phone || "Deleted account",
        otherAvatarUrl: other?.avatarUrl ?? "",
      }
    }))
  },
})

/** Completed call events for the open direct conversation. Only its members can read them. */
export const forConversation = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const conversation = await ctx.db.get(args.conversationId)
    if (!conversation || conversation.type !== "direct") return []
    const members = await ctx.db.query("members")
      .withIndex("by_conversation", q => q.eq("conversationId", args.conversationId))
      .take(3)
    if (!members.some(member => member.userId === userId)) return null
    const rows = await ctx.db.query("calls")
      .withIndex("by_conversation", q => q.eq("conversationId", args.conversationId))
      .order("desc")
      .take(50)
    const calls = rows.filter(call =>
      call.callerId !== call.calleeId &&
      (call.status === "ended" || call.status === "declined" || call.status === "missed") &&
      (call.callerId === userId || call.calleeId === userId)
    ).slice(0, 20)
    return calls.map(call => {
      const outgoing = call.callerId === userId
      return {
        _id: call._id,
        mode: call.mode,
        status: call.status,
        direction: outgoing ? "outgoing" as const : "incoming" as const,
        startedAt: call.startedAt,
        durationMs: call.answeredAt && call.endedAt ? Math.max(0, call.endedAt - call.answeredAt) : 0,
      }
    })
  },
})

export const liveKitAccess = internalQuery({
  args: { callId: v.id("calls"), userId: v.optional(v.string()) },
  returns: v.union(
    v.object({ roomName: v.string(), participantIdentity: v.string() }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const activeUserId = await getAuthUserId(ctx)
    if (!activeUserId) return null
    const call = await ctx.db.get(args.callId)
    if (!call || (call.status !== "ringing" && call.status !== "active")) return null
    if (call.callerId !== activeUserId && call.calleeId !== activeUserId) return null
    const conversation = call.conversationId ? await ctx.db.get(call.conversationId) : null
    return {
      roomName: call.conferenceId
        ? `waytelgrm-conf-${call.conferenceId}`
        : conversation?.type === "group"
          ? `waytelgrm-group-${call.conversationId}`
          : `waytelgrm-${call._id}`,
      participantIdentity: `user-${activeUserId}`,
    }
  },
})

export const current = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const call = await findLiveCall(ctx, userId)
    if (!call) return null
    const role = call.callerId === userId ? ("caller" as const) : ("callee" as const)
    const conversation = call.conversationId ? await ctx.db.get(call.conversationId) : null
    const isConference = !!call.conferenceId
    const isGroup = isConference || conversation?.type === "group"
    const other = isGroup ? null : await ctx.db.get(role === "caller" ? call.calleeId : call.callerId)
    const host = isConference ? await ctx.db.get(call.callerId) : null
    return {
      callId: call._id,
      conversationId: call.conversationId,
      mode: call.mode,
      status: call.status as "ringing" | "active",
      role,
      isGroup,
      isConference,
      startedAt: call.startedAt,
      otherName: isConference
        ? (host?.name || host?.phone || "")
        : isGroup ? (conversation?.title || "WAYTELGRM group") : (other?.name || other?.phone || ""),
      otherAvatarUrl: other?.avatarUrl ?? "",
    }
  },
})

export const start = mutation({
  args: {
    conversationId: v.id("conversations"),
    mode: v.union(v.literal("audio"), v.literal("video")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo) return { ok: false as const, reason: "not_found" as const }
    if (convo.type !== "direct") {
      return { ok: false as const, reason: "not_direct" as const }
    }
    const members = await ctx.db
      .query("members")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId),
      )
      .take(3)
    if (!members.some((m) => m.userId === userId)) {
      return { ok: false as const, reason: "not_found" as const }
    }
    const other = members.find((m) => m.userId !== userId)
    if (!other) return { ok: false as const, reason: "not_found" as const }

    const now = Date.now()

    // Anything this user still has open is a leftover from their side:
    // they are starting a new call, so close the old one.
    const mine = await findLiveCall(ctx, userId)
    if (mine) await finish(ctx, mine, "ended")

    const theirs = await findLiveCall(ctx, other.userId)
    if (theirs) {
      const stale =
        theirs.status === "active" && now - theirs.startedAt > STALE_ACTIVE_MS
      if (stale) await finish(ctx, theirs, "ended")
      else return { ok: false as const, reason: "busy" as const }
    }

    const callId = await ctx.db.insert("calls", {
      conversationId: args.conversationId,
      callerId: userId,
      calleeId: other.userId,
      mode: args.mode,
      status: "ringing",
      startedAt: now,
    })
    await ctx.scheduler.runAfter(RING_TIMEOUT_MS, internal.calls.expireRinging, {
      callId,
    })
    if (await isFlagOn(ctx, "push_notifications")) {
      await ctx.scheduler.runAfter(0, internal.push.fanoutCall, { callId })
    }
    return { ok: true as const, callId }
  },
})

// Start a room-wide audio/video call. Each invited member gets an ordinary
// call leg (for ringing, answer and history), while every leg joins the same
// LiveKit room derived from the group conversation id.
export const startGroup = mutation({
  args: {
    conversationId: v.id("conversations"),
    mode: v.union(v.literal("audio"), v.literal("video")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return { ok: false as const, reason: "not_group" as const }
    const members = await ctx.db.query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .take(9)
    if (!members.some((member) => member.userId === userId)) {
      return { ok: false as const, reason: "not_member" as const }
    }
    if (members.length > 8) return { ok: false as const, reason: "too_many" as const }
    const mine = await findLiveCall(ctx, userId)
    if (mine) return { ok: false as const, reason: "busy" as const }
    // A call is already running here: the client joins it instead of starting another.
    if ((await activeGroupLegs(ctx, args.conversationId)).length) {
      return { ok: false as const, reason: "already_active" as const }
    }

    const now = Date.now()
    let invited = 0
    for (const member of members) {
      if (member.userId === userId) continue
      const existing = await findLiveCall(ctx, member.userId)
      if (existing) {
        const stale = existing.status === "active" && now - existing.startedAt > STALE_ACTIVE_MS
        if (stale) await finish(ctx, existing, "ended")
        else continue
      }
      const callId = await ctx.db.insert("calls", {
        conversationId: args.conversationId,
        callerId: userId,
        calleeId: member.userId,
        mode: args.mode,
        status: "ringing",
        startedAt: now,
      })
      invited += 1
      await ctx.scheduler.runAfter(RING_TIMEOUT_MS, internal.calls.expireRinging, { callId })
      if (await isFlagOn(ctx, "push_notifications")) {
        await ctx.scheduler.runAfter(0, internal.push.fanoutCall, { callId })
      }
    }
    if (!invited) return { ok: false as const, reason: "all_busy" as const }

    // The creator also needs a call record: current() drives LiveKit joining
    // from a participant's own active call. Without this self-leg, only invitees
    // can join the room and the creator remains outside the group call.
    await ctx.db.insert("calls", {
      conversationId: args.conversationId,
      callerId: userId,
      calleeId: userId,
      mode: args.mode,
      status: "active",
      startedAt: now,
      answeredAt: now,
    })

    return { ok: true as const, invited }
  },
})

// Is a room-wide call running in this group? Drives the in-chat badge.
export const activeGroupCall = query({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return null
    const members = await ctx.db.query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .take(300)
    if (!members.some((member) => member.userId === userId)) return null
    const legs = await activeGroupLegs(ctx, args.conversationId)
    if (!legs.length) return { active: false as const }
    return {
      active: true as const,
      participants: new Set(legs.map((leg) => leg.calleeId)).size,
      mode: legs[0].mode,
      joined: legs.some((leg) => leg.calleeId === userId),
    }
  },
})

// Join the group call that is already running (badge "Join" button).
export const joinGroup = mutation({
  args: { conversationId: v.id("conversations") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const convo = await ctx.db.get(args.conversationId)
    if (!convo || convo.type !== "group") return { ok: false as const, reason: "not_group" as const }
    const members = await ctx.db.query("members")
      .withIndex("by_conversation", (q) => q.eq("conversationId", args.conversationId))
      .take(300)
    if (!members.some((member) => member.userId === userId)) {
      return { ok: false as const, reason: "not_member" as const }
    }
    const legs = await activeGroupLegs(ctx, args.conversationId)
    if (!legs.length) return { ok: false as const, reason: "no_call" as const }
    if (legs.some((leg) => leg.calleeId === userId)) return { ok: true as const }

    const mine = await findLiveCall(ctx, userId)
    if (mine) {
      // Invited to this very call and still ringing: joining means answering.
      if (mine.status === "ringing" && mine.conversationId === args.conversationId) {
        await ctx.db.patch(mine._id, { status: "active", answeredAt: Date.now() })
        return { ok: true as const }
      }
      return { ok: false as const, reason: "busy" as const }
    }

    const host = legs.find((leg) => leg.callerId === leg.calleeId) ?? legs[0]
    const now = Date.now()
    await ctx.db.insert("calls", {
      conversationId: args.conversationId,
      callerId: host.callerId,
      calleeId: userId,
      mode: host.mode,
      status: "active",
      startedAt: now,
      answeredAt: now,
    })
    return { ok: true as const }
  },
})

// Ad-hoc conference call: invite several contacts without creating a chat.
// Every leg carries the same conferenceId, which names the LiveKit room.
export const startConference = mutation({
  args: {
    userIds: v.array(v.id("users")),
    mode: v.union(v.literal("audio"), v.literal("video")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const wanted = [...new Set(args.userIds)].filter((id) => id !== userId)
    if (wanted.length < 1) return { ok: false as const, reason: "no_invitees" as const }
    if (wanted.length > MAX_CONFERENCE_INVITEES) return { ok: false as const, reason: "too_many" as const }
    const mine = await findLiveCall(ctx, userId)
    if (mine) return { ok: false as const, reason: "busy" as const }

    const known = await knownContactIds(ctx, userId)
    const now = Date.now()
    const invitees: Id<"users">[] = []
    for (const id of wanted) {
      if (!known.has(id)) continue
      const user = await ctx.db.get(id)
      if (!user || !isAccountActive(user)) continue
      if (await isBlockedBetween(ctx, userId, id)) continue
      const existing = await findLiveCall(ctx, id)
      if (existing) {
        const stale = existing.status === "active" && now - existing.startedAt > STALE_ACTIVE_MS
        if (stale) await finish(ctx, existing, "ended")
        else continue
      }
      invitees.push(id)
    }
    if (!invitees.length) return { ok: false as const, reason: "all_busy" as const }

    // The creator's own active leg drives joining the room (see startGroup).
    const selfLeg = await ctx.db.insert("calls", {
      callerId: userId, calleeId: userId, mode: args.mode,
      status: "active", startedAt: now, answeredAt: now,
    })
    const conferenceId = String(selfLeg)
    await ctx.db.patch(selfLeg, { conferenceId })
    for (const id of invitees) {
      const callId = await ctx.db.insert("calls", {
        conferenceId, callerId: userId, calleeId: id, mode: args.mode,
        status: "ringing", startedAt: now,
      })
      await ctx.scheduler.runAfter(RING_TIMEOUT_MS, internal.calls.expireRinging, { callId })
      if (await isFlagOn(ctx, "push_notifications")) {
        await ctx.scheduler.runAfter(0, internal.push.fanoutCall, { callId })
      }
    }
    return { ok: true as const, invited: invitees.length }
  },
})

export const answer = mutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const call = await ctx.db.get(args.callId)
    if (!call || call.calleeId !== userId || call.status !== "ringing") {
      return { ok: false as const }
    }
    await ctx.db.patch(call._id, { status: "active", answeredAt: Date.now() })
    return { ok: true as const }
  },
})

export const decline = mutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    const call = await ctx.db.get(args.callId)
    if (!call || call.calleeId !== userId || call.status !== "ringing") {
      return null
    }
    await finish(ctx, call, "declined")
    return null
  },
})

// Either side hangs up. If the caller cancels while it is still ringing the
// call is recorded as missed for the callee.
export const end = mutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, reason: "unauthenticated" as const }
    const call = await getParticipantCall(ctx, args.callId, userId)
    if (!call) return { ok: false as const, reason: "not_found" as const }
    const conversation = call.conversationId ? await ctx.db.get(call.conversationId) : null
    const conferenceId = call.conferenceId
    const conversationId = call.conversationId
    if (call.callerId === userId && (conferenceId || conversation?.type === "group")) {
      // The host hangs up: close every leg of this conference / group call.
      const groupCalls = conferenceId
        ? await ctx.db.query("calls")
          .withIndex("by_conference", (q) => q.eq("conferenceId", conferenceId)).take(100)
        : await ctx.db.query("calls")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
          .order("desc").take(100)
      for (const item of groupCalls) {
        if (item.status === "ringing" || item.status === "active") {
          await finish(ctx, item, item.status === "ringing" ? "missed" : "ended")
        }
      }
    } else if (call.status === "ringing") {
      await finish(ctx, call, call.callerId === userId ? "missed" : "declined")
    } else if (call.status === "active") {
      await finish(ctx, call, "ended")
    }
    return { ok: true as const }
  },
})

export const expireRinging = internalMutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const call = await ctx.db.get(args.callId)
    if (call && call.status === "ringing") await finish(ctx, call, "missed")
    return null
  },
})

export const sendSignal = mutation({
  args: {
    callId: v.id("calls"),
    type: signalType,
    payload: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    if (args.payload.length > MAX_PAYLOAD_CHARS) return { ok: false as const }
    const call = await getParticipantCall(ctx, args.callId, userId)
    if (!call || (call.status !== "ringing" && call.status !== "active")) {
      return { ok: false as const }
    }
    const existing = await ctx.db
      .query("callSignals")
      .withIndex("by_call", (q) => q.eq("callId", args.callId))
      .take(MAX_SIGNALS_PER_CALL)
    if (existing.length >= MAX_SIGNALS_PER_CALL) return { ok: false as const }
    await ctx.db.insert("callSignals", {
      callId: args.callId,
      fromUserId: userId,
      toUserId: call.callerId === userId ? call.calleeId : call.callerId,
      type: args.type,
      payload: args.payload,
    })
    return { ok: true as const }
  },
})

// Signals addressed to me, oldest first. The client remembers which ids it
// has already applied.
export const signals = query({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return []
    const call = await getParticipantCall(ctx, args.callId, userId)
    if (!call) return []
    const rows = await ctx.db
      .query("callSignals")
      .withIndex("by_call_and_to", (q) =>
        q.eq("callId", args.callId).eq("toUserId", userId),
      )
      .take(MAX_SIGNALS_PER_CALL)
    return rows.map((r) => ({ id: r._id, type: r.type, payload: r.payload }))
  },
})
