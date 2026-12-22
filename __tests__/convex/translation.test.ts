// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Translation: the whole path (send → schedule → provider → stored → shown to
// the reader), with a FAKE provider. No real network call is ever made.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  M, Q, REASON, allFlags, api, mk, regular, setupEnv, staffActor, teardownEnv, type T,
} from "./helpers"

const SECRETS = ["tok-secret-123", "wk-secret-456"]
let calls: { url: string; headers: Record<string, string>; body: any }[] = []
let llm: (n: number) => Response
let wateel: (n: number) => Response
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } })
const llmOk = (ar = "مرحباً، كيف حالك؟") =>
  json({ text: JSON.stringify({ sourceLang: "en", translations: { ar } }) })

beforeEach(() => {
  setupEnv()
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-12-06T10:00:00Z"))
  process.env.MACALY_BASE_URL = "https://macaly.test"
  process.env.MACALY_CHAT_ID = "chat-1"
  process.env.MACALY_API_TOKEN = SECRETS[0]
  delete process.env.WATEEL_TRANSLATE_ENABLED
  delete process.env.WATEEL_TRANSLATE_API_URL
  delete process.env.WATEEL_TRANSLATE_API_KEY
  calls = []
  llm = () => llmOk()
  wateel = () =>
    json({ status: "completed", translatedText: "مرحباً من واتيل", detectedSourceLanguage: "en", provider: "wateel-test" })
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    const headers = Object.fromEntries(Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]))
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ url: String(url), headers, body })
    const isLlm = String(url).includes("/api/client-app/llm-usage")
    const n = calls.filter((c) => c.url.includes(isLlm ? "llm-usage" : "wateel.test")).length
    return isLlm ? llm(n) : wateel(n)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  teardownEnv()
})

function enableWateel() {
  process.env.WATEEL_TRANSLATE_ENABLED = "true"
  process.env.WATEEL_TRANSLATE_API_URL = "https://wateel.test"
  process.env.WATEEL_TRANSLATE_API_KEY = SECRETS[1]
}

async function chatPair(t: T, senderLang?: string, readerLang = "ar") {
  const sender = await regular(t, "sender")
  const reader = await regular(t, "reader")
  await t.run(async (ctx) => {
    if (senderLang) await ctx.db.patch(sender.id, { language: senderLang })
    await ctx.db.patch(reader.id, { language: readerLang })
  })
  const phone = await t.run(async (ctx) => (await ctx.db.get(reader.id))!.phone as string)
  const d = await M(sender.client, api.conversations.startDirect, { phone })
  return { sender, reader, convId: d.conversationId }
}
const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers)
const readerView = async (reader: any, convId: any) =>
  (await Q(reader.client, api.messages.list, { conversationId: convId, limit: 20 })).messages
const rows = (t: T) => t.run((ctx) => ctx.db.query("translations").collect())

describe("end to end: English writer → Arabic reader", () => {
  it("the reader receives the message translated into THEIR language; the writer keeps the original", async () => {
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello, how are you today?" })
    await settle(t)
    const [m] = await readerView(reader, convId)
    expect(m.text).toBe("Hello, how are you today?") // original is never overwritten
    expect(m.translation).toMatchObject({ status: "done", text: "مرحباً، كيف حالك؟" })
    expect(m.sourceLang).toBe("en")
    const [mine] = await readerView(sender, convId)
    expect(mine.translation).toBeNull() // writers never see a translation of their own text
    expect(calls).toHaveLength(1)
  })

  it("a writer WITHOUT a language setting is still translated for the reader", async () => {
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, undefined, "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Good evening" })
    await settle(t)
    expect((await readerView(reader, convId))[0].translation).toMatchObject({ status: "done" })
  })

  it("same language on both sides: no provider call at all (cost saving)", async () => {
    const t = mk()
    const { sender, convId } = await chatPair(t, "ar", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "مرحبا" })
    await settle(t)
    expect(calls).toHaveLength(0)
    expect(await rows(t)).toHaveLength(0)
  })

  it("a message is translated at most once per language (cached)", async () => {
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "One" })
    await settle(t)
    const ids = (await readerView(reader, convId)).map((m: any) => m._id)
    await M(reader.client, api.translation.ensureForViewer, { conversationId: convId, messageIds: ids })
    await settle(t)
    expect(calls).toHaveLength(1)
  })
})

describe("WATEEL TRANSLATE integration (independent API)", () => {
  it("uses the Wateel API with a bearer key and idempotency key, never the LLM", async () => {
    enableWateel()
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe("https://wateel.test/v1/translations/text")
    expect(calls[0].headers.authorization).toBe(`Bearer ${SECRETS[1]}`)
    expect(calls[0].headers["idempotency-key"]).toMatch(/:ar$/)
    expect(calls[0].body).toMatchObject({ text: "Hello", targetLanguage: "ar" })
    const [m] = await readerView(reader, convId)
    expect(m.translation).toMatchObject({ status: "done", text: "مرحباً من واتيل" })
    expect(m.sourceLang).toBe("en")
  })

  it("an HTTP failure from Wateel is reported with its real code (not a generic error)", async () => {
    enableWateel()
    wateel = () => json({ error: "nope" }, 401)
    const t = mk()
    const { sender, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    expect((await rows(t))[0]).toMatchObject({ status: "failed", errorCode: "WATEEL_TRANSLATE_HTTP_401" })
  })

  it("an incomplete Wateel answer is a failure, never shown as a translation", async () => {
    enableWateel()
    wateel = () => json({ status: "queued" })
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    expect((await rows(t))[0]).toMatchObject({ status: "failed", errorCode: "WATEEL_TRANSLATE_INCOMPLETE_RESPONSE" })
    expect((await readerView(reader, convId))[0].translation).toMatchObject({ status: "failed" })
  })
})

describe("real failure reasons", () => {
  async function failWith(setup: () => void) {
    const t = mk()
    const { sender, convId } = await chatPair(t, "en", "ar")
    setup()
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    return { t, sender, convId, row: (await rows(t))[0] }
  }

  it("credits exhausted → CREDITS", async () => {
    const { row } = await failWith(() => { llm = () => json({}, 402) })
    expect(row).toMatchObject({ status: "failed", errorCode: "CREDITS" })
  })
  it("rejected key → HTTP_401", async () => {
    const { row } = await failWith(() => { llm = () => json({}, 401) })
    expect(row).toMatchObject({ status: "failed", errorCode: "HTTP_401" })
  })
  it("missing server setting → MISSING_ENV:<name>", async () => {
    const { row } = await failWith(() => { delete process.env.MACALY_BASE_URL })
    expect(row).toMatchObject({ status: "failed", errorCode: "MISSING_ENV:MACALY_BASE_URL" })
  })
  it("model returns garbage → BAD_RESPONSE", async () => {
    const { row } = await failWith(() => { llm = () => json({ text: "sorry, I cannot" }) })
    expect(row).toMatchObject({ status: "failed", errorCode: "BAD_RESPONSE" })
  })
  it("model omits the language → EMPTY_RESULT", async () => {
    const { row } = await failWith(() => { llm = () => json({ text: JSON.stringify({ translations: { fr: "x" } }) }) })
    expect(row).toMatchObject({ status: "failed", errorCode: "EMPTY_RESULT" })
  })

  it("temporary errors are retried automatically (3 tries) and then succeed", async () => {
    const { row } = await failWith(() => { llm = (n) => (n < 3 ? json({}, 503) : llmOk()) })
    expect(calls).toHaveLength(3)
    expect(row).toMatchObject({ status: "done" })
  })
  it("a permanent outage stops after 3 tries with the real code", async () => {
    const { row } = await failWith(() => { llm = () => json({}, 503) })
    expect(calls).toHaveLength(3)
    expect(row).toMatchObject({ status: "failed", errorCode: "HTTP_503" })
  })
  it("a non-temporary error is NOT retried", async () => {
    await failWith(() => { llm = () => json({}, 402) })
    expect(calls).toHaveLength(1)
  })

  it("the reader can retry a failed translation and it then succeeds", async () => {
    const t = mk()
    const { sender, reader, convId } = await chatPair(t, "en", "ar")
    llm = () => json({}, 402)
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    const [failed] = await readerView(reader, convId)
    expect(failed.translation).toMatchObject({ status: "failed" })
    llm = () => llmOk("أهلاً")
    await M(reader.client, api.translation.ensureForViewer, { conversationId: convId, messageIds: [failed._id], retry: true })
    await settle(t)
    const [ok] = await readerView(reader, convId)
    expect(ok.translation).toMatchObject({ status: "done", text: "أهلاً" })
    expect((await rows(t))[0].errorCode).toBeUndefined()
  })

  it("no key, token or message text ever reaches the database, audit log or logs", async () => {
    enableWateel()
    wateel = () => json({}, 500)
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const t = mk()
    const { sender, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "private words here" })
    await settle(t)
    const dump = JSON.stringify([await rows(t), await t.run((ctx) => ctx.db.query("auditLog").collect())])
    const logs = JSON.stringify(spy.mock.calls)
    for (const secret of SECRETS) {
      expect(dump).not.toContain(secret)
      expect(logs).not.toContain(secret)
    }
    expect(logs).not.toContain("private words here")
    expect(logs).toContain("translation failed")
    spy.mockRestore()
  })
})

describe("admin: settings, health and self-test", () => {
  async function adminSetup() {
    const t = mk()
    await allFlags(t)
    const admin = await staffActor(t, "admin")
    return { t, admin }
  }

  it("shows configuration as yes/no only — secrets never leave the server", async () => {
    enableWateel()
    const { admin } = await adminSetup()
    const s = await Q(admin.client, api.translationAdmin.status, { adminToken: admin.token })
    expect(s.config).toEqual({ llm: true, wateelEnabled: true, wateelConfigured: true })
    expect(s.activeProvider).toBe("wateel")
    const dump = JSON.stringify(s)
    for (const secret of SECRETS) expect(dump).not.toContain(secret)
  })

  it("only staff with the settings permission can see or change it", async () => {
    const { t, admin } = await adminSetup()
    const support = await staffActor(t, "support")
    const reg = await regular(t)
    expect(await Q(support.client, api.translationAdmin.status, { adminToken: support.token })).toBeNull()
    expect(await Q(reg.client, api.translationAdmin.status, { adminToken: admin.token })).toBeNull()
    expect(await M(support.client, api.translationAdmin.setProvider, { adminToken: support.token, provider: "llm", reason: REASON }))
      .toMatchObject({ ok: false, error: "FORBIDDEN" })
    expect(await M(reg.client, api.translationAdmin.requestTest, { adminToken: "x".repeat(64) }))
      .toMatchObject({ ok: false })
  })

  it("changing the provider needs a reason, is audited, and really changes the engine used", async () => {
    enableWateel()
    const { t, admin } = await adminSetup()
    expect(await M(admin.client, api.translationAdmin.setProvider, { adminToken: admin.token, provider: "llm", reason: "short" }))
      .toMatchObject({ ok: false, error: "REASON_REQUIRED" })
    expect((await M(admin.client, api.translationAdmin.setProvider, { adminToken: admin.token, provider: "llm", reason: REASON })).ok).toBe(true)
    expect((await t.run((ctx) => ctx.db.query("auditLog").collect())).some((l) => l.action === "translation.set_provider" && l.result === "success")).toBe(true)

    const { sender, convId } = await chatPair(t, "en", "ar")
    await M(sender.client, api.messages.send, { conversationId: convId, text: "Hello" })
    await settle(t)
    expect(calls.every((c) => c.url.includes("llm-usage"))).toBe(true) // forced to the fallback although Wateel is enabled
  })

  it("the self-test uses the real engine, records a safe summary, and is rate-limited", async () => {
    const { t, admin } = await adminSetup()
    expect((await M(admin.client, api.translationAdmin.requestTest, { adminToken: admin.token })).ok).toBe(true)
    await settle(t)
    const s = await Q(admin.client, api.translationAdmin.status, { adminToken: admin.token })
    expect(s.lastTest).toMatchObject({ ok: true, provider: "llm" })
    expect(await M(admin.client, api.translationAdmin.requestTest, { adminToken: admin.token })).toMatchObject({ ok: false, error: "TOO_SOON" })
  })

  it("a failing self-test reports WHY (e.g. credits) in the panel data", async () => {
    llm = () => json({}, 402)
    const { t, admin } = await adminSetup()
    await M(admin.client, api.translationAdmin.requestTest, { adminToken: admin.token })
    await settle(t)
    const s = await Q(admin.client, api.translationAdmin.status, { adminToken: admin.token })
    expect(s.lastTest).toMatchObject({ ok: false, errorCode: "CREDITS" })
  })

  it("health lists the most common failure reasons", async () => {
    llm = () => json({}, 402)
    const { t, admin } = await adminSetup()
    const { sender, convId } = await chatPair(t, "en", "ar")
    for (const text of ["a", "b", "c"]) await M(sender.client, api.messages.send, { conversationId: convId, text })
    await settle(t)
    const s = await Q(admin.client, api.translationAdmin.status, { adminToken: admin.token })
    expect(s.failed).toBe(3)
    expect(s.topErrors[0]).toEqual({ code: "CREDITS", count: 3 })
  })
})
