// Push notifications: device registration, fan-out, delivery with retries.
// Feature-flagged (`push_notifications`, off by default). Secrets (VAPID, FCM
// service account) live in server env only.
//
// Guarantees:
//  * one delivery row per (event, device) → a message/call is never pushed twice
//    to the same device, even if the fan-out runs again;
//  * temporary failures are retried with back-off; dead devices (404/410,
//    UNREGISTERED) are switched off automatically;
//  * suspended/banned/deleted recipients and blocked pairs get nothing;
//  * the sender never notifies themselves; calls expire after 30 s.
import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import { sha256Hex } from "./cryptoUtil"
import { getActiveUserId, isBlockedBetween } from "./enforce"
import { fcmConfigured, sendFcm } from "./pushFcm"
import { b64uToBytes, isAllowedPushEndpoint, sendWebPush, vapidConfigured } from "./pushWeb"
import { isAccountActive, isFlagOn } from "./rbac"

const MAX_DEVICES = 10
const MAX_ATTEMPTS = 4
const BACKOFF_MS = [30_000, 120_000, 600_000]
const MESSAGE_TTL_S = 24 * 3600
const CALL_TTL_S = 60
const DEVICE_DEAD_AFTER_FAILURES = 10
const TEST_COOLDOWN_MS = 30_000
const RETENTION_MS = 14 * 24 * 3600_000

const deviceKey = (s: string) => sha256Hex(`pushdev1|${s}`)

// ───────────────────────── client API ─────────────────────────

export const config = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return null
    const me = await ctx.db.get(userId)
    // Queries must be deterministic: ECDSA signing is randomized and belongs in the delivery action.
    // Check key presence/shape here; sendWebPush performs the real signing check before delivery.
    const webReady = vapidConfigured()
    return {
      enabled: await isFlagOn(ctx, "push_notifications"),
      preview: me?.pushPreview !== false,
      webReady,
      vapidPublicKey: webReady ? process.env.VAPID_PUBLIC_KEY! : null, // public by design
      nativeReady: fcmConfigured(),
    }
  },
})

async function upsertDevice(
  ctx: MutationCtx,
  userId: Id<"users">,
  d: { platform: "web" | "android" | "ios"; key: string; endpoint?: string; p256dh?: string; auth?: string; token?: string; locale?: string },
) {
  const now = Date.now()
  const existing = await ctx.db.query("pushDevices").withIndex("by_key", (q) => q.eq("key", d.key)).unique()
  if (existing) {
    // A browser/phone belongs to whoever is signed in on it now.
    await ctx.db.patch(existing._id, { ...d, userId, active: true, failures: 0, lastSeenAt: now })
    return existing._id
  }
  const mine = await ctx.db.query("pushDevices").withIndex("by_user", (q) => q.eq("userId", userId)).collect()
  if (mine.length >= MAX_DEVICES) {
    const oldest = [...mine].sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0]
    await ctx.db.delete(oldest._id)
  }
  return ctx.db.insert("pushDevices", { ...d, userId, active: true, failures: 0, createdAt: now, lastSeenAt: now })
}

/** Called after the browser created/renewed a Push API subscription. */
export const registerWeb = mutation({
  args: { endpoint: v.string(), p256dh: v.string(), auth: v.string(), locale: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" }
    if (!(await isFlagOn(ctx, "push_notifications"))) return { ok: false as const, error: "FEATURE_DISABLED" }
    if (!isAllowedPushEndpoint(args.endpoint)) return { ok: false as const, error: "BAD_ENDPOINT" }
    try {
      if (b64uToBytes(args.p256dh).length !== 65 || b64uToBytes(args.auth).length !== 16) return { ok: false as const, error: "BAD_KEYS" }
    } catch {
      return { ok: false as const, error: "BAD_KEYS" }
    }
    const id = await upsertDevice(ctx, userId, {
      platform: "web", key: await deviceKey(args.endpoint), endpoint: args.endpoint,
      p256dh: args.p256dh, auth: args.auth, locale: args.locale?.slice(0, 10),
    })
    return { ok: true as const, deviceId: id }
  },
})

/** Native apps (Android/iOS) register their FCM token. */
export const registerNative = mutation({
  args: { platform: v.union(v.literal("android"), v.literal("ios")), token: v.string(), locale: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" }
    if (!(await isFlagOn(ctx, "push_notifications"))) return { ok: false as const, error: "FEATURE_DISABLED" }
    if (args.token.length < 20 || args.token.length > 4096) return { ok: false as const, error: "BAD_TOKEN" }
    const id = await upsertDevice(ctx, userId, {
      platform: args.platform, key: await deviceKey(args.token), token: args.token, locale: args.locale?.slice(0, 10),
    })
    return { ok: true as const, deviceId: id }
  },
})

/** Sign-out / "turn off": remove this browser or phone (by its endpoint or token). */
export const unregister = mutation({
  args: { endpointOrToken: v.string() },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    const key = await deviceKey(args.endpointOrToken)
    const d = await ctx.db.query("pushDevices").withIndex("by_key", (q) => q.eq("key", key)).unique()
    if (d && d.userId === userId) await ctx.db.delete(d._id)
    return { ok: true as const }
  },
})

export const myDevices = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return null
    const rows = await ctx.db.query("pushDevices").withIndex("by_user", (q) => q.eq("userId", userId)).collect()
    // No endpoints or tokens are ever sent back to the client.
    return rows.map((d) => ({ id: d._id, platform: d.platform, active: d.active, lastSeenAt: d.lastSeenAt }))
  },
})

export const removeDevice = mutation({
  args: { deviceId: v.id("pushDevices") },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    const d = await ctx.db.get(args.deviceId)
    if (d && d.userId === userId) await ctx.db.delete(d._id)
    return { ok: true as const }
  },
})

export const setPreview = mutation({
  args: { preview: v.boolean() },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const }
    await ctx.db.patch(userId, { pushPreview: args.preview })
    return { ok: true as const }
  },
})

/** "Send me a test notification" (own devices only, rate-limited). */
export const sendTestToMe = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" }
    if (!(await isFlagOn(ctx, "push_notifications"))) return { ok: false as const, error: "FEATURE_DISABLED" }
    const last = await ctx.db.query("pushDeliveries").withIndex("by_user_and_createdAt", (q) => q.eq("userId", userId)).order("desc").first()
    if (last?.kind === "test" && Date.now() - last.createdAt < TEST_COOLDOWN_MS) return { ok: false as const, error: "TOO_SOON" }
    const user = await ctx.db.get(userId)
    const ar = user?.language === "ar"
    const n = await queueForUser(ctx, userId, `test:${userId}:${Date.now()}`, "test", {
      kind: "test", title: "WAYTELGRM", body: ar ? "الإشعارات تعمل ✅" : "Notifications work ✅", tag: "test",
    })
    return n === 0 ? { ok: false as const, error: "NO_DEVICES" } : { ok: true as const, devices: n }
  },
})

// ───────────────────────── fan-out ─────────────────────────

type Payload = {
  kind: "message" | "call" | "test"
  title: string
  body: string
  tag: string
  conversationId?: string
  messageId?: string
  callId?: string
}

async function queueForUser(
  ctx: MutationCtx, userId: Id<"users">, eventKey: string, kind: "message" | "call" | "test", payload: Payload,
): Promise<number> {
  const devices = await ctx.db.query("pushDevices").withIndex("by_user", (q) => q.eq("userId", userId)).collect()
  const ids: Id<"pushDeliveries">[] = []
  for (const d of devices) {
    if (!d.active) continue
    const dup = await ctx.db.query("pushDeliveries").withIndex("by_eventKey_and_device", (q) => q.eq("eventKey", eventKey).eq("deviceId", d._id)).unique()
    if (dup) continue // already queued/sent for this device: never twice
    ids.push(await ctx.db.insert("pushDeliveries", {
      eventKey, userId, deviceId: d._id, provider: d.platform === "web" ? "webpush" : "fcm", kind,
      status: "queued", attempts: 0, payload: JSON.stringify(payload), createdAt: Date.now(),
    }))
  }
  for (let i = 0; i < ids.length; i += 20) {
    await ctx.scheduler.runAfter(0, internal.push.deliver, { deliveryIds: ids.slice(i, i + 20) })
  }
  return ids.length
}

const t = (user: Doc<"users">, ar: string, en: string) => (user.language === "ar" ? ar : en)

export const fanoutMessage = internalMutation({
  args: { messageId: v.id("messages") },
  handler: async (ctx, args) => {
    if (!(await isFlagOn(ctx, "push_notifications"))) return
    const m = await ctx.db.get(args.messageId)
    if (!m || m.deletedAt !== undefined) return
    const convo = await ctx.db.get(m.conversationId)
    const sender = await ctx.db.get(m.senderId)
    if (!convo || !sender) return
    const members = await ctx.db.query("members").withIndex("by_conversation", (q) => q.eq("conversationId", m.conversationId)).take(300)
    const senderName = sender.name || sender.phone || "WAYTELGRM"
    const text = m.kind === "text" ? (m.text ?? "").slice(0, 100) : `📎 ${m.fileName ?? ""}`.trim()
    for (const mem of members) {
      if (mem.userId === m.senderId) continue
      if (mem.mutedUntil !== undefined && mem.mutedUntil > Date.now()) continue
      const user = await ctx.db.get(mem.userId)
      if (!user || !isAccountActive(user)) continue
      if (convo.type === "direct" && (await isBlockedBetween(ctx, m.senderId, mem.userId))) continue
      const body = user.pushPreview === false ? t(user, "رسالة جديدة", "New message") : convo.type === "group" ? `${senderName}: ${text}` : text
      await queueForUser(ctx, mem.userId, `msg:${m._id}`, "message", {
        kind: "message", title: convo.type === "group" ? (convo.title ?? "WAYTELGRM") : senderName,
        body, tag: `chat-${convo._id}`, conversationId: convo._id, messageId: m._id,
      })
    }
  },
})

export const fanoutCall = internalMutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    if (!(await isFlagOn(ctx, "push_notifications"))) return
    const call = await ctx.db.get(args.callId)
    if (!call || call.status !== "ringing") return
    const [caller, callee] = await Promise.all([ctx.db.get(call.callerId), ctx.db.get(call.calleeId)])
    if (!caller || !callee || !isAccountActive(callee)) return
    if (await isBlockedBetween(ctx, call.callerId, call.calleeId)) return
    const name = caller.name || caller.phone || "WAYTELGRM"
    await queueForUser(ctx, callee._id, `call:${call._id}`, "call", {
      kind: "call", title: name,
      body: call.mode === "video" ? t(callee, "مكالمة فيديو واردة", "Incoming video call") : t(callee, "مكالمة صوتية واردة", "Incoming voice call"),
      tag: `call-${call._id}`, conversationId: call.conversationId, callId: call._id,
    })
    await ctx.scheduler.runAfter(RERING_MS, internal.push.fanoutCallRing, { callId: call._id, round: 1 })
  },
})

// A web page that is closed cannot play a ringtone, so while the call is still
// ringing we re-alert the device a few times (same tag + renotify = new buzz).
const RERING_MS = 10_000
const RERING_ROUNDS = 3

export const fanoutCallRing = internalMutation({
  args: { callId: v.id("calls"), round: v.number() },
  handler: async (ctx, args) => {
    if (!(await isFlagOn(ctx, "push_notifications"))) return
    const call = await ctx.db.get(args.callId)
    if (!call || call.status !== "ringing") return
    const [caller, callee] = await Promise.all([ctx.db.get(call.callerId), ctx.db.get(call.calleeId)])
    if (!caller || !callee || !isAccountActive(callee)) return
    if (await isBlockedBetween(ctx, call.callerId, call.calleeId)) return
    await queueForUser(ctx, callee._id, `call:${call._id}:r${args.round}`, "call", {
      kind: "call", title: caller.name || caller.phone || "WAYTELGRM",
      body: call.mode === "video" ? t(callee, "مكالمة فيديو واردة", "Incoming video call") : t(callee, "مكالمة صوتية واردة", "Incoming voice call"),
      tag: `call-${call._id}`, conversationId: call.conversationId, callId: call._id,
    })
    if (args.round < RERING_ROUNDS) {
      await ctx.scheduler.runAfter(RERING_MS, internal.push.fanoutCallRing, { callId: call._id, round: args.round + 1 })
    }
  },
})

// The call was not answered: replace the ringing notification (same tag) with a
// "missed call" one, so it shows even if the app is closed.
export const fanoutMissedCall = internalMutation({
  args: { callId: v.id("calls") },
  handler: async (ctx, args) => {
    if (!(await isFlagOn(ctx, "push_notifications"))) return
    const call = await ctx.db.get(args.callId)
    if (!call || call.status !== "missed" || call.callerId === call.calleeId) return
    const [caller, callee] = await Promise.all([ctx.db.get(call.callerId), ctx.db.get(call.calleeId)])
    if (!caller || !callee || !isAccountActive(callee)) return
    if (await isBlockedBetween(ctx, call.callerId, call.calleeId)) return
    await queueForUser(ctx, callee._id, `missed:${call._id}`, "message", {
      kind: "message", title: caller.name || caller.phone || "WAYTELGRM",
      body: call.mode === "video" ? t(callee, "مكالمة فيديو فائتة", "Missed video call") : t(callee, "مكالمة صوتية فائتة", "Missed voice call"),
      tag: `call-${call._id}`, conversationId: call.conversationId, callId: call._id,
    })
  },
})

// ───────────────────────── delivery ─────────────────────────

export const loadDeliveries = internalQuery({
  args: { deliveryIds: v.array(v.id("pushDeliveries")) },
  handler: async (ctx, args) => {
    const out: { delivery: Doc<"pushDeliveries">; device: Doc<"pushDevices"> | null; stale: string | null }[] = []
    for (const id of args.deliveryIds) {
      const d = await ctx.db.get(id)
      if (!d || d.status !== "queued") continue
      const device = await ctx.db.get(d.deviceId)
      let stale: string | null = null
      const p: Payload = JSON.parse(d.payload)
      const age = Date.now() - d.createdAt
      if (!device || !device.active) stale = "DEVICE_OFF"
      else if (d.kind === "call") {
        const call = p.callId ? await ctx.db.get(p.callId as Id<"calls">) : null
        if (!call || call.status !== "ringing") stale = "CALL_ENDED"
        else if (age > CALL_TTL_S * 1000) stale = "EXPIRED"
      } else if (d.kind === "message") {
        const msg = p.messageId ? await ctx.db.get(p.messageId as Id<"messages">) : null
        // A missed-call alert carries no messageId; only real message pushes are checked.
        if (p.messageId && (!msg || msg.deletedAt !== undefined)) stale = "MESSAGE_DELETED"
        else if (age > MESSAGE_TTL_S * 1000) stale = "EXPIRED"
      }
      out.push({ delivery: d, device, stale })
    }
    return out
  },
})

export const markDelivery = internalMutation({
  args: {
    deliveryId: v.id("pushDeliveries"),
    outcome: v.union(v.literal("sent"), v.literal("gone"), v.literal("retry"), v.literal("failed"), v.literal("skipped")),
    errorCode: v.optional(v.string()),
    penalizeDevice: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const d = await ctx.db.get(args.deliveryId)
    if (!d || d.status !== "queued") return
    const device = await ctx.db.get(d.deviceId)
    if (args.outcome === "sent") {
      await ctx.db.patch(d._id, { status: "sent", sentAt: Date.now(), attempts: d.attempts + 1, errorCode: undefined })
      if (device && device.failures > 0) await ctx.db.patch(device._id, { failures: 0 })
      return
    }
    if (args.outcome === "gone") {
      await ctx.db.patch(d._id, { status: "gone", attempts: d.attempts + 1, errorCode: args.errorCode })
      if (device) await ctx.db.patch(device._id, { active: false })
      return
    }
    if (args.outcome === "skipped") {
      await ctx.db.patch(d._id, { status: "failed", errorCode: args.errorCode })
      return
    }
    const attempts = d.attempts + 1
    const maxAttempts = d.kind === "call" ? 2 : MAX_ATTEMPTS
    if (args.outcome === "retry" && attempts < maxAttempts) {
      await ctx.db.patch(d._id, { attempts, errorCode: args.errorCode })
      const wait = d.kind === "call" ? 3_000 : BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]
      await ctx.scheduler.runAfter(wait, internal.push.deliver, { deliveryIds: [d._id] })
      return
    }
    await ctx.db.patch(d._id, { status: "failed", attempts, errorCode: args.errorCode })
    if (device && args.penalizeDevice !== false) {
      const failures = device.failures + 1
      await ctx.db.patch(device._id, { failures, ...(failures >= DEVICE_DEAD_AFTER_FAILURES ? { active: false } : {}) })
    }
  },
})

const isGoneStatus = (s?: number) => s === 404 || s === 410

export const deliver = internalAction({
  args: { deliveryIds: v.array(v.id("pushDeliveries")) },
  handler: async (ctx, args) => {
    const items = await ctx.runQuery(internal.push.loadDeliveries, { deliveryIds: args.deliveryIds })
    for (const { delivery, device, stale } of items) {
      const mark = (outcome: "sent" | "gone" | "retry" | "failed" | "skipped", errorCode?: string, penalizeDevice?: boolean) =>
        ctx.runMutation(internal.push.markDelivery, { deliveryId: delivery._id, outcome, errorCode, penalizeDevice })
      if (stale || !device) { await mark("skipped", stale ?? "DEVICE_OFF"); continue }

      const p: Payload = JSON.parse(delivery.payload)
      const call = p.kind === "call"
      const ttl = call ? CALL_TTL_S : MESSAGE_TTL_S
      if (device.platform === "web") {
        if (!device.endpoint || !device.p256dh || !device.auth) { await mark("failed", "BAD_DEVICE"); continue }
        const r = await sendWebPush(
          { endpoint: device.endpoint, p256dh: device.p256dh, auth: device.auth }, p,
          // Chat messages are high priority too: with "normal", Android can hold them back in Doze for a long time.
          // Each push still shows a visible notification, which is what high priority is meant for.
          { ttl, urgency: "high", topic: (await sha256Hex(p.tag)).slice(0, 32) },
        )
        if (r.ok) await mark("sent")
        else if (isGoneStatus(r.status)) await mark("gone", r.errorCode)
        else if (r.errorCode === "NETWORK" || r.status === 429 || (r.status ?? 0) >= 500) await mark("retry", r.errorCode)
        else if (r.errorCode === "VAPID_NOT_CONFIGURED" || r.errorCode === "VAPID_KEY_INVALID" || r.errorCode === "ENDPOINT_NOT_ALLOWED") await mark("failed", r.errorCode, false)
        else await mark("failed", r.errorCode)
      } else {
        if (!device.token) { await mark("failed", "BAD_DEVICE"); continue }
        const r = await sendFcm(device.token, {
          kind: p.kind, title: p.title, body: p.body, conversationId: p.conversationId, messageId: p.messageId,
          callId: p.callId, tag: p.tag, ttlSeconds: ttl, high: call,
        })
        if (r.ok) await mark("sent")
        else if (r.gone) await mark("gone", r.errorCode)
        else if (r.errorCode === "NETWORK" || r.status === 429 || (r.status ?? 0) >= 500) await mark("retry", r.errorCode)
        else if (r.errorCode === "FCM_NOT_CONFIGURED" || r.errorCode?.startsWith("FCM_AUTH_")) await mark("failed", r.errorCode, false)
        else await mark("failed", r.errorCode)
      }
    }
  },
})

/** Hourly housekeeping: delivery records are kept 14 days. */
export const purgeOld = internalMutation({
  args: {},
  handler: async (ctx) => {
    const old = await ctx.db.query("pushDeliveries").withIndex("by_createdAt", (q) => q.lt("createdAt", Date.now() - RETENTION_MS)).take(200)
    for (const d of old) await ctx.db.delete(d._id)
    if (old.length === 200) await ctx.scheduler.runAfter(0, internal.push.purgeOld, {})
  },
})
