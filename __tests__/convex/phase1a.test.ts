// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Phase 1A rules, now exercised THROUGH the 2FA admin session (nothing is bypassed).
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  BACKUP, M, PRIMARY, Q, REASON, advance, allFlags, api, flagOn, hashCode, internal, mk,
  mkUser, newSession, regular, reverify, setupEnv, staffActor, teardownEnv, PRIMARY_PHONE, BACKUP_PHONE, type T,
} from "./helpers"

beforeEach(setupEnv)
afterEach(teardownEnv)

async function verifyMailbox(t: T, userId: any, client: any, email: string) {
  await t.mutation(internal.owners.storeCode, {
    userId, email, codeHash: await hashCode(userId, email, "12345678"),
  })
  return M(client, api.owners.verifyEmail, { email, code: "12345678" })
}

describe("feature flags", () => {
  it("everything is disabled by default; flags.list shows all false", async () => {
    const t = mk()
    const u = await regular(t)
    const flags = await Q(u.client, api.flags.list)
    expect(Object.values(flags).every((x) => x === false)).toBe(true)
  })

  it("with admin_rbac off, no admin session can even be created", async () => {
    const t = mk()
    const id = await mkUser(t)
    await t.run((ctx) => ctx.db.insert("staffRoles", { userId: id, role: "admin", active: true, grantedAt: Date.now() }))
    const s = await newSession(t, id)
    expect(await M(s.client, api.adminAuth.beginEnrollment)).toMatchObject({ ok: false, error: "FEATURE_DISABLED" })
    expect(await M(s.client, api.adminAuth.login, { code: "123456" })).toMatchObject({ ok: false, error: "FEATURE_DISABLED" })
  })
})

describe("existing behaviour is untouched", () => {
  it("users.me still works for a user without any new fields", async () => {
    const t = mk()
    const u = await regular(t, "plain")
    expect((await Q(u.client, api.users.me))?._id).toBe(u.id)
    expect(await Q(u.client, api.accounts.myAccountStatus)).toMatchObject({ active: true, status: "active" })
  })
})

describe("owner registration", () => {
  it("allow-listed email alone grants nothing; wrong code fails", async () => {
    const t = mk()
    await flagOn(t, "owner_registration")
    const u = await regular(t)
    expect(await M(u.client, api.owners.claimOwnership)).toMatchObject({ ok: false, error: "NOT_ELIGIBLE" })
    await t.run((ctx) => ctx.db.patch(u.id, { phone: PRIMARY_PHONE }))
    expect(await M(u.client, api.owners.claimOwnership, { bootstrapCode: "wrong-bootstrap-code" })).toMatchObject({ ok: false, error: "INVALID_BOOTSTRAP_CODE" })
    await t.mutation(internal.owners.storeCode, {
      userId: u.id, email: PRIMARY, codeHash: await hashCode(u.id, PRIMARY, "12345678"),
    })
    expect((await M(u.client, api.owners.verifyEmail, { email: PRIMARY, code: "00000000" })).ok).toBe(false)
    expect((await Q(u.client, api.owners.myStaffStatus)).isStaff).toBe(false)
  })

  it("locks the code after 5 wrong attempts", async () => {
    const t = mk()
    await flagOn(t, "owner_registration")
    const u = await regular(t)
    await t.mutation(internal.owners.storeCode, {
      userId: u.id, email: PRIMARY, codeHash: await hashCode(u.id, PRIMARY, "12345678"),
    })
    for (let i = 0; i < 5; i++) await M(u.client, api.owners.verifyEmail, { email: PRIMARY, code: "00000000" })
    expect((await M(u.client, api.owners.verifyEmail, { email: PRIMARY, code: "12345678" })).ok).toBe(false)
  })

  it("non-listed emails never get a code (no enumeration)", async () => {
    const t = mk()
    await flagOn(t, "owner_registration")
    const u = await regular(t)
    const r = await t.mutation(internal.owners.storeCode, { userId: u.id, email: "stranger@example.com", codeHash: "x" })
    expect(r.send).toBe(false)
  })

  it("primary registers; backup needs primary approval (through 2FA + re-verification); a second primary is refused", async () => {
    const t = mk()
    await allFlags(t)
    const p = await regular(t, "p")
    const b = await regular(t, "b")
    const imposter = await regular(t, "i")

    await t.run(async (ctx) => {
      await ctx.db.patch(p.id, { phone: PRIMARY_PHONE, phoneVerificationTime: Date.now() })
      await ctx.db.patch(b.id, { phone: BACKUP_PHONE, phoneVerificationTime: Date.now() })
      await ctx.db.patch(imposter.id, { phone: "+963900000001", phoneVerificationTime: Date.now() })
    })
    expect(await M(p.client, api.owners.claimOwnership, { bootstrapCode: "test-owner-bootstrap-code-32-chars-min" })).toMatchObject({ ok: true, status: "registered" })
    expect(await M(imposter.client, api.owners.claimOwnership)).toMatchObject({ ok: false, error: "NOT_ELIGIBLE" })
    expect(await M(b.client, api.owners.claimOwnership)).toMatchObject({ ok: true, status: "pending" })
    expect((await Q(b.client, api.owners.myStaffStatus)).isStaff).toBe(false)

    // primary now enrolls 2FA and signs in to the panel
    const begin = await M(p.client, api.adminAuth.beginEnrollment)
    expect(begin.ok).toBe(true)
    const { base32Decode, totpAt } = await import("../../convex/totp")
    const secret = base32Decode(begin.secret)
    const conf = await M(p.client, api.adminAuth.confirmEnrollment, { code: await totpAt(secret, Date.now()) })
    expect(conf.ok).toBe(true)
    const token = conf.token

    const claims = await Q(p.client, api.owners.pendingClaims, { adminToken: token })
    expect(claims).toHaveLength(1)
    const ok = await M(p.client, api.owners.decideBackupClaim, {
      adminToken: token, claimId: claims[0].id, approve: true, reason: REASON,
    })
    expect(ok.ok).toBe(true)
    expect(await Q(b.client, api.owners.myStaffStatus)).toMatchObject({ isStaff: true, ownerTier: "backup" })
  })
})

describe("primary owner protection (with 2FA sessions)", () => {
  async function setup() {
    const t = mk()
    await allFlags(t)
    const primary = await staffActor(t, "super_admin", "primary", "primary")
    const backup = await staffActor(t, "super_admin", "backup", "backup")
    const admin = await staffActor(t, "admin")
    const plain = await mkUser(t, "plain")
    return { t, primary, backup, admin, plain }
  }

  it("nobody can revoke, demote, ban or suspend the primary owner", async () => {
    const { t, primary, backup, admin } = await setup()
    for (const a of [admin, backup]) {
      expect(await M(a.client, api.staff.revokeRole, { adminToken: a.token, targetUserId: primary.id, reason: REASON }))
        .toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
      expect((await M(a.client, api.staff.grantRole, { adminToken: a.token, targetUserId: primary.id, role: "analyst", reason: REASON })).ok).toBe(false)
      expect(await M(a.client, api.accounts.setAccountStatus, { adminToken: a.token, targetUserId: primary.id, status: "banned", reason: REASON }))
        .toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
    }
    expect(await Q(primary.client, api.owners.myStaffStatus)).toMatchObject({ isStaff: true, role: "super_admin", ownerTier: "primary" })
  })

  it("a moderator cannot suspend an allowlisted primary-owner account even if its staff-role row is missing", async () => {
    const t = mk()
    await allFlags(t)
    const mod = await staffActor(t, "moderator")
    const owner = await regular(t, "owner-without-role-row")
    await t.run((ctx) => ctx.db.patch(owner.id, { phone: PRIMARY_PHONE }))

    expect(await M(mod.client, api.accounts.setAccountStatus, {
      adminToken: mod.token, targetUserId: owner.id, status: "suspended",
      until: Date.now() + 7 * 86_400_000, reason: REASON,
    })).toMatchObject({ ok: false, error: "OWNER_PROTECTED" })

    const listed = await Q(mod.client, api.admin.listUsers, { adminToken: mod.token })
    expect(listed.find((u: any) => u.id === owner.id)?.ownerProtected).toBe(true)
  })

  it("the primary owner cannot remove or demote themselves", async () => {
    const { primary } = await setup()
    expect(await M(primary.client, api.staff.revokeRole, { adminToken: primary.token, targetUserId: primary.id, reason: REASON }))
      .toMatchObject({ ok: false, error: "SELF_CHANGE" })
    expect(await M(primary.client, api.owners.revokeBackupOwner, { adminToken: primary.token, targetUserId: primary.id, reason: REASON }))
      .toMatchObject({ ok: false, error: "NOT_BACKUP_OWNER" })
  })

  it("a backup owner is removable only by the primary owner", async () => {
    const { backup, admin, primary } = await setup()
    expect(await M(admin.client, api.staff.revokeRole, { adminToken: admin.token, targetUserId: backup.id, reason: REASON }))
      .toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
    expect((await M(admin.client, api.owners.revokeBackupOwner, { adminToken: admin.token, targetUserId: backup.id, reason: REASON })).ok).toBe(false)
    expect((await M(primary.client, api.owners.revokeBackupOwner, { adminToken: primary.token, targetUserId: backup.id, reason: REASON })).ok).toBe(true)
  })

  it("only the primary owner can create a super_admin; the owner tier can never be granted via the staff API", async () => {
    const { t, admin, backup, primary, plain } = await setup()
    for (const a of [admin, backup]) {
      expect(await M(a.client, api.staff.grantRole, { adminToken: a.token, targetUserId: plain, role: "super_admin", reason: REASON }))
        .toMatchObject({ ok: false, error: "PRIMARY_OWNER_ONLY" })
    }
    expect((await M(primary.client, api.staff.grantRole, { adminToken: primary.token, targetUserId: plain, role: "super_admin", reason: REASON })).ok).toBe(true)
    const rec = await t.run((ctx) => ctx.db.query("staffRoles").withIndex("by_user", (q) => q.eq("userId", plain)).unique())
    expect(rec?.ownerTier).toBeUndefined()
  })

  it("owner-data changes remain protected by role and reason checks without TOTP", async () => {
    const { backup, primary } = await setup()
    advance(6 * 60_000) // no TOTP freshness window is required anymore
    expect((await M(primary.client, api.owners.revokeBackupOwner, { adminToken: primary.token, targetUserId: backup.id, reason: REASON })).ok).toBe(true)
  })
})

describe("RBAC rules", () => {
  async function setup() {
    const t = mk()
    await allFlags(t)
    const admin = await staffActor(t, "admin")
    const admin2 = await staffActor(t, "admin", undefined, "admin2")
    const mod = await staffActor(t, "moderator")
    const plain = await mkUser(t, "plain")
    const reg = await regular(t, "regular")
    return { t, admin, admin2, mod, plain, reg }
  }

  it("regular users cannot use staff endpoints, and the attempt is audited", async () => {
    const { t, reg, plain } = await setup()
    const r = await M(reg.client, api.staff.grantRole, {
      adminToken: "x".repeat(64), targetUserId: plain, role: "analyst", reason: REASON,
    })
    expect(r).toMatchObject({ ok: false, error: "FORBIDDEN" })
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.some((x) => x.action === "staff.grant" && x.result === "denied" && x.actorId === reg.id)).toBe(true)
  })

  it("unauthenticated callers are rejected", async () => {
    const { t, plain } = await setup()
    const r = await t.mutation(api.staff.grantRole, { adminToken: "x".repeat(64), targetUserId: plain, role: "analyst", reason: REASON })
    expect(r).toMatchObject({ ok: false, error: "UNAUTHENTICATED" })
  })

  it("no self-promotion; reason of 10+ characters required", async () => {
    const { admin, plain } = await setup()
    expect((await M(admin.client, api.staff.grantRole, { adminToken: admin.token, targetUserId: admin.id, role: "super_admin", reason: REASON })).ok).toBe(false)
    expect(await M(admin.client, api.staff.grantRole, { adminToken: admin.token, targetUserId: plain, role: "analyst", reason: "short" }))
      .toMatchObject({ ok: false, error: "REASON_REQUIRED" })
    expect((await M(admin.client, api.staff.grantRole, { adminToken: admin.token, targetUserId: plain, role: "analyst", reason: REASON })).ok).toBe(true)
  })

  it("admin cannot grant admin, nor touch another admin", async () => {
    const { admin, admin2, plain } = await setup()
    expect(await M(admin.client, api.staff.grantRole, { adminToken: admin.token, targetUserId: plain, role: "admin", reason: REASON }))
      .toMatchObject({ ok: false, error: "RANK_TOO_LOW" })
    expect(await M(admin.client, api.staff.revokeRole, { adminToken: admin.token, targetUserId: admin2.id, reason: REASON }))
      .toMatchObject({ ok: false, error: "RANK_TOO_LOW" })
    expect(await M(admin.client, api.accounts.setAccountStatus, { adminToken: admin.token, targetUserId: admin2.id, status: "banned", reason: REASON }))
      .toMatchObject({ ok: false, error: "TARGET_PROTECTED" })
  })

  it("moderator may suspend but not ban or manage staff", async () => {
    const { mod, reg, plain } = await setup()
    expect((await M(mod.client, api.accounts.setAccountStatus, { adminToken: mod.token, targetUserId: reg.id, status: "suspended", reason: REASON })).ok).toBe(true)
    expect(await M(mod.client, api.accounts.setAccountStatus, { adminToken: mod.token, targetUserId: reg.id, status: "banned", reason: REASON }))
      .toMatchObject({ ok: false, error: "FORBIDDEN" })
    expect(await M(mod.client, api.staff.grantRole, { adminToken: mod.token, targetUserId: plain, role: "analyst", reason: REASON }))
      .toMatchObject({ ok: false, error: "FORBIDDEN" })
  })

  it("a banned staff member loses staff powers immediately", async () => {
    const { admin, mod, plain } = await setup()
    expect((await M(admin.client, api.accounts.setAccountStatus, { adminToken: admin.token, targetUserId: mod.id, status: "banned", reason: REASON })).ok).toBe(true)
    expect(await M(mod.client, api.accounts.setAccountStatus, { adminToken: mod.token, targetUserId: plain, status: "suspended", reason: REASON }))
      .toMatchObject({ ok: false, error: "FORBIDDEN" })
  })
})

describe("audit log", () => {
  it("records actions as a valid hash chain and detects tampering", async () => {
    const t = mk()
    await allFlags(t)
    const owner = await staffActor(t, "super_admin", "primary")
    const target = await mkUser(t)
    await M(owner.client, api.staff.grantRole, { adminToken: owner.token, targetUserId: target, role: "analyst", reason: REASON })
    await M(owner.client, api.staff.revokeRole, { adminToken: owner.token, targetUserId: target, reason: REASON })
    const ok = await Q(owner.client, api.audit.verifyChain, { adminToken: owner.token })
    expect(ok).toMatchObject({ ok: true })
    expect(ok.checked).toBeGreaterThanOrEqual(4)
    const first = await t.run((ctx) => ctx.db.query("auditLog").withIndex("by_createdAt").order("asc").first())
    await t.run((ctx) => ctx.db.patch(first!._id, { reason: "edited after the fact" }))
    expect(await Q(owner.client, api.audit.verifyChain, { adminToken: owner.token })).toMatchObject({ ok: false })
  })

  it("the application exposes no update or delete for the audit log", async () => {
    const mod = (await modules_audit()) as Record<string, unknown>
    const names = Object.keys(mod).sort()
    expect(names).toEqual(["list", "verifyChain", "writeAudit"])
    expect(names.some((k) => /update|delete|remove|patch|clear/i.test(k))).toBe(false)
  })
})
async function modules_audit() {
  const { modules } = await import("./helpers")
  return modules["../../convex/audit.ts"]()
}

describe("blocks and reports", () => {
  async function chat(t: T) {
    const a = await regular(t, "a")
    const b = await regular(t, "b")
    const outsider = await regular(t, "x")
    const msg = await t.run(async (ctx) => {
      const conv = await ctx.db.insert("conversations", { type: "direct", createdBy: a.id, lastMessageAt: Date.now() })
      for (const u of [a.id, b.id]) {
        await ctx.db.insert("members", { conversationId: conv, userId: u, role: "member", joinedAt: Date.now(), lastMessageAt: Date.now(), unreadCount: 0 })
      }
      return ctx.db.insert("messages", { conversationId: conv, senderId: b.id, kind: "text", text: "offensive text " + "x".repeat(900) })
    })
    return { a, b, outsider, msg }
  }

  it("block / unblock are idempotent and private to the caller", async () => {
    const t = mk()
    await flagOn(t, "blocking")
    const { a, b } = await chat(t)
    await M(a.client, api.safety.blockUser, { userId: b.id })
    await M(a.client, api.safety.blockUser, { userId: b.id })
    expect(await Q(a.client, api.safety.myBlocks)).toEqual([b.id])
    expect(await Q(b.client, api.safety.myBlocks)).toEqual([])
    await M(a.client, api.safety.unblockUser, { userId: b.id })
    expect(await Q(a.client, api.safety.myBlocks)).toEqual([])
  })

  it("a report snapshot is limited, only for chat members, and moderators cannot read chats", async () => {
    const t = mk()
    await allFlags(t)
    const { a, b, outsider, msg } = await chat(t)
    const mod = await staffActor(t, "moderator")

    expect(await M(outsider.client, api.safety.reportUser, { reportedId: b.id, category: "spam", messageId: msg }))
      .toMatchObject({ ok: false, error: "BAD_MESSAGE" })
    const rep = await M(a.client, api.safety.reportUser, { reportedId: b.id, category: "harassment", messageId: msg })
    expect(rep.ok).toBe(true)

    const list = await Q(mod.client, api.safety.listReports, { adminToken: mod.token })
    expect(list).toHaveLength(1)
    expect(JSON.stringify(list)).not.toContain("offensive")

    const opened = await M(mod.client, api.safety.openReport, { adminToken: mod.token, reportId: rep.reportId })
    expect(opened.ok).toBe(true)
    expect(opened.report.snapshot.text.length).toBe(500)

    expect(await M(a.client, api.safety.openReport, { adminToken: "x".repeat(64), reportId: rep.reportId }))
      .toMatchObject({ ok: false, error: "FORBIDDEN" })
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.some((l) => l.action === "report.view_snapshot" && l.result === "success")).toBe(true)
  })

  it("cannot report yourself; flags off = nothing happens", async () => {
    const t = mk()
    const { a, b } = await chat(t)
    expect(await M(a.client, api.safety.blockUser, { userId: b.id })).toMatchObject({ error: "FEATURE_DISABLED" })
    await flagOn(t, "reporting")
    expect(await M(a.client, api.safety.reportUser, { reportedId: a.id, category: "spam" })).toMatchObject({ error: "SELF" })
  })
})
