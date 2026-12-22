// Phone verification by SMS (feature-flagged: `phone_verification`).
//
// It verifies that the signed-in person controls the number on THEIR OWN
// account. It never checks whether some other number is registered, so it
// cannot be used to probe who uses the app, and it does not change how people
// sign in. Enforcement ("verified accounts only") is a separate flag.
//
// Abuse / cost controls (SMS pumping): 60 s cooldown, 3 codes per number per
// hour and 5 per day, 5 per account per hour, a daily cap per country, a
// country block-list, codes hashed + 10 min expiry + 5 attempts, and every
// refusal is audited.
import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import { action, internalMutation, mutation, query } from "./_generated/server"
import { writeAudit } from "./audit"
import { hashCode, randomCode, safeEqual } from "./cryptoUtil"
import { getActiveUserId } from "./enforce"
import { isAccountActive, isFlagOn } from "./rbac"
import { KNOWN_PROVIDERS, countryOf, providerConfigured, sendSms } from "./smsProviders"
import { ownerTierForPhone } from "./owners"

const COOLDOWN_MS = 60_000
const CODE_TTL_MS = 10 * 60_000
const MAX_ATTEMPTS = 5
const HOUR = 3_600_000
const DAY = 24 * HOUR
export const DEFAULT_DAILY_CAP = 300

export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return null
    const user = await ctx.db.get(userId)
    const enabled = (await isFlagOn(ctx, "phone_verification")) || (!!user?.phone && ownerTierForPhone(user.phone) !== null)
    const last = await ctx.db.query("otpRequests").withIndex("by_user_and_createdAt", (q) => q.eq("userId", userId)).order("desc").first()
    return {
      enabled,
      required: await isFlagOn(ctx, "require_phone_verification"),
      verified: user?.phoneVerificationTime !== undefined,
      retryAt: last ? last.createdAt + COOLDOWN_MS : null,
    }
  },
})

export const prepare = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const deny = async (error: string, audit = true) => {
      if (audit) await writeAudit(ctx, { actorId: args.userId, action: "otp.request", result: "denied", metadata: { error } })
      return { ok: false as const, error }
    }
    const user = await ctx.db.get(args.userId)
    if (!user || !isAccountActive(user) || !user.phone) return { ok: false as const, error: "UNAVAILABLE" }
    if (!(await isFlagOn(ctx, "phone_verification")) && ownerTierForPhone(user.phone) === null) return { ok: false as const, error: "FEATURE_DISABLED" }
    if (user.phoneVerificationTime !== undefined) return { ok: false as const, error: "ALREADY_VERIFIED" }

    const settings = await ctx.db.query("otpSettings").first()
    const country = countryOf(user.phone)
    if (settings?.blockedCountries.includes(country)) return deny("COUNTRY_BLOCKED")
    const providers = (settings?.providers ?? ["infobip", "vonage", "http"]).filter(providerConfigured)
    if (providers.length === 0) return deny("NO_PROVIDER")

    const now = Date.now()
    const mine = await ctx.db.query("otpRequests").withIndex("by_user_and_createdAt", (q) => q.eq("userId", args.userId).gt("createdAt", now - HOUR)).collect()
    if (mine.some((r) => now - r.createdAt < COOLDOWN_MS)) return deny("TOO_SOON", false)
    if (mine.length >= 5) return deny("USER_LIMIT")
    const byPhone = await ctx.db.query("otpRequests").withIndex("by_phone_and_createdAt", (q) => q.eq("phone", user.phone!).gt("createdAt", now - DAY)).collect()
    if (byPhone.filter((r) => now - r.createdAt < HOUR).length >= 3 || byPhone.length >= 5) return deny("PHONE_LIMIT")
    const cap = settings?.dailyCapPerCountry ?? DEFAULT_DAILY_CAP
    const today = await ctx.db.query("otpRequests").withIndex("by_country_and_createdAt", (q) => q.eq("country", country).gt("createdAt", now - DAY)).take(cap + 1)
    if (today.length >= cap) return deny("COUNTRY_CAP")

    const requestId = await ctx.db.insert("otpRequests", {
      userId: args.userId, phone: user.phone, country, status: "queued", attempts: 0,
      expiresAt: now + CODE_TTL_MS, createdAt: now,
    })
    return { ok: true as const, requestId, phone: user.phone, providers }
  },
})

export const storeHash = internalMutation({
  args: { requestId: v.id("otpRequests"), codeHash: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.requestId, { codeHash: args.codeHash })
  },
})

export const markResult = internalMutation({
  args: { requestId: v.id("otpRequests"), ok: v.boolean(), provider: v.optional(v.string()), errorCode: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.requestId)
    if (!row) return
    await ctx.db.patch(args.requestId, {
      status: args.ok ? "sent" : "failed", provider: args.provider, errorCode: args.errorCode,
      ...(args.ok ? {} : { codeHash: undefined }),
    })
    await writeAudit(ctx, {
      actorId: row.userId, action: "otp.send", result: args.ok ? "success" : "error",
      metadata: { provider: args.provider ?? null, country: row.country, errorCode: args.errorCode ?? null },
    })
  },
})

/** Sends a code to the signed-in person's own number. */
export const requestCode = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" }
    const prep = await ctx.runMutation(internal.otp.prepare, { userId })
    if (!prep.ok) return { ok: false as const, error: prep.error }

    // Test mode (SMS_TEST_MODE=true, "test" routed first): no SMS is sent, so the
    // code is a fixed, known value the tester can type. Never active in production
    // unless the owner switches SMS_TEST_MODE on.
    const testCode = (process.env.SMS_TEST_CODE ?? "").trim()
    const code = prep.providers[0] === "test" ? (/^\d{6}$/.test(testCode) ? testCode : "123456") : randomCode(6)
    await ctx.runMutation(internal.otp.storeHash, { requestId: prep.requestId, codeHash: await hashCode(userId, prep.phone, code) })
    const text = `WAYTELGRM: ${code} — رمز التحقق / verification code. Do not share it.`

    let last: { ok: boolean; errorCode?: string } = { ok: false, errorCode: "NO_PROVIDER" }
    let used: string | undefined
    for (const provider of prep.providers) {
      last = await sendSms(provider, prep.phone, text)
      used = provider
      if (last.ok) break
    }
    await ctx.runMutation(internal.otp.markResult, { requestId: prep.requestId, ok: last.ok, provider: used, errorCode: last.errorCode })
    return last.ok ? { ok: true as const, retryAfterSec: COOLDOWN_MS / 1000 } : { ok: false as const, error: "SEND_FAILED" }
  },
})

export const verifyCode = mutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const userId = await getActiveUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" }
    const user = await ctx.db.get(userId)
    if (!user?.phone) return { ok: false as const, error: "UNAVAILABLE" }
    if (!(await isFlagOn(ctx, "phone_verification")) && ownerTierForPhone(user.phone) === null) return { ok: false as const, error: "FEATURE_DISABLED" }
    const recent = await ctx.db.query("otpRequests").withIndex("by_user_and_createdAt", (q) => q.eq("userId", userId)).order("desc").take(3)
    const row = recent.find((r) => r.status === "sent" && r.phone === user.phone)
    const deny = async (error: string) => {
      await writeAudit(ctx, { actorId: userId, action: "otp.verify", result: "denied", metadata: { error } })
      return { ok: false as const, error }
    }
    if (!row || !row.codeHash) return deny("NO_CODE")
    if (row.expiresAt < Date.now()) return deny("EXPIRED")
    if (row.attempts >= MAX_ATTEMPTS) return deny("TOO_MANY_ATTEMPTS")
    const given = await hashCode(userId, user.phone, String(args.code).trim())
    if (!safeEqual(given, row.codeHash)) {
      await ctx.db.patch(row._id, { attempts: row.attempts + 1 })
      await writeAudit(ctx, { actorId: userId, action: "otp.verify", result: "denied", metadata: { error: "WRONG_CODE", remaining: MAX_ATTEMPTS - row.attempts - 1 } })
      return { ok: false as const, error: "WRONG_CODE", remaining: MAX_ATTEMPTS - row.attempts - 1 }
    }
    await ctx.db.patch(row._id, { status: "verified", codeHash: undefined })
    await ctx.db.patch(userId, { phoneVerificationTime: Date.now() })
    await writeAudit(ctx, { actorId: userId, action: "otp.verify", result: "success" })
    return { ok: true as const }
  },
})

export { KNOWN_PROVIDERS }
