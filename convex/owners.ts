// Owner registry. The ONLY file that can create or change `ownerTier`.
//
// Owner phone allowlist comes from server environment variables (never client input):
// OWNER_PRIMARY_PHONE = E.164 primary; OWNER_BACKUP_PHONES = comma-separated E.164 backups.
// Primary bootstrap uses a server-only one-time code (SMS is not required); backup owners still require SMS verification.
import { getAuthUserId } from "@convex-dev/auth/server"
import { v } from "convex/values"
import { action, internalMutation, mutation, query } from "./_generated/server"
import { internal } from "./_generated/api"
import { writeAudit } from "./audit"
import { hashCode, normalizeEmail, randomCode, safeEqual } from "./cryptoUtil"
import { guard, queryGuard } from "./guard"
import { getStaff, isFlagOn, validReason } from "./rbac"

const CODE_TTL_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 5
const MAX_REQUESTS_PER_HOUR = 5
const MAX_ACTIVE_BACKUPS = 2

function normalizeOwnerPhone(phone: string): string {
  const cleaned = phone.trim().replace(/[\s().-]/g, "")
  if (cleaned.startsWith("00")) return "+" + cleaned.slice(2)
  return cleaned && !cleaned.startsWith("+") ? "+" + cleaned : cleaned
}

export function ownerTierForPhone(phone: string): "primary" | "backup" | null {
  const normalized = normalizeOwnerPhone(phone)
  const primary = normalizeOwnerPhone(process.env.OWNER_PRIMARY_PHONE ?? "")
  if (primary && normalized === primary) return "primary"
  const backups = (process.env.OWNER_BACKUP_PHONES ?? "").split(",").map(normalizeOwnerPhone).filter(Boolean)
  return backups.includes(normalized) ? "backup" : null
}

// Deprecated compatibility shim: email identities can no longer qualify as owners.
export function ownerTierFor(_email: string): null { return null }

/** Step 1 — email a one-time code. Same answer whether or not the address is eligible. */
export const requestEmailVerification = action({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    const email = normalizeEmail(args.email)
    if (!email) return { ok: true as const }

    const code = randomCode(8)
    const codeHash = await hashCode(userId, email, code)
    const stored = await ctx.runMutation(internal.owners.storeCode, {
      userId,
      email,
      codeHash,
    })
    if (stored.send) {
      try {
        const res = await fetch(`${process.env.OTP_ENDPOINT}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            token: code,
            chatId: process.env.CHAT_ID,
            appName: process.env.APP_NAME || "WAYTELGRM",
            secretKey: process.env.SECRET_KEY,
          }),
        })
        if (!res.ok) console.error("owner email send failed", res.status)
      } catch {
        console.error("owner email send failed")
      }
    }
    return { ok: true as const }
  },
})

export const storeCode = internalMutation({
  args: { userId: v.id("users"), email: v.string(), codeHash: v.string() },
  handler: async (ctx, args) => {
    const action = "owner.email_code_request"
    if (!(await isFlagOn(ctx, "owner_registration"))) return { send: false }
    if (!ownerTierFor(args.email)) {
      await writeAudit(ctx, {
        actorId: args.userId, action, result: "denied", metadata: { why: "not_eligible" },
      })
      return { send: false }
    }
    const now = Date.now()
    const recent = await ctx.db
      .query("emailVerifications")
      .withIndex("by_user_and_createdAt", (q) =>
        q.eq("userId", args.userId).gt("createdAt", now - 60 * 60 * 1000),
      )
      .collect()
    if (recent.length >= MAX_REQUESTS_PER_HOUR) {
      await writeAudit(ctx, {
        actorId: args.userId, action, result: "denied", metadata: { why: "rate_limited" },
      })
      return { send: false }
    }
    await ctx.db.insert("emailVerifications", {
      userId: args.userId,
      email: args.email,
      codeHash: args.codeHash,
      expiresAt: now + CODE_TTL_MS,
      attempts: 0,
      createdAt: now,
    })
    await writeAudit(ctx, { actorId: args.userId, action, result: "success" })
    return { send: true }
  },
})

/** Step 2 — prove mailbox ownership with the code. */
export const verifyEmail = mutation({
  args: { email: v.string(), code: v.string() },
  handler: async (ctx, args) => {
    const action = "owner.email_verify"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const }
    if (!(await isFlagOn(ctx, "owner_registration"))) return { ok: false as const }
    const email = normalizeEmail(args.email)
    const deny = async (why: string) => {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { why } })
      return { ok: false as const }
    }
    if (!email) return deny("bad_email")

    const recent = await ctx.db
      .query("emailVerifications")
      .withIndex("by_user_and_createdAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(5)
    const row = recent.find((r) => r.email === email && r.usedAt === undefined)
    if (!row) return deny("no_pending_code")
    if (row.expiresAt < Date.now()) return deny("expired")
    if (row.attempts >= MAX_ATTEMPTS) return deny("too_many_attempts")

    const given = await hashCode(userId, email, String(args.code).trim())
    if (!safeEqual(given, row.codeHash)) {
      await ctx.db.patch(row._id, { attempts: row.attempts + 1 })
      return deny("wrong_code")
    }
    const taken = await ctx.db
      .query("verifiedEmails")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique()
    if (taken && taken.userId !== userId) return deny("email_bound_elsewhere")

    await ctx.db.patch(row._id, { usedAt: Date.now() })
    if (!taken) {
      await ctx.db.insert("verifiedEmails", { userId, email, verifiedAt: Date.now() })
    }
    await writeAudit(ctx, { actorId: userId, action, result: "success" })
    return { ok: true as const }
  },
})

/** Step 3 — register as owner. Primary: first verified primary mailbox. Backup: needs approval. */
export const claimOwnership = mutation({
  args: { bootstrapCode: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const action = "owner.claim"
    const userId = await getAuthUserId(ctx)
    if (!userId) return { ok: false as const, error: "UNAUTHENTICATED" as const }
    // Bootstrap is gated by the authenticated account's allowlisted phone plus a one-time server secret.
    const deny = async (error: string) => {
      await writeAudit(ctx, { actorId: userId, action, result: "denied", metadata: { error } })
      return { ok: false as const, error }
    }

    const user = await ctx.db.get(userId)
    // Use only the authenticated account's own phone, never a client-supplied identity.
    if (!user?.phone) return deny("PHONE_MISSING")
    const tier = ownerTierForPhone(user.phone)
    if (!tier) return deny("NOT_ELIGIBLE")

    const existing = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique()
    if (existing?.active && existing.ownerTier) {
      if (existing.ownerTier !== tier) return deny("OWNER_TIER_MISMATCH")
      if (existing.ownerTier === "primary" && tier === "primary") {
        for (const key of ["owner_registration", "admin_rbac"] as const) {
          const flag = await ctx.db.query("featureFlags").withIndex("by_key", (q) => q.eq("key", key)).unique()
          if (flag) await ctx.db.patch(flag._id, { enabled: true, updatedBy: userId, updatedAt: Date.now() })
          else await ctx.db.insert("featureFlags", { key, enabled: true, updatedBy: userId, updatedAt: Date.now() })
        }
      }
      return { ok: true as const, status: "already" as const }
    }
    const primary = (
      await ctx.db.query("staffRoles").withIndex("by_ownerTier", (q) => q.eq("ownerTier", "primary")).collect()
    ).find((r) => r.active)

    if (tier === "primary") {
      if (primary) return deny("PRIMARY_EXISTS")
      const bootstrapSecret = process.env.OWNER_BOOTSTRAP_CODE ?? ""
      if (!bootstrapSecret || !safeEqual(String(args.bootstrapCode ?? ""), bootstrapSecret)) {
        return deny(bootstrapSecret ? "INVALID_BOOTSTRAP_CODE" : "BOOTSTRAP_NOT_CONFIGURED")
      }
      if (existing) {
        await ctx.db.patch(existing._id, {
          role: "super_admin", ownerTier: "primary", active: true, grantedAt: Date.now(),
        })
      } else {
        await ctx.db.insert("staffRoles", {
          userId, role: "super_admin", ownerTier: "primary", active: true, grantedAt: Date.now(),
        })
      }
      // The first verified primary owner safely bootstraps the two owner/admin gates.
      for (const key of ["owner_registration", "admin_rbac"] as const) {
        const flag = await ctx.db.query("featureFlags").withIndex("by_key", (q) => q.eq("key", key)).unique()
        if (flag) await ctx.db.patch(flag._id, { enabled: true, updatedBy: userId, updatedAt: Date.now() })
        else await ctx.db.insert("featureFlags", { key, enabled: true, updatedBy: userId, updatedAt: Date.now() })
      }
      await writeAudit(ctx, { actorId: userId, action: "owner.primary_registered", result: "success", metadata: { bootstrap: true } })
      return { ok: true as const, status: "registered" as const }
    }

    // Backup owners retain the existing SMS-verified, primary-approval flow.
    if (user.phoneVerificationTime === undefined) return deny("PHONE_NOT_VERIFIED")
    if (!primary) return deny("NO_PRIMARY_YET")
    const pending = await ctx.db
      .query("ownerClaims")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
    if (pending.some((c) => c.status === "pending")) {
      return { ok: true as const, status: "pending" as const }
    }
    await ctx.db.insert("ownerClaims", {
      userId, email: "", phone: normalizeOwnerPhone(user.phone), status: "pending", createdAt: Date.now(),
    })
    await writeAudit(ctx, { actorId: userId, action: "owner.backup_requested", result: "success" })
    return { ok: true as const, status: "pending" as const }
  },
})

/** Primary owner only: approve or reject a backup-owner request. */
export const decideBackupClaim = mutation({
  args: { adminToken: v.string(), claimId: v.id("ownerClaims"), approve: v.boolean(), reason: v.string() },
  handler: async (ctx, args) => {
    const action = "owner.backup_decision"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "owner_registration", perm: "staff.manage", action,
      targetType: "ownerClaim", targetId: args.claimId, sensitive: true,
    })
    if (!g.ok) return g
    const userId = g.staff.userId
    const staff = g.staff
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: userId, action, targetType: "ownerClaim", targetId: args.claimId,
        reason: args.reason, result: "denied", metadata: { error },
      })
      return { ok: false as const, error }
    }
    if (staff.ownerTier !== "primary") return deny("PRIMARY_OWNER_ONLY")
    if (!validReason(args.reason)) return deny("REASON_REQUIRED")

    const claim = await ctx.db.get(args.claimId)
    if (!claim || claim.status !== "pending") return deny("NOT_PENDING")

    if (!args.approve) {
      await ctx.db.patch(claim._id, { status: "rejected", decidedBy: userId, decidedAt: Date.now() })
      await writeAudit(ctx, {
        actorId: userId, action, targetType: "user", targetId: claim.userId,
        reason: args.reason.trim(), result: "success", metadata: { approved: false },
      })
      return { ok: true as const }
    }

    // Re-check the backup account's current phone and SMS verification before approval.
    const backupUser = await ctx.db.get(claim.userId)
    if (!backupUser?.phone || backupUser.phoneVerificationTime === undefined || !claim.phone ||
        normalizeOwnerPhone(backupUser.phone) !== claim.phone || ownerTierForPhone(backupUser.phone) !== "backup") {
      return deny("CLAIM_INVALID")
    }
    const backups = (
      await ctx.db.query("staffRoles").withIndex("by_ownerTier", (q) => q.eq("ownerTier", "backup")).collect()
    ).filter((r) => r.active)
    if (backups.length >= MAX_ACTIVE_BACKUPS) return deny("BACKUP_LIMIT")

    const existing = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", claim.userId))
      .unique()
    if (existing) {
      await ctx.db.patch(existing._id, {
        role: "super_admin", ownerTier: "backup", active: true, grantedBy: userId, grantedAt: Date.now(),
      })
    } else {
      await ctx.db.insert("staffRoles", {
        userId: claim.userId, role: "super_admin", ownerTier: "backup", active: true,
        grantedBy: userId, grantedAt: Date.now(),
      })
    }
    await ctx.db.patch(claim._id, { status: "approved", decidedBy: userId, decidedAt: Date.now() })
    await writeAudit(ctx, {
      actorId: userId, action, targetType: "user", targetId: claim.userId,
      reason: args.reason.trim(), result: "success", metadata: { approved: true },
    })
    return { ok: true as const }
  },
})

/** Primary owner only: remove a backup owner. The primary owner can never be removed. */
export const revokeBackupOwner = mutation({
  args: { adminToken: v.string(), targetUserId: v.id("users"), reason: v.string() },
  handler: async (ctx, args) => {
    const action = "owner.backup_revoke"
    const g = await guard(ctx, {
      adminToken: args.adminToken, flag: "owner_registration", perm: "staff.manage", action,
      targetType: "user", targetId: args.targetUserId, sensitive: true,
    })
    if (!g.ok) return g
    const userId = g.staff.userId
    const staff = g.staff
    const deny = async (error: string) => {
      await writeAudit(ctx, {
        actorId: userId, action, targetType: "user", targetId: args.targetUserId,
        reason: args.reason, result: "denied", metadata: { error },
      })
      return { ok: false as const, error }
    }
    if (staff.ownerTier !== "primary") return deny("PRIMARY_OWNER_ONLY")
    if (!validReason(args.reason)) return deny("REASON_REQUIRED")
    const rec = await ctx.db
      .query("staffRoles")
      .withIndex("by_user", (q) => q.eq("userId", args.targetUserId))
      .unique()
    if (!rec || rec.ownerTier !== "backup") return deny("NOT_BACKUP_OWNER")
    await ctx.db.patch(rec._id, { active: false })
    await writeAudit(ctx, {
      actorId: userId, action, targetType: "user", targetId: args.targetUserId,
      reason: args.reason.trim(), result: "success",
    })
    return { ok: true as const }
  },
})

/** Pending backup requests, for the primary owner only. */
export const pendingClaims = query({
  args: { adminToken: v.string() },
  handler: async (ctx, args) => {
    const staff = await queryGuard(ctx, { adminToken: args.adminToken, flag: "owner_registration", perm: "staff.manage" })
    if (!staff || staff.ownerTier !== "primary") return null
    const rows = await ctx.db
      .query("ownerClaims")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect()
    return rows.map((r) => ({ id: r._id, userId: r.userId, createdAt: r.createdAt }))
  },
})

/** The caller's own staff status (for UI gating only; the server re-checks everything). */
export const myStaffStatus = query({
  args: {},
  handler: async (ctx) => {
    const staff = await getStaff(ctx)
    if (!staff) return { isStaff: false as const }
    return { isStaff: true as const, role: staff.role, ownerTier: staff.ownerTier ?? null }
  },
})
