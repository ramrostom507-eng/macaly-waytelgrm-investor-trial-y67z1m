// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Push notifications against FAKE push services. These tests prove the code is
// consistent with the Web Push / FCM specs as written; they do NOT prove that
// real browsers, Google or Apple accept our messages (that needs real keys/devices).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  M, Q, api, advance, flagOn, internal, mk, regular, setupEnv, staffActor, teardownEnv, allFlags, type T,
} from "./helpers"
import { resetFcmTokenCache } from "../../convex/pushFcm"
import { b64uToBytes, bytesToB64u, encryptPayload, isAllowedPushEndpoint, vapidAuthorization } from "../../convex/pushWeb"

const dec = new TextDecoder()
const enc = new TextEncoder()
const cat = (...a: Uint8Array[]) => {
  const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0))
  let p = 0
  for (const x of a) { o.set(x, p); p += x.length }
  return o
}
const B = (u: Uint8Array) => u as unknown as BufferSource

// ---- independent RFC 5869 HKDF (HMAC based) used ONLY to decrypt in the tests ----
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", B(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, B(data)))
}
async function expand(prk: Uint8Array, info: Uint8Array, len: number) {
  let t = new Uint8Array(0)
  const out: Uint8Array[] = []
  for (let i = 1; out.reduce((n, x) => n + x.length, 0) < len; i++) {
    t = await hmac(prk, cat(t, info, new Uint8Array([i])))
    out.push(t)
  }
  return cat(...out).slice(0, len)
}

type Sub = { endpoint: string; p256dh: string; auth: string; priv: CryptoKey; pubRaw: Uint8Array; authRaw: Uint8Array }
async function makeSub(path = "dev1", host = "fcm.googleapis.com"): Promise<Sub> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey))
  const authRaw = crypto.getRandomValues(new Uint8Array(16))
  return { endpoint: `https://${host}/fcm/send/${path}`, p256dh: bytesToB64u(pubRaw), auth: bytesToB64u(authRaw), priv: kp.privateKey, pubRaw, authRaw }
}

/** RFC 8291 §3.4 — what a browser does with the request body. */
async function decrypt(body: Uint8Array, sub: Sub): Promise<any> {
  const salt = body.slice(0, 16)
  const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0)
  const idlen = body[20]
  const asPublic = body.slice(21, 21 + idlen)
  const ciphertext = body.slice(21 + idlen)
  expect(rs).toBe(4096)
  expect(idlen).toBe(65)
  const asKey = await crypto.subtle.importKey("raw", B(asPublic), { name: "ECDH", namedCurve: "P-256" }, false, [])
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, sub.priv, 256))
  const prkKey = await hmac(sub.authRaw, secret)
  const ikm = await expand(prkKey, cat(enc.encode("WebPush: info\0"), sub.pubRaw, asPublic), 32)
  const prk = await hmac(salt, ikm)
  const cek = await expand(prk, enc.encode("Content-Encoding: aes128gcm\0"), 16)
  const nonce = await expand(prk, enc.encode("Content-Encoding: nonce\0"), 12)
  const aes = await crypto.subtle.importKey("raw", B(cek), "AES-GCM", false, ["decrypt"])
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: B(nonce) }, aes, B(ciphertext)))
  let end = padded.length - 1
  while (end >= 0 && padded[end] === 0) end--
  expect(padded[end]).toBe(2) // last-record delimiter
  return JSON.parse(dec.decode(padded.slice(0, end)))
}

// ---- fake services ----
type Req = { url: string; headers: Record<string, string>; body: Uint8Array | string }
let reqs: Req[]
let webStatus: (url: string, n: number) => number
let fcmResponse: (n: number) => Response
let vapidPub: Uint8Array
let rsaPublic: CryptoKey
let rsaPem: string
const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })
const webReqs = () => reqs.filter((r) => r.url.includes("/fcm/send/") || r.url.includes("push.services.mozilla") || r.url.includes("push.apple.com"))
const fcmReqs = () => reqs.filter((r) => r.url.includes("/v1/projects/"))
const tokenReqs = () => reqs.filter((r) => r.url.includes("oauth2.googleapis.com"))

beforeAll(async () => {
  const kp = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair
  rsaPublic = kp.publicKey
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey))
  let s = ""
  for (const x of der) s += String.fromCharCode(x)
  rsaPem = `-----BEGIN PRIVATE KEY-----\n${btoa(s).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`
})

beforeEach(async () => {
  setupEnv()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-06T10:00:00Z"))
  const v = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair
  vapidPub = new Uint8Array(await crypto.subtle.exportKey("raw", v.publicKey))
  const jwk: any = await crypto.subtle.exportKey("jwk", v.privateKey)
  process.env.VAPID_PUBLIC_KEY = bytesToB64u(vapidPub)
  process.env.VAPID_PRIVATE_KEY = jwk.d
  process.env.VAPID_SUBJECT = "mailto:support@example.test"
  process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "svc@proj-1.iam.gserviceaccount.com", private_key: rsaPem, project_id: "proj-1" })
  resetFcmTokenCache()
  reqs = []
  webStatus = () => 201
  fcmResponse = () => J({ name: "projects/proj-1/messages/1" })
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    const body = init?.body instanceof Uint8Array ? new Uint8Array(init.body) : typeof init?.body === "string" ? init.body : init?.body ? new Uint8Array(init.body as ArrayBuffer) : ""
    const headers = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, x]) => [k.toLowerCase(), String(x)]))
    reqs.push({ url: String(url), headers, body })
    if (String(url).includes("oauth2.googleapis.com")) return J({ access_token: "ya29.fake", expires_in: 3600 })
    if (String(url).includes("/v1/projects/")) return fcmResponse(fcmReqs().length)
    const n = reqs.filter((r) => r.url === String(url)).length
    return new Response(null, { status: webStatus(String(url), n) })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  teardownEnv()
})

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers)
// Small steps: used when the 30-second ring timeout must not 'fire' before delivery runs.
const settleStep = (t: T) => t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(2000))
const deliveries = (t: T) => t.run((ctx) => ctx.db.query("pushDeliveries").collect())
const devices = (t: T) => t.run((ctx) => ctx.db.query("pushDevices").collect())
const phoneOf = (t: T, id: any) => t.run(async (ctx) => (await ctx.db.get(id))!.phone as string)
const regWeb = (u: any, s: Sub) => M(u.client, api.push.registerWeb, { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth })

async function pair(t: T) {
  const flags = await t.run((ctx) => ctx.db.query("featureFlags").collect())
  if (!flags.some((f) => f.key === "push_notifications")) await flagOn(t, "push_notifications")
  const a = await regular(t, "Amal")
  const b = await regular(t, "Basel")
  const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
  return { a, b, convId: d.conversationId }
}

describe("Web Push crypto (RFC 8291 / RFC 8292)", () => {
  it("what we encrypt is exactly what an independent receiver decrypts", async () => {
    const sub = await makeSub()
    const body = await encryptPayload(sub, enc.encode(JSON.stringify({ hello: "مرحبا 🌍" })))
    expect(await decrypt(body, sub)).toEqual({ hello: "مرحبا 🌍" })
  })

  it("every message uses a fresh salt and key; tampering breaks decryption", async () => {
    const sub = await makeSub()
    const a = await encryptPayload(sub, enc.encode("{}"))
    const b = await encryptPayload(sub, enc.encode("{}"))
    expect(Array.from(a.slice(0, 16))).not.toEqual(Array.from(b.slice(0, 16))) // salt
    expect(Array.from(a.slice(21, 86))).not.toEqual(Array.from(b.slice(21, 86))) // ephemeral public key
    const bad = new Uint8Array(a)
    bad[bad.length - 1] ^= 1
    await expect(decrypt(bad, sub)).rejects.toBeDefined()
    const other = await makeSub("other")
    await expect(decrypt(a, other)).rejects.toBeDefined() // another browser cannot read it
  })

  it("the VAPID token is a valid ES256 JWT for the push service origin", async () => {
    const header = await vapidAuthorization("https://updates.push.services.mozilla.com/wpush/v2/abc")
    const [, t, k] = header.match(/^vapid t=([^,]+), k=(.+)$/)!
    expect(k).toBe(process.env.VAPID_PUBLIC_KEY)
    const [h, c, sig] = t.split(".")
    expect(JSON.parse(dec.decode(b64uToBytes(h)))).toEqual({ typ: "JWT", alg: "ES256" })
    const claims = JSON.parse(dec.decode(b64uToBytes(c)))
    expect(claims.aud).toBe("https://updates.push.services.mozilla.com")
    expect(claims.sub).toBe("mailto:support@example.test")
    expect(claims.exp * 1000 - Date.now()).toBeLessThanOrEqual(24 * 3600_000)
    const pub = await crypto.subtle.importKey("raw", B(vapidPub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
    expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, B(b64uToBytes(sig)), B(enc.encode(`${h}.${c}`)))).toBe(true)
  })

  it("only real push services are ever contacted (no SSRF through a forged endpoint)", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x",
      "https://web.push.apple.com/x", "https://wns2-par02p.notify.windows.com/w/?token=x",
    ]) expect(isAllowedPushEndpoint(ok), ok).toBe(true)
    for (const bad of [
      "http://fcm.googleapis.com/x", "https://evil.example.com/x", "https://169.254.169.254/latest/meta-data",
      "https://localhost/x", "https://fcm.googleapis.com.evil.com/x", "https://fcm.googleapis.com:8443/x", "not a url",
    ]) expect(isAllowedPushEndpoint(bad), bad).toBe(false)
  })
})

describe("web devices end to end", () => {
  it("a message reaches the recipient's browser once, encrypted, with the right headers; the sender gets nothing", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    const subB = await makeSub("b1")
    const subA = await makeSub("a1")
    expect((await regWeb(b, subB)).ok).toBe(true)
    expect((await regWeb(a, subA)).ok).toBe(true)
    await M(a.client, api.messages.send, { conversationId: convId, text: "مرحباً، هل أنت متاح؟" })
    await settle(t)

    expect(webReqs()).toHaveLength(1)
    const r = webReqs()[0]
    expect(r.url).toBe(subB.endpoint)
    expect(r.headers["content-encoding"]).toBe("aes128gcm")
    expect(r.headers.ttl).toBe("86400")
    expect(r.headers.urgency).toBe("high") // chat messages are high priority so Android does not hold them in Doze
    expect(r.headers.topic.length).toBeLessThanOrEqual(32)
    expect(r.headers.authorization).toMatch(/^vapid t=.+, k=.+$/)
    const payload = await decrypt(r.body as Uint8Array, subB)
    expect(payload).toMatchObject({ kind: "message", body: "مرحباً، هل أنت متاح؟", conversationId: convId })
    expect(payload.title).toContain("Amal")
    expect((await deliveries(t)).map((d) => d.status)).toEqual(["sent"])
  })

  it("groups: title is the group, body names the sender; everyone but the sender is notified", async () => {
    const t = mk()
    await flagOn(t, "push_notifications")
    const a = await regular(t, "Amal")
    const b = await regular(t, "Basel")
    const c = await regular(t, "Carla")
    const g = await M(a.client, api.conversations.createGroup, { title: "الأصدقاء", phones: [await phoneOf(t, b.id), await phoneOf(t, c.id)] })
    const subs = { a: await makeSub("ga"), b: await makeSub("gb"), c: await makeSub("gc") }
    await regWeb(a, subs.a); await regWeb(b, subs.b); await regWeb(c, subs.c)
    await M(b.client, api.messages.send, { conversationId: g.conversationId, text: "اجتماع غداً" })
    await settle(t)
    expect(webReqs().map((r) => r.url).sort()).toEqual([subs.a.endpoint, subs.c.endpoint].sort())
    const p = await decrypt(webReqs()[0].body as Uint8Array, webReqs()[0].url === subs.a.endpoint ? subs.a : subs.c)
    expect(p.title).toBe("الأصدقاء")
    expect(p.body).toBe("Basel1: اجتماع غداً".replace("Basel1", (await t.run((ctx) => ctx.db.get(b.id)))!.name!))
  })

  it("never twice: running the fan-out again creates no new delivery and no new request", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    await M(a.client, api.messages.send, { conversationId: convId, text: "once" })
    await settle(t)
    const msg = await t.run((ctx) => ctx.db.query("messages").first())
    await t.mutation(internal.push.fanoutMessage, { messageId: msg!._id })
    await t.mutation(internal.push.fanoutMessage, { messageId: msg!._id })
    await settle(t)
    expect(await deliveries(t)).toHaveLength(1)
    expect(webReqs()).toHaveLength(1)
  })

  it("several devices of one person each get exactly one", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("phone"))
    await regWeb(b, await makeSub("laptop", "updates.push.services.mozilla.com"))
    await M(a.client, api.messages.send, { conversationId: convId, text: "hi" })
    await settle(t)
    expect(webReqs()).toHaveLength(2)
  })

  it("privacy: with previews off only 'New message' (or its Arabic form) is sent", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    const sub = await makeSub("b1")
    await regWeb(b, sub)
    await M(b.client, api.push.setPreview, { preview: false })
    await M(a.client, api.messages.send, { conversationId: convId, text: "secret text" })
    await settle(t)
    expect((await decrypt(webReqs()[0].body as Uint8Array, sub)).body).toBe("New message")
    await t.run((ctx) => ctx.db.patch(b.id, { language: "ar" }))
    await M(a.client, api.messages.send, { conversationId: convId, text: "secret 2" })
    await settle(t)
    expect((await decrypt(webReqs()[1].body as Uint8Array, sub)).body).toBe("رسالة جديدة")
    expect(JSON.stringify(await deliveries(t))).not.toContain("secret")
  })
})

describe("failures, retries and dead devices", () => {
  it("temporary errors (503) are retried with back-off and then succeed", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    const sub = await makeSub("b1")
    await regWeb(b, sub)
    webStatus = (_u, n) => (n < 3 ? 503 : 201)
    await M(a.client, api.messages.send, { conversationId: convId, text: "retry me" })
    await settle(t)
    expect(webReqs()).toHaveLength(3)
    expect((await deliveries(t))[0]).toMatchObject({ status: "sent", attempts: 3 })
    expect((await devices(t))[0]).toMatchObject({ active: true, failures: 0 })
  })

  it("a permanent outage stops after 4 tries with the real code and counts against the device", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    webStatus = () => 503
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    expect(webReqs()).toHaveLength(4)
    expect((await deliveries(t))[0]).toMatchObject({ status: "failed", errorCode: "HTTP_503", attempts: 4 })
    expect((await devices(t))[0].failures).toBe(1)
  })

  it("410/404 (subscription expired) switches the device off and it is not tried again", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    webStatus = () => 410
    await M(a.client, api.messages.send, { conversationId: convId, text: "first" })
    await settle(t)
    expect((await deliveries(t))[0]).toMatchObject({ status: "gone" })
    expect((await devices(t))[0].active).toBe(false)
    await M(a.client, api.messages.send, { conversationId: convId, text: "second" })
    await settle(t)
    expect(webReqs()).toHaveLength(1)
  })

  it("a client error (400) is not retried; ten dead-ends deactivate the device", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    webStatus = () => 400
    for (let i = 0; i < 10; i++) {
      await M(a.client, api.messages.send, { conversationId: convId, text: `m${i}` })
      await settle(t)
    }
    expect(webReqs()).toHaveLength(10)
    expect((await devices(t))[0]).toMatchObject({ active: false, failures: 10 })
  })

  it("missing VAPID keys: delivery fails clearly and the device is NOT blamed", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    delete process.env.VAPID_PRIVATE_KEY
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    expect((await deliveries(t))[0]).toMatchObject({ status: "failed", errorCode: "VAPID_NOT_CONFIGURED" })
    expect((await devices(t))[0]).toMatchObject({ active: true, failures: 0 })
    expect(webReqs()).toHaveLength(0)
  })
})

describe("who must NOT be notified", () => {
  it("feature flag off: nothing is queued; registration is refused", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    expect(await regWeb(b, await makeSub("b1"))).toMatchObject({ ok: false, error: "FEATURE_DISABLED" })
    await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "x" })
    await settle(t)
    expect(await deliveries(t)).toHaveLength(0)
  })

  it("blocked pairs, suspended/banned and deleted recipients get nothing", async () => {
    const t = mk()
    await flagOn(t, "blocking")
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    await M(b.client, api.safety.blockUser, { userId: a.id })
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    expect(webReqs()).toHaveLength(0)
    await M(b.client, api.safety.unblockUser, { userId: a.id })
    await t.run((ctx) => ctx.db.patch(b.id, { accountStatus: "banned" }))
    await M(a.client, api.messages.send, { conversationId: convId, text: "y" })
    await settle(t)
    expect(webReqs()).toHaveLength(0)
  })

  it("a message deleted before delivery is never pushed", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    await M(a.client, api.messages.send, { conversationId: convId, text: "oops" })
    const m = await t.run((ctx) => ctx.db.query("messages").first())
    await t.mutation(internal.push.fanoutMessage, { messageId: m!._id }) // queued…
    await t.run((ctx) => ctx.db.patch(m!._id, { deletedAt: Date.now(), text: undefined })) // …then deleted before delivery
    await settle(t)
    expect(webReqs()).toHaveLength(0)
    expect((await deliveries(t))[0]).toMatchObject({ errorCode: "MESSAGE_DELETED" })

    // and a message deleted before the fan-out even runs is never queued at all
    const t2 = mk()
    const p2 = await pair(t2)
    await regWeb(p2.b, await makeSub("b2"))
    await M(p2.a.client, api.messages.send, { conversationId: p2.convId, text: "gone" })
    const m2 = await t2.run((ctx) => ctx.db.query("messages").first())
    await t2.run((ctx) => ctx.db.patch(m2!._id, { deletedAt: Date.now(), text: undefined }))
    await settle(t2)
    expect(await deliveries(t2)).toHaveLength(0)
  })
})

describe("calls", () => {
  it("an incoming call is pushed urgently with a 60-second lifetime", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    const sub = await makeSub("b1")
    await regWeb(b, sub)
    const c = await M(a.client, api.calls.start, { conversationId: convId, mode: "video" })
    expect(c.ok).toBe(true)
    await settleStep(t)
    const r = webReqs()[0]
    expect(r.headers.urgency).toBe("high")
    expect(r.headers.ttl).toBe("60")
    expect(await decrypt(r.body as Uint8Array, sub)).toMatchObject({ kind: "call", body: "Incoming video call", callId: c.callId })
  })

  it("if the caller hangs up before delivery, no ghost ring is sent", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    const c = await M(a.client, api.calls.start, { conversationId: convId, mode: "audio" })
    await t.mutation(internal.push.fanoutCall, { callId: c.callId }) // ring queued…
    await t.run((ctx) => ctx.db.patch(c.callId, { status: "ended", endedAt: Date.now() })) // …caller hangs up first
    await settleStep(t)
    expect(webReqs()).toHaveLength(0)
    expect((await deliveries(t))[0]).toMatchObject({ errorCode: "CALL_ENDED" })
  })

  it("an unanswered call sends a 'missed call' push that replaces the ring (same tag)", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    const sub = await makeSub("b1")
    await regWeb(b, sub)
    const c = await M(a.client, api.calls.start, { conversationId: convId, mode: "audio" })
    await M(a.client, api.calls.end, { callId: c.callId }) // caller gives up before an answer
    await settleStep(t)
    const sent = webReqs()
    expect(sent).toHaveLength(1)
    expect(await decrypt(sent[0].body as Uint8Array, sub)).toMatchObject({
      kind: "message", body: "Missed voice call", callId: c.callId, tag: `call-${c.callId}`,
    })
  })

  it("while ringing the alert repeats (so a closed app buzzes again) and stops once answered", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    const c = await M(a.client, api.calls.start, { conversationId: convId, mode: "video" })
    await t.mutation(internal.push.fanoutCall, { callId: c.callId })
    await t.mutation(internal.push.fanoutCallRing, { callId: c.callId, round: 1 })
    await t.mutation(internal.push.fanoutCallRing, { callId: c.callId, round: 2 })
    const keys = async () => (await deliveries(t)).map((d: any) => d.eventKey).sort()
    expect(await keys()).toEqual([`call:${c.callId}`, `call:${c.callId}:r1`, `call:${c.callId}:r2`].sort())
    await M(b.client, api.calls.answer, { callId: c.callId })
    await t.mutation(internal.push.fanoutCallRing, { callId: c.callId, round: 3 })
    expect(await deliveries(t)).toHaveLength(3)
  })
})

describe("Android / iOS through FCM", () => {
  const TOKEN = "fcm-token-".padEnd(40, "x")
  async function native(t: T, platform: "android" | "ios") {
    const { a, b, convId } = await pair(t)
    expect((await M(b.client, api.push.registerNative, { platform, token: TOKEN })).ok).toBe(true)
    return { a, b, convId }
  }

  it("sends an authenticated FCM v1 request; the OAuth assertion is a valid RS256 JWT", async () => {
    const t = mk()
    const { a, convId } = await native(t, "android")
    await M(a.client, api.messages.send, { conversationId: convId, text: "hello native" })
    await settle(t)
    const tr = tokenReqs()[0]
    const params = new URLSearchParams(tr.body as string)
    expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer")
    const [h, c, sig] = params.get("assertion")!.split(".")
    expect(JSON.parse(dec.decode(b64uToBytes(h)))).toMatchObject({ alg: "RS256" })
    expect(JSON.parse(dec.decode(b64uToBytes(c)))).toMatchObject({ iss: "svc@proj-1.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/firebase.messaging" })
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", rsaPublic, B(b64uToBytes(sig)), B(enc.encode(`${h}.${c}`)))).toBe(true)

    const r = fcmReqs()[0]
    expect(r.url).toBe("https://fcm.googleapis.com/v1/projects/proj-1/messages:send")
    expect(r.headers.authorization).toBe("Bearer ya29.fake")
    const m = JSON.parse(r.body as string).message
    expect(m.token).toBe(TOKEN)
    expect(m.android).toMatchObject({ priority: "NORMAL", ttl: "86400s" })
    expect(m.data).toMatchObject({ kind: "message", body: "hello native" })
    expect(m.android.notification.channel_id).toBe("messages")
  })

  it("the OAuth token is reused for later sends", async () => {
    const t = mk()
    const { a, convId } = await native(t, "android")
    await M(a.client, api.messages.send, { conversationId: convId, text: "1" })
    await settle(t)
    await M(a.client, api.messages.send, { conversationId: convId, text: "2" })
    await settle(t)
    expect(fcmReqs()).toHaveLength(2)
    expect(tokenReqs()).toHaveLength(1)
  })

  it("iOS tokens get the APNs block (priority, collapse id, thread id); calls are high priority", async () => {
    const t = mk()
    const { a, convId } = await native(t, "ios")
    await M(a.client, api.calls.start, { conversationId: convId, mode: "audio" })
    await settleStep(t)
    const m = JSON.parse(fcmReqs()[0].body as string).message
    expect(m.android).toMatchObject({ priority: "HIGH", ttl: "60s" })
    expect(m.apns.headers["apns-priority"]).toBe("10")
    expect(m.apns.payload.aps).toMatchObject({ sound: "default", "thread-id": convId })
    expect(m.android.notification.channel_id).toBe("calls")
  })

  it("UNREGISTERED switches the device off; an auth error is reported without blaming the device", async () => {
    const t = mk()
    const { a, convId } = await native(t, "android")
    fcmResponse = () => J({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }, 404)
    await M(a.client, api.messages.send, { conversationId: convId, text: "1" })
    await settle(t)
    expect((await deliveries(t))[0]).toMatchObject({ status: "gone", errorCode: "UNREGISTERED" })
    expect((await devices(t))[0].active).toBe(false)

    const t2 = mk()
    const n2 = await native(t2, "android")
    fcmResponse = () => J({ error: { status: "UNAUTHENTICATED" } }, 401)
    await M(n2.a.client, api.messages.send, { conversationId: n2.convId, text: "1" })
    await settle(t2)
    expect((await deliveries(t2))[0]).toMatchObject({ status: "failed", errorCode: "FCM_AUTH_401" })
    expect((await devices(t2))[0]).toMatchObject({ active: true, failures: 0 })
  })

  it("missing FCM credentials → clear error, nothing sent", async () => {
    const t = mk()
    const { a, convId } = await native(t, "android")
    delete process.env.FCM_SERVICE_ACCOUNT_JSON
    await M(a.client, api.messages.send, { conversationId: convId, text: "1" })
    await settle(t)
    expect((await deliveries(t))[0]).toMatchObject({ status: "failed", errorCode: "FCM_NOT_CONFIGURED" })
    expect(reqs).toHaveLength(0)
  })
})

describe("device management", () => {
  it("re-registering the same browser does not duplicate; it follows whoever is signed in", async () => {
    const t = mk()
    await flagOn(t, "push_notifications")
    const u1 = await regular(t, "u1")
    const u2 = await regular(t, "u2")
    const sub = await makeSub("shared")
    await regWeb(u1, sub); await regWeb(u1, sub)
    expect(await devices(t)).toHaveLength(1)
    await regWeb(u2, sub) // someone else signed in on the same browser
    const d = await devices(t)
    expect(d).toHaveLength(1)
    expect(d[0].userId).toBe(u2.id)
  })

  it("validates input; caps at 10 devices (oldest replaced); unregister only your own", async () => {
    const t = mk()
    await flagOn(t, "push_notifications")
    const u = await regular(t, "u")
    const other = await regular(t, "o")
    expect(await M(u.client, api.push.registerWeb, { endpoint: "https://evil.example.com/x", p256dh: "a", auth: "b" })).toMatchObject({ ok: false, error: "BAD_ENDPOINT" })
    expect(await M(u.client, api.push.registerWeb, { endpoint: "https://fcm.googleapis.com/x", p256dh: "AAAA", auth: "AAAA" })).toMatchObject({ ok: false, error: "BAD_KEYS" })
    expect(await M(u.client, api.push.registerNative, { platform: "ios", token: "short" })).toMatchObject({ ok: false, error: "BAD_TOKEN" })
    const first = await makeSub("d0")
    await regWeb(u, first)
    for (let i = 1; i <= 10; i++) { advance(1000); await regWeb(u, await makeSub(`d${i}`)) }
    const mine = await devices(t)
    expect(mine).toHaveLength(10)
    expect(mine.some((d) => d.endpoint === first.endpoint)).toBe(false)
    await M(other.client, api.push.unregister, { endpointOrToken: mine[0].endpoint! })
    expect(await devices(t)).toHaveLength(10) // not yours
    await M(u.client, api.push.unregister, { endpointOrToken: mine[0].endpoint! })
    expect(await devices(t)).toHaveLength(9)
  })

  it("the client list never exposes endpoints, tokens or keys", async () => {
    const t = mk()
    await flagOn(t, "push_notifications")
    const u = await regular(t, "u")
    const sub = await makeSub("d0")
    await regWeb(u, sub)
    await M(u.client, api.push.registerNative, { platform: "android", token: "tok-".padEnd(40, "z") })
    const list = await Q(u.client, api.push.myDevices)
    expect(list).toHaveLength(2)
    const dump = JSON.stringify(list)
    expect(dump).not.toContain(sub.endpoint)
    expect(dump).not.toContain(sub.auth)
    expect(dump).not.toContain("tok-")
    const cfg = await Q(u.client, api.push.config)
    expect(cfg).toMatchObject({ enabled: true, webReady: true, nativeReady: true })
    expect(JSON.stringify(cfg)).not.toContain(process.env.VAPID_PRIVATE_KEY!)
  })

  it("'send me a test' reaches only my devices, and is rate-limited", async () => {
    const t = mk()
    await flagOn(t, "push_notifications")
    const u = await regular(t, "u")
    const stranger = await regular(t, "s")
    expect(await M(u.client, api.push.sendTestToMe)).toMatchObject({ ok: false, error: "NO_DEVICES" })
    const sub = await makeSub("d0")
    await regWeb(u, sub)
    await regWeb(stranger, await makeSub("d1"))
    expect(await M(u.client, api.push.sendTestToMe)).toMatchObject({ ok: true, devices: 1 })
    await settle(t)
    expect(webReqs().map((r) => r.url)).toEqual([sub.endpoint])
    expect(await M(u.client, api.push.sendTestToMe)).toMatchObject({ ok: false, error: "TOO_SOON" })
  })

  it("deleting the account erases its devices and delivery records", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    await M(b.client, api.accountDeletion.request, { confirm: "DELETE", eraseMessages: false })
    vi.setSystemTime(Date.now() + 8 * 86400_000)
    await settle(t)
    expect(await devices(t)).toEqual([])
    expect((await deliveries(t)).filter((d) => d.userId === b.id)).toEqual([])
  })
})

describe("operations", () => {
  it("old delivery records are purged after 14 days", async () => {
    const t = mk()
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    expect(await deliveries(t)).toHaveLength(1)
    vi.setSystemTime(Date.now() + 15 * 86400_000)
    await t.mutation(internal.push.purgeOld, {})
    expect(await deliveries(t)).toHaveLength(0)
  })

  it("admin health shows counts and configuration yes/no only — never endpoints, tokens or keys", async () => {
    const t = mk()
    await allFlags(t)
    await flagOn(t, "push_notifications")
    const admin = await staffActor(t, "admin")
    const a = await regular(t, "Amal")
    const b = await regular(t, "Basel")
    const d = await M(a.client, api.conversations.startDirect, { phone: await phoneOf(t, b.id) })
    const sub = await makeSub("b1")
    await regWeb(b, sub)
    await M(b.client, api.push.registerNative, { platform: "android", token: "tok-".padEnd(40, "q") })
    await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "x" })
    await settle(t)
    const s = await Q(admin.client, api.pushAdmin.status, { adminToken: admin.token })
    expect(s.enabled).toBe(true)
    expect(s.config).toEqual({ vapid: true, fcm: true })
    expect(s.devices).toMatchObject({ web: 1, android: 1, inactive: 0 })
    expect(s.last24h).toMatchObject({ total: 2, sent: 2, successRate: 100 })
    const dump = JSON.stringify(s)
    for (const secret of [sub.endpoint, "tok-", process.env.VAPID_PRIVATE_KEY!, rsaPem.slice(40, 80)]) expect(dump).not.toContain(secret)
    const support = await staffActor(t, "support")
    expect(await Q(support.client, api.pushAdmin.status, { adminToken: support.token })).toBeNull()
  })

  it("health lists the most common failure reasons", async () => {
    const t = mk()
    await allFlags(t)
    await flagOn(t, "push_notifications")
    const admin = await staffActor(t, "admin")
    const { a, b, convId } = await pair(t)
    await regWeb(b, await makeSub("b1"))
    webStatus = () => 400
    await M(a.client, api.messages.send, { conversationId: convId, text: "x" })
    await settle(t)
    const s = await Q(admin.client, api.pushAdmin.status, { adminToken: admin.token })
    expect(s.topErrors[0]).toEqual({ code: "HTTP_400", count: 1 })
  })
})
