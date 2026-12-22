// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Phone verification by SMS, with FAKE providers (no real SMS is ever sent).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  M, Q, REASON, advance, api, flagOn, mk, regular, setupEnv, staffActor, teardownEnv, type T,
} from "./helpers"
import { countryOf } from "../../convex/smsProviders"

const SECRET = "sms-secret-789"
let sent: { url: string; body: string }[] = []
let infobip: () => Response
let vonage: () => Response
const A = (c: any, fn: any, args: any = {}): Promise<any> => c.action(fn, args)
const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status })

beforeEach(() => {
  setupEnv()
  process.env.SMS_INFOBIP_BASE_URL = "https://ib.test"
  process.env.SMS_INFOBIP_API_KEY = SECRET
  process.env.SMS_SENDER = "WAYTELGRM"
  delete process.env.SMS_VONAGE_API_KEY
  delete process.env.SMS_VONAGE_API_SECRET
  delete process.env.SMS_HTTP_URL
  delete process.env.SMS_HTTP_AUTH
  delete process.env.SMS_TEST_MODE
  sent = []
  infobip = () => J({ messages: [{ messageId: "m1" }] })
  vonage = () => J({ messages: [{ status: "0", "message-id": "v1" }] })
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    sent.push({ url: String(url), body: String(init?.body ?? "") })
    return String(url).includes("nexmo") ? vonage() : infobip()
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  teardownEnv()
})

const lastCode = () => {
  const body = sent[sent.length - 1].body
  return (body.match(/WAYTELGRM: (\d{6})/) ?? body.match(/WAYTELGRM%3A\+(\d{6})/))![1]
}
async function on(t: T, ...flags: string[]) {
  await flagOn(t, "phone_verification")
  for (const f of flags) await flagOn(t, f)
}
const rows = (t: T) => t.run((ctx) => ctx.db.query("otpRequests").collect())
const user = (t: T, id: any) => t.run((ctx) => ctx.db.get(id))

describe("send and verify", () => {
  it("is off by default", async () => {
    const t = mk()
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "FEATURE_DISABLED" })
    expect(sent).toHaveLength(0)
  })

  it("sends a 6-digit code to the person's OWN number and verifies it", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    const r = await A(u.client, api.otp.requestCode)
    expect(r).toMatchObject({ ok: true, retryAfterSec: 60 })
    expect(sent).toHaveLength(1)
    const phone = (await user(t, u.id))!.phone!
    expect(sent[0].url).toBe("https://ib.test/sms/2/text/advanced")
    expect(sent[0].body).toContain(phone.replace("+", ""))
    expect(sent[0].body).toMatch(/WAYTELGRM: \d{6}/)
    expect((await M(u.client, api.otp.verifyCode, { code: lastCode() })).ok).toBe(true)
    expect((await user(t, u.id))!.phoneVerificationTime).toBeDefined()
    expect(await Q(u.client, api.otp.status)).toMatchObject({ verified: true })
  })

  it("the code is stored only as a hash; no code, number or key reaches the audit log", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    await A(u.client, api.otp.requestCode)
    const code = lastCode()
    const phone = (await user(t, u.id))!.phone!
    const audit = JSON.stringify(await t.run((ctx) => ctx.db.query("auditLog").collect()))
    const stored = JSON.stringify(await rows(t))
    expect(stored).not.toContain(code) // only a hash is stored
    expect(stored).not.toContain(SECRET)
    expect(audit).not.toContain(phone) // the number is kept only in the request row (needed for per-number limits)
    expect(audit).not.toContain(code)
    expect(audit).not.toContain(SECRET)
    await M(u.client, api.otp.verifyCode, { code })
    expect((await rows(t))[0].codeHash).toBeUndefined() // cleared after use
  })

  it("wrong codes are limited to 5 attempts; the right code then no longer works", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    await A(u.client, api.otp.requestCode)
    const code = lastCode()
    for (let i = 0; i < 5; i++) expect(await M(u.client, api.otp.verifyCode, { code: "000000" })).toMatchObject({ ok: false })
    expect(await M(u.client, api.otp.verifyCode, { code })).toMatchObject({ ok: false, error: "TOO_MANY_ATTEMPTS" })
  })

  it("a code expires after 10 minutes, and cannot be used twice", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    await A(u.client, api.otp.requestCode)
    const code = lastCode()
    advance(11 * 60_000)
    expect(await M(u.client, api.otp.verifyCode, { code })).toMatchObject({ ok: false, error: "EXPIRED" })
    await A(u.client, api.otp.requestCode)
    const fresh = lastCode()
    expect((await M(u.client, api.otp.verifyCode, { code: fresh })).ok).toBe(true)
    expect(await M(u.client, api.otp.verifyCode, { code: fresh })).toMatchObject({ ok: false })
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "ALREADY_VERIFIED" })
  })

  it("a code cannot be used by another account", async () => {
    const t = mk()
    await on(t)
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    await A(a.client, api.otp.requestCode)
    expect(await M(b.client, api.otp.verifyCode, { code: lastCode() })).toMatchObject({ ok: false })
    expect((await user(t, b.id))!.phoneVerificationTime).toBeUndefined()
  })
})

describe("providers", () => {
  it("falls back to the next provider when the first one fails", async () => {
    const t = mk()
    await on(t)
    process.env.SMS_VONAGE_API_KEY = "k"
    process.env.SMS_VONAGE_API_SECRET = "s"
    infobip = () => J({}, 500)
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: true })
    expect(sent.map((s) => (s.url.includes("nexmo") ? "vonage" : "infobip"))).toEqual(["infobip", "vonage"])
    expect((await rows(t))[0]).toMatchObject({ status: "sent", provider: "vonage" })
  })

  it("when every provider fails the real code is recorded and the code is discarded", async () => {
    const t = mk()
    await on(t)
    infobip = () => J({}, 401)
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "SEND_FAILED" })
    expect((await rows(t))[0]).toMatchObject({ status: "failed", errorCode: "HTTP_401", provider: "infobip" })
    expect((await rows(t))[0].codeHash).toBeUndefined()
  })

  it("no configured provider → NO_PROVIDER (nothing is sent); the 'test' provider is off unless SMS_TEST_MODE", async () => {
    const t = mk()
    await on(t)
    delete process.env.SMS_INFOBIP_API_KEY
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "NO_PROVIDER" })
    await t.run((ctx) => ctx.db.insert("otpSettings", { providers: ["test"], dailyCapPerCountry: 10, blockedCountries: [], updatedAt: Date.now() }))
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "NO_PROVIDER" })
    process.env.SMS_TEST_MODE = "true"
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: true })
    expect(sent).toHaveLength(0)
  })

  it("test mode: no SMS is sent and the fixed test code verifies; a wrong code is refused", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    process.env.SMS_TEST_MODE = "true"
    await t.run((ctx) => ctx.db.insert("otpSettings", { providers: ["test"], dailyCapPerCountry: 10, blockedCountries: [], updatedAt: Date.now() }))
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: true })
    expect(sent).toHaveLength(0)
    expect(await M(u.client, api.otp.verifyCode, { code: "000000" })).toMatchObject({ ok: false, error: "WRONG_CODE" })
    expect((await M(u.client, api.otp.verifyCode, { code: "123456" })).ok).toBe(true)
    expect((await user(t, u.id))!.phoneVerificationTime).toBeDefined()
  })

  it("without test mode the fixed code does not work (real providers use random codes)", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: true })
    const real = lastCode()
    const guess = real === "123456" ? "654321" : "123456"
    expect((await M(u.client, api.otp.verifyCode, { code: guess })).ok).toBe(false)
    expect((await M(u.client, api.otp.verifyCode, { code: real })).ok).toBe(true)
  })

  it("detects the country from the number", () => {
    expect(countryOf("+963944000000")).toBe("SY")
    expect(countryOf("+966501234567")).toBe("SA")
    expect(countryOf("+14155550123")).toBe("US")
    expect(countryOf("+447700900123")).toBe("GB")
    expect(countryOf("+99999999999")).toBe("ZZ")
  })
})

describe("abuse and cost controls", () => {
  it("60-second cooldown, then 3 per hour per number", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    expect((await A(u.client, api.otp.requestCode)).ok).toBe(true)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "TOO_SOON" })
    advance(61_000)
    expect((await A(u.client, api.otp.requestCode)).ok).toBe(true)
    advance(61_000)
    expect((await A(u.client, api.otp.requestCode)).ok).toBe(true)
    advance(61_000)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "PHONE_LIMIT" })
    expect(sent).toHaveLength(3)
  })

  it("a daily cap per country stops sending (and is audited as an alert)", async () => {
    const t = mk()
    await on(t)
    await t.run((ctx) => ctx.db.insert("otpSettings", { providers: ["infobip"], dailyCapPerCountry: 2, blockedCountries: [], updatedAt: Date.now() }))
    const users = [await regular(t, "a"), await regular(t, "b"), await regular(t, "c")]
    expect((await A(users[0].client, api.otp.requestCode)).ok).toBe(true)
    expect((await A(users[1].client, api.otp.requestCode)).ok).toBe(true)
    expect(await A(users[2].client, api.otp.requestCode)).toMatchObject({ ok: false, error: "COUNTRY_CAP" })
    expect(sent).toHaveLength(2)
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.some((l) => l.action === "otp.request" && JSON.stringify(l.metadata).includes("COUNTRY_CAP"))).toBe(true)
  })

  it("blocked countries never receive SMS", async () => {
    const t = mk()
    await on(t)
    await t.run((ctx) => ctx.db.insert("otpSettings", { providers: ["infobip"], dailyCapPerCountry: 100, blockedCountries: ["SY"], updatedAt: Date.now() }))
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ ok: false, error: "COUNTRY_BLOCKED" })
    expect(sent).toHaveLength(0)
  })

  it("a suspended or deleted account cannot request codes", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    await t.run((ctx) => ctx.db.patch(u.id, { accountStatus: "banned" }))
    expect((await A(u.client, api.otp.requestCode)).ok).toBe(false)
    expect(sent).toHaveLength(0)
  })

  it("it never reveals whether OTHER numbers are registered (it only accepts the caller's own)", async () => {
    const t = mk()
    await on(t)
    const u = await regular(t)
    // the API has no phone argument at all
    const fn: any = (await import("../../convex/otp.ts?raw")).default
    expect(fn).toMatch(/export const requestCode = action\(\{\s*args: \{\}/)
    void u
  })
})

describe("optional enforcement: require_phone_verification", () => {
  it("off: unverified users chat normally", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const phone = (await user(t, b.id))!.phone!
    const d = await M(a.client, api.conversations.startDirect, { phone })
    expect((await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "hi" })).ok).toBe(true)
  })

  it("on: unverified users cannot start chats, create groups or send; verified users can", async () => {
    const t = mk()
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const phoneB = (await user(t, b.id))!.phone!
    const d = await M(a.client, api.conversations.startDirect, { phone: phoneB })
    await on(t, "require_phone_verification")
    expect(await M(a.client, api.conversations.startDirect, { phone: phoneB })).toMatchObject({ status: "unverified" })
    expect(await M(a.client, api.conversations.createGroup, { title: "G", phones: [phoneB] })).toMatchObject({ status: "unverified" })
    expect(await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "hi" })).toMatchObject({ ok: false, reason: "unverified" })
    await A(a.client, api.otp.requestCode)
    await M(a.client, api.otp.verifyCode, { code: lastCode() })
    expect((await M(a.client, api.messages.send, { conversationId: d.conversationId, text: "hi" })).ok).toBe(true)
  })
})

describe("admin", () => {
  async function setup() {
    const t = mk()
    for (const f of ["admin_rbac", "phone_verification"]) await flagOn(t, f)
    const owner = await staffActor(t, "super_admin", "primary")
    const admin = await staffActor(t, "admin")
    return { t, owner, admin }
  }

  it("shows configured yes/no only, with per-country health; only the owner role may see it", async () => {
    const { t, owner, admin } = await setup()
    const u = await regular(t)
    await A(u.client, api.otp.requestCode)
    const s = await Q(owner.client, api.otpAdmin.status, { adminToken: owner.token })
    expect(s.providers.find((p: any) => p.name === "infobip")).toEqual({ name: "infobip", configured: true })
    expect(s.providers.find((p: any) => p.name === "vonage")).toEqual({ name: "vonage", configured: false })
    expect(s.last24h[0]).toMatchObject({ country: "SY", requested: 1, sent: 1 })
    expect(JSON.stringify(s)).not.toContain(SECRET)
    expect(await Q(admin.client, api.otpAdmin.status, { adminToken: admin.token })).toBeNull()
  })

  it("settings need a reason and valid values, are audited, and really change routing", async () => {
    const { t, owner } = await setup()
    const set = (over: any = {}) =>
      M(owner.client, api.otpAdmin.setSettings, {
        adminToken: owner.token, providers: ["infobip"], dailyCapPerCountry: 50, blockedCountries: ["sy"], reason: REASON, ...over,
      })
    expect(await set({ reason: "short" })).toMatchObject({ error: "REASON_REQUIRED" })
    expect(await set({ providers: ["nope"] })).toMatchObject({ error: "UNKNOWN_PROVIDER" })
    expect(await set({ dailyCapPerCountry: 0 })).toMatchObject({ error: "BAD_CAP" })
    expect(await set({ blockedCountries: ["Syria"] })).toMatchObject({ error: "BAD_COUNTRY" })
    expect((await set()).ok).toBe(true)
    const u = await regular(t)
    expect(await A(u.client, api.otp.requestCode)).toMatchObject({ error: "COUNTRY_BLOCKED" }) // "sy" was normalised to SY
    expect((await t.run((ctx) => ctx.db.query("auditLog").collect())).some((l) => l.action === "sms.set_settings" && l.result === "success")).toBe(true)
  })
})
