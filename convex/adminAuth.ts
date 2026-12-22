// Admin authentication: account-bound admin sessions, RBAC, audit logging,
// and legacy TOTP recovery endpoints retained for compatibility.
//
// LOCKOUT POLICY: 5 consecutive wrong codes lock admin sign-in for the account.
// First lock 15 min, then doubling (30 min, 1 h, ...) up to 24 h; the counters
// reset on a successful verification. Every failure and every lock is audited.
import { getAuthSessionId, getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { mutation, query } from "./_generated/server"
import type { MutationCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { ABSOLUTE_MS, revokeAllSessions, verifyAdminSession } from "./adminSession"
import { writeAudit } from "./audit"
import { safeEqual } from "./cryptoUtil"
import { guard, queryGuard } from "./guard"
import { ownerTierForPhone } from "./owners"
import { getStaff, isFlagOn, permissionsOf, staffRank, validReason } from "./rbac"
import {
  base32Encode,
  decryptSecret,
  encryptSecret,
  encryptionConfigured,
  hashRecoveryCode,
  hashSessionToken,
  newRecoveryCode,
  randomBytes,
  randomHex,
  verifyTotp,
} from "./totp"

const MAX_FAILS = 5
const BASE_LOCK_MS = 15 * 60 * 1000
const MAX_LOCK_MS = 24 * 60 * 60 * 1000
const OWNER_RESET_DELAY_MS = 24 * 60 * 60 * 1000
const RECOVERY_CODE_COUNT = 10

type Cred = Doc<"adminCredentials">

async function credFor(ctx: MutationCtx, userId: Id<"users">): Promise<Cred | null> {
  return ctx.db.query("adminCredentials").withIndex("by_user", (q) => q.eq("userId", userId)).unique()
}

async function registerFailure(ctx: MutationCtx, userId: Id<"users">, cred: Cred, action: string) {
  const now = Date.now()
  const attempts = cred.failedAttempts + 1
  if (attempts >= MAX_FAILS) {
    const lockCount = cred.lockCount + 1
    const ms = Math.min(BASE_LOCK_MS * 2 ** (lockCount - 1), MAX_LOCK_MS)
    await ctx.db.patch(cred._id, { failedAttempts: 0, lockCount, lockedUntil: now + ms, updatedAt: now })
    await writeAudit(ctx, {
      actorId: userId, action: "admin.lockout", result: "denied",
      metadata: { trigger: action, minutes: Math.round(ms / 60000), lockCount },
    })
    return { ok: false as const, error: "LOCKED" as const, until: now + ms }
  }
  await ctx.db.patch(cred._id, { failedAttempts: attempts, updatedAt: now })
  await writeAudit(ctx, {
    actorId: userId, action, result: "denied", metadata: { why: "wrong_code", failed: attempts },
  })
  return { ok: false as const, error: "INVALID_CODE" as const, remaining: MAX_FAILS - attempts }
}

/** Verifies a TOTP code with lockout + replay protection. */
async function checkTotp(ctx: MutationCtx, userId: Id<"users">, cred: Cred, code: string, action: string) {
  const now = Date.now()
  if (cred.lockedUntil !== undefined && cred.lockedUntil > now) {
    await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "locked" } })
    return { ok: false as const, error: "LOCKED" as const, until: cred.lockedUntil }
  }
  let step: number | null
  try {
    const secret = await decryptSecret(cred.secretEnc, cred.iv)
    step = await verifyTotp(secret, code, now, cred.lastUsedStep)
  } catch {
    return { ok: false as const, error: "SERVER_NOT_CONFIGURED" as const }
  }
  if (step === null) return registerFailure(ctx, userId, cred, action)
  await ctx.db.patch(cred._id, {
    lastUsedStep: step, failedAttempts: 0, lockCount: 0, lockedUntil: undefined, updatedAt: now,
  })
  return { ok: true as const }
}

async function createSession(ctx: MutationCtx, userId: Id<"users">) {
  const authSessionId = await getAuthSessionId(ctx)
  if (!authSessionId) return null
  const now = Date.now()
  // one admin session per login session
  const old = await ctx.db.query("adminSessions").withIndex("by_user", (q) => q.eq("userId", userId)).collect()
  for (const s of old) {
    if (s.authSessionId === String(authSessionId) && s.revokedAt === undefined) {
      await ctx.db.patch(s._id, { revokedAt: now })
    }
  }
  const token = randomHex(32)
  await ctx.db.insert("adminSessions", {
    userId, authSessionId: String(authSessionId), tokenHash: await hashSessionToken(token),
    createdAt: now, lastActivityAt: now, reauthAt: now, expiresAt: now + ABSOLUTE_MS,
  })
  return { token, expiresAt: now + ABSOLUTE_MS }
}

async function freshRecoveryCodes(userId: Id<"users">) {
  const codes: string[] = []
  const stored: { hash: string }[] = []
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    const c = newRecoveryCode()
    codes.push(c)
    stored.push({ hash: await hashRecoveryCode(userId, c) })
  }
  return { codes, stored }
}

/** What the login screen needs. Reveals nothing to non-staff. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return null
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { available: false as const }
    const staff = await getStaff(ctx)
    if (!staff) return { available: false as const }
    const cred = await ctx.db.query("adminCredentials").withIndex("by_user", (q) => q.eq("userId", userId)).unique()
    return {
      available: true as const,
      enrolled: !!cred && cred.enabledAt !== undefined,
      lockedUntil: cred?.lockedUntil && cred.lockedUntil > Date.now() ? cred.lockedUntil : null,
      encryptionReady: encryptionConfigured(),
      totpRequired: false,
      ownerTier: staff.ownerTier ?? null,
    }
  },
})

/** Current admin session (for the UI). */
export const session = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    if (!(await isFlagOn(ctx, "admin_rbac"))) return null
    const s = await verifyAdminSession(ctx, args.adminToken)
    if (!s.ok) return null
    return {
      userId: s.staff.userId,
      role: s.staff.role,
      ownerTier: s.staff.ownerTier ?? null,
      permissions: permissionsOf(s.staff.role),
      expiresAt: s.session.expiresAt,
      reauthUntil: s.session.reauthAt + 5 * 60 * 1000,
    }
  },
})

export const beginEnrollment = mutation({
  args: {},
  handler: async (ctx) => {
    const action = "admin.totp_enroll_begin"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    if (!staff) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "not_staff" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    if (!encryptionConfigured()) return { ok: false as const, error: "SERVER_NOT_CONFIGURED" as const }
    const existing = await credFor(ctx, userId)
    if (existing?.enabledAt !== undefined) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "already_enrolled" } })
      return { ok: false as const, error: "ALREADY_ENROLLED" as const }
    }
    const secret = randomBytes(20)
    const { ct, iv } = await encryptSecret(secret)
    const now = Date.now()
    if (existing) {
      await ctx.db.patch(existing._id, {
        secretEnc: ct, iv, lastUsedStep: 0, failedAttempts: 0, recovery: [], updatedAt: now,
      })
    } else {
      await ctx.db.insert("adminCredentials", {
        userId, secretEnc: ct, iv, lastUsedStep: 0, failedAttempts: 0, lockCount: 0,
        recovery: [], updatedAt: now,
      })
    }
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    const b32 = base32Encode(secret)
    return {
      ok: true as const,
      secret: b32,
      otpauthUri: `otpauth://totp/WAYTELGRM%20Admin:${String(userId).slice(-8)}?secret=${b32}&issuer=WAYTELGRM%20Admin&algorithm=SHA1&digits=6&period=30`,
    }
  },
})

export const confirmEnrollment = mutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.totp_enroll_confirm"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    const cred = await credFor(ctx, userId)
    if (!staff || !cred || cred.enabledAt !== undefined) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "no_pending_enrollment" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    const r = await checkTotp(ctx, userId, cred, args.code, action)
    if (!r.ok) return r
    const { codes, stored } = await freshRecoveryCodes(userId)
    await ctx.db.patch(cred._id, { enabledAt: Date.now(), recovery: stored })
    const s = await createSession(ctx, userId)
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    return { ok: true as const, recoveryCodes: codes, token: s?.token ?? null, expiresAt: s?.expiresAt ?? null }
  },
})

/** Admin login without TOTP: still requires the authenticated account and an active staff role. */
export const loginAdminSession = mutation({
  args: {},
  handler: async (ctx) => {
    const action = "admin.login_without_2fa"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    if (!staff) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "not_staff" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    const s = await createSession(ctx, userId)
    if (!s) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    await writeAudit(ctx, { actorId: userId, action, result: "success", metadata: { method: "account_session" } })
    return { ok: true as const, token: s.token, expiresAt: s.expiresAt }
  },
})

/** Legacy pre-launch login retained for deployed clients. */
export const loginPrelaunchOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const action = "admin.login_prelaunch_owner"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (process.env.ADMIN_2FA_OPTIONAL !== "true") return { ok: false as const, error: "FEATURE_DISABLED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    if (!staff || staff.ownerTier !== "primary") {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "primary_owner_only" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    const s = await createSession(ctx, userId)
    if (!s) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    await writeAudit(ctx, { actorId: userId, action, result: "success", metadata: { method: "prelaunch_owner_session" } })
    return { ok: true as const, token: s.token, expiresAt: s.expiresAt }
  },
})

export const login = mutation({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.login"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    if (!staff) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "not_staff" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    const cred = await credFor(ctx, userId)
    if (!cred || cred.enabledAt === undefined) return { ok: false as const, error: "ENROLL_REQUIRED" as const }
    const r = await checkTotp(ctx, userId, cred, args.code, action)
    if (!r.ok) return r
    const s = await createSession(ctx, userId)
    if (!s) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    await writeAudit(ctx, { actorId: userId, action, result: "success", metadata: { method: "totp" } })
    return { ok: true as const, token: s.token, expiresAt: s.expiresAt }
  },
})

/** One-time recovery code instead of the authenticator app. */
export const loginWithRecovery = mutation({
  args: { recoveryCode: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.login_recovery"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    if (!staff) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "not_staff" } })
      return { ok: false as const, error: "FORBIDDEN" as const }
    }
    const cred = await credFor(ctx, userId)
    if (!cred || cred.enabledAt === undefined) return { ok: false as const, error: "ENROLL_REQUIRED" as const }
    const now = Date.now()
    if (cred.lockedUntil !== undefined && cred.lockedUntil > now) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "locked" } })
      return { ok: false as const, error: "LOCKED" as const, until: cred.lockedUntil }
    }
    const h = await hashRecoveryCode(userId, args.recoveryCode)
    const idx = cred.recovery.findIndex((r) => r.usedAt === undefined && safeEqual(r.hash, h))
    if (idx < 0) return registerFailure(ctx, userId, cred, action)
    const recovery = cred.recovery.map((r, i) => (i === idx ? { ...r, usedAt: now } : r))
    await ctx.db.patch(cred._id, { recovery, failedAttempts: 0, lockCount: 0, lockedUntil: undefined, updatedAt: now })
    const s = await createSession(ctx, userId)
    if (!s) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    await writeAudit(ctx, {
      actorId: userId, action, result: "success",
      metadata: { remaining: recovery.filter((r) => r.usedAt === undefined).length },
    })
    return { ok: true as const, token: s.token, expiresAt: s.expiresAt }
  },
})

/** Re-verify identity (fresh TOTP code) before sensitive operations. */
export const reauth = mutation({
  args: { adminToken: v.string(), code: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.reauth"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    const s = await verifyAdminSession(ctx, args.adminToken)
    if (!s.ok) return { ok: false as const, error: s.error }
    const cred = await credFor(ctx, userId)
    if (!cred) return { ok: false as const, error: "SESSION_REQUIRED" as const }
    const r = await checkTotp(ctx, userId, cred, args.code, action)
    if (!r.ok) return r
    const now = Date.now()
    await ctx.db.patch(s.session._id, { reauthAt: now, lastActivityAt: now })
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    return { ok: true as const, reauthUntil: now + 5 * 60 * 1000 }
  },
})

export const logout = mutation({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const s = await verifyAdminSession(ctx, args.adminToken)
    if (s.ok) {
      await ctx.db.patch(s.session._id, { revokedAt: Date.now() })
      await writeAudit(ctx, { actorId: s.staff.userId, action: "admin.logout", result: "success" })
    }
    return { ok: true as const }
  },
})

/** Invalidates every admin session of the caller (e.g. suspected theft). */
export const logoutEverywhere = mutation({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const s = await verifyAdminSession(ctx, args.adminToken)
    if (!s.ok) return { ok: false as const, error: s.error }
    const n = await revokeAllSessions(ctx, s.staff.userId)
    await writeAudit(ctx, {
      actorId: s.staff.userId, action: "admin.logout_everywhere", result: "success", metadata: { revoked: n },
    })
    return { ok: true as const }
  },
})

export const regenerateRecoveryCodes = mutation({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.recovery_codes_regenerate"
    const g = await guard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "self.security", action, sensitive: true })
    if (!g.ok) return g
    const cred = await credFor(ctx, g.staff.userId)
    if (!cred) return { ok: false as const, error: "FORBIDDEN" as const }
    const { codes, stored } = await freshRecoveryCodes(g.staff.userId)
    await ctx.db.patch(cred._id, { recovery: stored, updatedAt: Date.now() })
    await writeAudit(ctx, { actorId: g.staff.userId, action, result: "success" })
    return { ok: true as const, recoveryCodes: codes }
  },
})

/** A superior resets a lower-ranked staff member's 2FA (they must re-enroll). */
export const resetStaffTotp = mutation({
  args: { adminToken: v.string(), targetUserId: v.id("users"), reason: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.totp_reset_staff"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.manage", action,
      targetType: "user", targetId: args.targetUserId, sensitive: true,
    })
    if (!g.ok) return g
    const actor = g.staff
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
        reason: args.reason, result: "denied", metadata: { error },
      })
      return { ok: false as const, error }
    }
    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    if (args.targetUserId === actor.userId) return deny("SELF_CHANGE")
    const rec = await ctx.db.query("staffRoles").withIndex("by_user", (q) => q.eq("userId", args.targetUserId)).unique()
    if (!rec || !rec.active) return deny("NOT_STAFF")
    if (rec.ownerTier === "primary") return deny("OWNER_PROTECTED")
    if (rec.ownerTier === "backup" && actor.ownerTier !== "primary") return deny("OWNER_PROTECTED")
    if (staffRank(rec) >= actor.rank) return deny("RANK_TOO_LOW")
    const cred = await credFor(ctx, args.targetUserId)
    if (cred) await ctx.db.delete(cred._id)
    const revoked = await revokeAllSessions(ctx, args.targetUserId)
    await writeAudit(ctx, {
      actorId: actor.userId, action, targetType: "user", targetId: args.targetUserId,
      reason: args.reason.trim(), result: "success", metadata: { revokedSessions: revoked },
    })
    return { ok: true as const }
  },
})

// ───────────── owner 2FA recovery (lost authenticator AND recovery codes) ─────────────



/** Owner recovery requires the authenticated account's SMS-verified allowlisted phone. */
export const startOwnerReset = mutation({
  // Keep the historical email/code arguments optional for deployed clients;
  // authorization is exclusively based on the authenticated SMS-verified phone.
  args: { email: v.optional(v.string()), code: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const action = "admin.owner_reset_start"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac")) || !(await isFlagOn(ctx, "owner_registration"))) {
      return { ok: false as const, error: "FEATURE_DISABLED" as const }
    }
    const deny = async (why: string) => {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why } })
      return { ok: false as const, error: "DENIED" as const }
    }
    const staff = await getStaff(ctx)
    const user = await ctx.db.get(userId)
    if (!staff?.ownerTier || !user?.phone || user.phoneVerificationTime === undefined ||
        ownerTierForPhone(user.phone) !== staff.ownerTier) return deny("verified_owner_phone_required")

    const pending = await ctx.db
      .query("totpResetRequests")
      .withIndex("by_user_and_status", (q) => q.eq("userId", userId).eq("status", "pending"))
      .first()
    if (pending) return { ok: true as const, notBefore: pending.notBefore }
    const now = Date.now()
    await ctx.db.insert("totpResetRequests", {
      userId, status: "pending", createdAt: now, notBefore: now + OWNER_RESET_DELAY_MS,
    })
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    return { ok: true as const, notBefore: now + OWNER_RESET_DELAY_MS }
  },
})

export const completeOwnerReset = mutation({
  args: {},
  handler: async (ctx) => {
    const action = "admin.owner_reset_complete"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    if (!(await isFlagOn(ctx, "admin_rbac"))) return { ok: false as const, error: "FEATURE_DISABLED" as const }
    const staff = await getStaff(ctx)
    const ownerUser = await ctx.db.get(userId)
    if (!staff?.ownerTier || !ownerUser?.phone || ownerUser.phoneVerificationTime === undefined ||
        ownerTierForPhone(ownerUser.phone) !== staff.ownerTier) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "owner_phone_no_longer_eligible" } })
      return { ok: false as const, error: "DENIED" as const }
    }
    const req = await ctx.db
      .query("totpResetRequests")
      .withIndex("by_user_and_status", (q) => q.eq("userId", userId).eq("status", "pending"))
      .first()
    if (!staff?.ownerTier || !req) {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why: "no_pending_request" } })
      return { ok: false as const, error: "DENIED" as const }
    }
    if (req.notBefore > Date.now()) return { ok: false as const, error: "TOO_EARLY" as const, notBefore: req.notBefore }
    const cred = await credFor(ctx, userId)
    if (cred) await ctx.db.delete(cred._id)
    await revokeAllSessions(ctx, userId)
    await ctx.db.patch(req._id, { status: "done", decidedAt: Date.now() })
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    return { ok: true as const }
  },
})

export const cancelOwnerReset = mutation({
  args: { adminToken: v.string(), requestId: v.id("totpResetRequests"), reason: v.string() },
  handler: async (ctx, args) => {
    const action = "admin.owner_reset_cancel"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.manage", action,
      targetType: "totpResetRequest", targetId: args.requestId, sensitive: true,
    })
    if (!g.ok) return g
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: g.staff.userId, action, targetType: "totpResetRequest", targetId: args.requestId,
        reason: args.reason, result: "denied", metadata: { error },
      })
      return { ok: false as const, error }
    }
    if (!g.staff.ownerTier) return deny("OWNER_ONLY")
    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    const req = await ctx.db.get(args.requestId)
    if (!req || req.status !== "pending") return deny("NOT_PENDING")
    if (req.userId === g.staff.userId) return deny("SELF_CHANGE")
    await ctx.db.patch(req._id, { status: "cancelled", decidedBy: g.staff.userId, decidedAt: Date.now() })
    await writeAudit(ctx, {
      actorId: g.staff.userId, action, targetType: "totpResetRequest", targetId: req._id,
      reason: args.reason.trim(), result: "success",
    })
    return { ok: true as const }
  },
})

export const pendingOwnerResets = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "admin_rbac", perm: "staff.manage" })
    if (!staff?.ownerTier) return null
    const rows = await ctx.db.query("totpResetRequests").withIndex("by_status", (q) => q.eq("status", "pending")).collect()
    return rows.map((r) => ({ id: r._id, userId: r.userId, createdAt: r.createdAt, notBefore: r.notBefore }))
  },
})

