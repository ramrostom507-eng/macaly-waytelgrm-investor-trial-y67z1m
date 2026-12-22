// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Phase 1B: TOTP, secret encryption, recovery codes, lockout, session theft,
// 2FA reset, owner recovery, all six roles, and direct-call protection.
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  BACKUP, BACKUP_PHONE, M, PRIMARY, PRIMARY_PHONE, Q, REASON, advance, allFlags, api, hashCode, internal, mk, mkUser,
  modules, newSession, nextCode, regular, reverify, setupEnv, staffActor, teardownEnv, type T,
} from "./helpers"
import {
  base32Decode, base32Encode, decryptSecret, encryptSecret, hotp, verifyTotp, totpAt,
} from "../../convex/totp"

beforeEach(setupEnv)
afterEach(teardownEnv)

const ascii = (s: string) => new TextEncoder().encode(s)

describe("TOTP primitives (RFC 6238)", () => {
  const secret = ascii("12345678901234567890")

  it("matches the RFC 4226/6238 reference vectors", async () => {
    expect(await hotp(secret, 0)).toBe("755224")
    expect(await hotp(secret, 1)).toBe("287082")
    expect(await totpAt(secret, 59_000)).toBe("287082")
    expect(await totpAt(secret, 1_111_111_109_000)).toBe("081804")
  })

  it("base32 round-trips", () => {
    const b = crypto.getRandomValues(new Uint8Array(20))
    expect(Array.from(base32Decode(base32Encode(b)))).toEqual(Array.from(b))
  })

  it("accepts ±1 step, rejects far-off, malformed and wrong codes", async () => {
    const now = 1_700_000_000_000
    const cur = await totpAt(secret, now)
    expect(await verifyTotp(secret, cur, now, 0)).not.toBeNull()
    expect(await verifyTotp(secret, await totpAt(secret, now - 30_000), now, 0)).not.toBeNull()
    expect(await verifyTotp(secret, await totpAt(secret, now + 30_000), now, 0)).not.toBeNull()
    expect(await verifyTotp(secret, await totpAt(secret, now - 120_000), now, 0)).toBeNull()
    expect(await verifyTotp(secret, "12345", now, 0)).toBeNull()
    expect(await verifyTotp(secret, "abcdef", now, 0)).toBeNull()
    expect(await verifyTotp(secret, "000000", now, 0)).toBeNull()
  })

  it("never accepts a time-step that was already used (replay)", async () => {
    const now = 1_700_000_000_000
    const code = await totpAt(secret, now)
    const step = await verifyTotp(secret, code, now, 0)
    expect(step).not.toBeNull()
    expect(await verifyTotp(secret, code, now, step!)).toBeNull()
  })
})

describe("secret encryption and recovery-code storage", () => {
  it("TOTP secrets are stored encrypted, recovery codes only as hashes", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const cred = await t.run((ctx) => ctx.db.query("adminCredentials").withIndex("by_user", (q) => q.eq("userId", a.id)).unique())
    const b32 = base32Encode(a.secret)
    const dump = JSON.stringify(cred)
    expect(dump).not.toContain(b32)
    expect(cred!.secretEnc).not.toBe(b32)
    expect(Array.from(await decryptSecret(cred!.secretEnc, cred!.iv))).toEqual(Array.from(a.secret))
    expect(a.recoveryCodes).toHaveLength(10)
    for (const code of a.recoveryCodes) expect(dump).not.toContain(code)
    expect(cred!.recovery.every((r) => /^[0-9a-f]{64}$/.test(r.hash))).toBe(true)
  })

  it("a tampered ciphertext does not decrypt, and each encryption uses a fresh IV", async () => {
    const e1 = await encryptSecret(ascii("hello-secret-bytes!!"))
    const e2 = await encryptSecret(ascii("hello-secret-bytes!!"))
    expect(e1.iv).not.toBe(e2.iv)
    expect(e1.ct).not.toBe(e2.ct)
    const raw = atob(e1.ct)
    const flipped = btoa(String.fromCharCode(raw.charCodeAt(0) ^ 1) + raw.slice(1))
    await expect(decryptSecret(flipped, e1.iv)).rejects.toBeDefined()
  })

  it("fails closed when the encryption key is missing", async () => {
    const t = mk()
    await allFlags(t)
    const id = await mkUser(t)
    await t.run((ctx) => ctx.db.insert("staffRoles", { userId: id, role: "admin", active: true, grantedAt: Date.now() }))
    const s = await newSession(t, id)
    delete process.env.TOTP_ENC_KEY
    expect(await M(s.client, api.adminAuth.beginEnrollment)).toMatchObject({ ok: false, error: "SERVER_NOT_CONFIGURED" })
    expect(await Q(s.client, api.adminAuth.status)).toMatchObject({ encryptionReady: false })
  })
})

describe("admin login, replay and recovery codes", () => {
  it("the same code cannot be used twice, a fresh code works", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const s2 = await newSession(t, a.id)
    const code = await nextCode(a.secret)
    expect((await M(s2.client, api.adminAuth.login, { code })).ok).toBe(true)
    const s3 = await newSession(t, a.id)
    expect(await M(s3.client, api.adminAuth.login, { code })).toMatchObject({ ok: false, error: "INVALID_CODE" })
    expect((await M(s3.client, api.adminAuth.login, { code: await nextCode(a.secret) })).ok).toBe(true)
  })

  it("active staff can create an admin session without TOTP; non-staff are denied", async () => {
    const t = mk()
    await allFlags(t)
    const staff = await staffActor(t, "admin")
    const fresh = await newSession(t, staff.id)
    const loggedIn = await M(fresh.client, api.adminAuth.loginAdminSession)
    expect(loggedIn.ok).toBe(true)
    expect(await Q(fresh.client, api.adminAuth.session, { adminToken: loggedIn.token })).toMatchObject({ role: "admin" })
    const plain = await regular(t)
    expect(await M(plain.client, api.adminAuth.loginAdminSession)).toMatchObject({ ok: false, error: "FORBIDDEN" })
  })

  it("a user who is not staff cannot sign in or enroll", async () => {
    const t = mk()
    await allFlags(t)
    const r = await regular(t)
    expect(await M(r.client, api.adminAuth.login, { code: "123456" })).toMatchObject({ ok: false, error: "FORBIDDEN" })
    expect(await M(r.client, api.adminAuth.beginEnrollment)).toMatchObject({ ok: false, error: "FORBIDDEN" })
    expect(await Q(r.client, api.adminAuth.status)).toMatchObject({ available: false })
  })

  it("an enrolled account cannot be re-enrolled (no silent secret replacement)", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    expect(await M(a.client, api.adminAuth.beginEnrollment)).toMatchObject({ ok: false, error: "ALREADY_ENROLLED" })
  })

  it("recovery codes work exactly once", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "moderator")
    const s = await newSession(t, a.id)
    const code = a.recoveryCodes[0]
    expect((await M(s.client, api.adminAuth.loginWithRecovery, { recoveryCode: code })).ok).toBe(true)
    const s2 = await newSession(t, a.id)
    expect(await M(s2.client, api.adminAuth.loginWithRecovery, { recoveryCode: code })).toMatchObject({ ok: false, error: "INVALID_CODE" })
    expect((await M(s2.client, api.adminAuth.loginWithRecovery, { recoveryCode: a.recoveryCodes[1] })).ok).toBe(true)
  })

  it("recovery-code regeneration works without TOTP and invalidates the old ones", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "support")
    advance(6 * 60_000)
    const r = await M(a.client, api.adminAuth.regenerateRecoveryCodes, { adminToken: a.token })
    expect(r.ok).toBe(true)
    const s = await newSession(t, a.id)
    expect(await M(s.client, api.adminAuth.loginWithRecovery, { recoveryCode: a.recoveryCodes[0] })).toMatchObject({ ok: false })
    expect((await M(s.client, api.adminAuth.loginWithRecovery, { recoveryCode: r.recoveryCodes[0] })).ok).toBe(true)
  })
})

describe("lockout policy", () => {
  async function setup() {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const s = await newSession(t, a.id)
    return { t, a, s }
  }
  const wrong = async (s: any, n: number) => {
    let last: any
    for (let i = 0; i < n; i++) last = await M(s.client, api.adminAuth.login, { code: "000000" })
    return last
  }

  it("5 wrong codes lock sign-in even for the CORRECT code; unlocks after 15 min", async () => {
    const { a, s } = await setup()
    const r = await wrong(s, 5)
    expect(r).toMatchObject({ ok: false, error: "LOCKED" })
    expect(await M(s.client, api.adminAuth.login, { code: await nextCode(a.secret) })).toMatchObject({ ok: false, error: "LOCKED" })
    expect(await M(s.client, api.adminAuth.loginWithRecovery, { recoveryCode: a.recoveryCodes[0] })).toMatchObject({ ok: false, error: "LOCKED" })
    advance(16 * 60_000)
    expect((await M(s.client, api.adminAuth.login, { code: await nextCode(a.secret) })).ok).toBe(true)
  })

  it("repeated lockouts escalate (15 min → 30 min) and are audited", async () => {
    const { t, a, s } = await setup()
    await wrong(s, 5)
    advance(16 * 60_000)
    await wrong(s, 5) // second lockout without a success in between
    advance(16 * 60_000)
    expect(await M(s.client, api.adminAuth.login, { code: await nextCode(a.secret) })).toMatchObject({ ok: false, error: "LOCKED" })
    advance(15 * 60_000)
    expect((await M(s.client, api.adminAuth.login, { code: await nextCode(a.secret) })).ok).toBe(true)
    const logs = await t.run((ctx) => ctx.db.query("auditLog").collect())
    expect(logs.filter((l) => l.action === "admin.lockout")).toHaveLength(2)
    expect(logs.filter((l) => l.action === "admin.login" && l.result === "denied").length).toBeGreaterThanOrEqual(8)
  })

  it("a success resets the failure counter", async () => {
    const { a, s } = await setup()
    await wrong(s, 4)
    expect((await M(s.client, api.adminAuth.login, { code: await nextCode(a.secret) })).ok).toBe(true)
    const r = await wrong(s, 4)
    expect(r).toMatchObject({ ok: false, error: "INVALID_CODE" }) // not locked: counter restarted
  })

  it("wrong codes during enrollment confirmation are limited too", async () => {
    const t = mk()
    await allFlags(t)
    const id = await mkUser(t)
    await t.run((ctx) => ctx.db.insert("staffRoles", { userId: id, role: "admin", active: true, grantedAt: Date.now() }))
    const s = await newSession(t, id)
    await M(s.client, api.adminAuth.beginEnrollment)
    let r: any
    for (let i = 0; i < 5; i++) r = await M(s.client, api.adminAuth.confirmEnrollment, { code: "000000" })
    expect(r).toMatchObject({ ok: false, error: "LOCKED" })
  })
})

describe("session theft and misuse", () => {
  async function setup() {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const other = await staffActor(t, "admin", undefined, "other")
    const plain = await mkUser(t)
    return { t, a, other, plain }
  }
  const act = (client: any, token: string, target: any) =>
    M(client, api.staff.grantRole, { adminToken: token, targetUserId: target, role: "analyst", reason: REASON })

  it("works with the genuine token, fails with garbage / empty / short tokens", async () => {
    const { a, plain } = await setup()
    for (const bad of ["", "short", "x".repeat(64)]) {
      expect(await act(a.client, bad, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
    }
    expect((await act(a.client, a.token, plain)).ok).toBe(true)
  })

  it("a stolen admin token is useless from another login session of the same user", async () => {
    const { t, a, plain } = await setup()
    const thief = await newSession(t, a.id)
    expect(await act(thief.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
    expect(await Q(thief.client, api.staff.listStaff, { adminToken: a.token })).toBeNull()
  })

  it("a stolen admin token is useless for a different user", async () => {
    const { a, other, plain } = await setup()
    expect(await act(other.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
  })

  it("ending the regular login session ends the admin session", async () => {
    const { t, a, plain } = await setup()
    await t.run((ctx) => ctx.db.delete(a.sid))
    expect(await act(a.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
  })

  it("idle sessions expire after 30 minutes", async () => {
    const { a, plain } = await setup()
    advance(31 * 60_000)
    expect(await act(a.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
  })

  it("sessions expire after 8 hours even when active", async () => {
    const { t, a, plain } = await setup()
    advance(8 * 3600_000 + 60_000)
    await t.run(async (ctx) => {
      const s = await ctx.db.query("adminSessions").withIndex("by_user", (q) => q.eq("userId", a.id)).first()
      await ctx.db.patch(s!._id, { lastActivityAt: Date.now() })
      await ctx.db.patch(a.sid, { expirationTime: Date.now() + 86400_000 })
    })
    expect(await act(a.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
  })

  it("logout and logout-everywhere revoke immediately", async () => {
    const { t, a, plain } = await setup()
    await M(a.client, api.adminAuth.logout, { adminToken: a.token })
    expect(await act(a.client, a.token, plain)).toMatchObject({ ok: false, error: "SESSION_REQUIRED" })
    const s2 = await newSession(t, a.id)
    const r = await M(s2.client, api.adminAuth.login, { code: await nextCode(a.secret) })
    expect((await act(s2.client, r.token, plain)).ok).toBe(true)
    await M(s2.client, api.adminAuth.logoutEverywhere, { adminToken: r.token })
    expect(await act(s2.client, r.token, plain)).toMatchObject({ ok: false })
  })

  it("only the token HASH is stored", async () => {
    const { t, a } = await setup()
    const rows = await t.run((ctx) => ctx.db.query("adminSessions").collect())
    expect(JSON.stringify(rows)).not.toContain(a.token)
  })

  it("a user who loses staff status loses the admin session at once", async () => {
    const { t, a, plain } = await setup()
    await t.run(async (ctx) => {
      const r = await ctx.db.query("staffRoles").withIndex("by_user", (q) => q.eq("userId", a.id)).unique()
      await ctx.db.patch(r!._id, { active: false })
    })
    expect(await act(a.client, a.token, plain)).toMatchObject({ ok: false, error: "FORBIDDEN" })
  })
})

describe("sensitive actions without TOTP re-verification", () => {
  it("remain available after 5 minutes through a valid admin session", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const plain = await mkUser(t)
    advance(6 * 60_000)
    const args = { adminToken: a.token, targetUserId: plain, role: "analyst", reason: REASON }
    expect((await M(a.client, api.staff.grantRole, args)).ok).toBe(true)
  })

  it("allows authorized punitive actions and flag changes without TOTP", async () => {
    const t = mk()
    await allFlags(t)
    const owner = await staffActor(t, "super_admin", "primary")
    const victim = await regular(t)
    advance(6 * 60_000)
    expect((await M(owner.client, api.accounts.setAccountStatus, { adminToken: owner.token, targetUserId: victim.id, status: "banned", reason: REASON })).ok).toBe(true)
    expect((await M(owner.client, api.flags.setFlag, { adminToken: owner.token, key: "blocking", enabled: false, reason: REASON })).ok).toBe(true)
  })
})

describe("2FA reset and owner recovery", () => {
  it("a superior can reset a lower-ranked member; their sessions die and they must re-enroll", async () => {
    const t = mk()
    await allFlags(t)
    const admin = await staffActor(t, "admin")
    const mod = await staffActor(t, "moderator")
    const r = await M(admin.client, api.adminAuth.resetStaffTotp, { adminToken: admin.token, targetUserId: mod.id, reason: REASON })
    expect(r.ok).toBe(true)
    expect(await Q(mod.client, api.admin.listUsers, { adminToken: mod.token })).toBeNull()
    expect(await M(mod.client, api.adminAuth.login, { code: await nextCode(mod.secret) })).toMatchObject({ ok: false, error: "ENROLL_REQUIRED" })
    expect((await M(mod.client, api.adminAuth.beginEnrollment)).ok).toBe(true)
  })

  it("nobody can reset an equal/higher rank, the primary owner, or (except the primary) a backup owner", async () => {
    const t = mk()
    await allFlags(t)
    const primary = await staffActor(t, "super_admin", "primary", "primary")
    const backup = await staffActor(t, "super_admin", "backup", "backup")
    const admin = await staffActor(t, "admin")
    const admin2 = await staffActor(t, "admin", undefined, "admin2")
    const call = (a: any, target: any) =>
      M(a.client, api.adminAuth.resetStaffTotp, { adminToken: a.token, targetUserId: target.id, reason: REASON })
    expect(await call(admin, admin2)).toMatchObject({ ok: false, error: "RANK_TOO_LOW" })
    expect(await call(admin, backup)).toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
    expect(await call(admin, primary)).toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
    expect(await call(backup, primary)).toMatchObject({ ok: false, error: "OWNER_PROTECTED" })
    expect(await call(primary, primary)).toMatchObject({ ok: false, error: "SELF_CHANGE" })
    expect((await call(primary, backup)).ok).toBe(true)
  })

  it("a reset needs a written reason but no TOTP re-verification", async () => {
    const t = mk()
    await allFlags(t)
    const admin = await staffActor(t, "admin")
    const mod = await staffActor(t, "moderator")
    expect(await M(admin.client, api.adminAuth.resetStaffTotp, { adminToken: admin.token, targetUserId: mod.id, reason: "short" })).toMatchObject({ error: "REASON_REQUIRED" })
    advance(6 * 60_000)
    expect((await M(admin.client, api.adminAuth.resetStaffTotp, { adminToken: admin.token, targetUserId: mod.id, reason: REASON })).ok).toBe(true)
  })

  async function ownerWithMailbox(t: T, tier: "primary" | "backup", _email: string, name: string) {
    const o = await staffActor(t, "super_admin", tier, name)
    await t.run((ctx) => ctx.db.patch(o.id, {
      phone: tier === "primary" ? PRIMARY_PHONE : BACKUP_PHONE,
      phoneVerificationTime: Date.now(),
    }))
    return o
  }
  const sendCode = async (t: T, o: any, email: string) =>
    t.mutation(internal.owners.storeCode, { userId: o.id, email, codeHash: await hashCode(o.id, email, "12345678") })

  it("lost authenticator: mailbox code → 24 h wait → reset; sessions revoked; owner re-enrolls", async () => {
    const t = mk()
    await allFlags(t)
    const primary = await ownerWithMailbox(t, "primary", PRIMARY, "primary")
    const start = await M(primary.client, api.adminAuth.startOwnerReset, {})
    expect(start.ok).toBe(true)
    expect(await M(primary.client, api.adminAuth.completeOwnerReset)).toMatchObject({ ok: false, error: "TOO_EARLY" })
    // credentials are untouched during the waiting period
    expect((await M(primary.client, api.adminAuth.login, { code: await nextCode(primary.secret) })).ok).toBe(true)

    advance(25 * 3600_000)
    expect((await M(primary.client, api.adminAuth.completeOwnerReset)).ok).toBe(true)
    const s = await newSession(t, primary.id)
    expect(await M(s.client, api.adminAuth.login, { code: "123456" })).toMatchObject({ ok: false, error: "ENROLL_REQUIRED" })
    expect((await M(s.client, api.adminAuth.beginEnrollment)).ok).toBe(true)
    // ownership itself is untouched
    expect(await Q(primary.client, api.owners.myStaffStatus)).toMatchObject({ ownerTier: "primary" })
  })

  it("only an owner with their own SMS-verified allowlisted phone can start it", async () => {
    const t = mk()
    await allFlags(t)
    const admin = await staffActor(t, "admin")
    const primary = await ownerWithMailbox(t, "primary", PRIMARY, "primary")
    const backup = await ownerWithMailbox(t, "backup", BACKUP, "backup")
    expect(await M(admin.client, api.adminAuth.startOwnerReset, {})).toMatchObject({ ok: false, error: "DENIED" })
    expect((await M(backup.client, api.adminAuth.startOwnerReset, {})).ok).toBe(true)
    expect((await M(primary.client, api.adminAuth.startOwnerReset, {})).ok).toBe(true)
  })

  it("another owner can cancel a pending reset; the requester and non-owners cannot", async () => {
    const t = mk()
    await allFlags(t)
    const primary = await ownerWithMailbox(t, "primary", PRIMARY, "primary")
    const backup = await staffActor(t, "super_admin", "backup", "backup")
    const admin = await staffActor(t, "admin")
    await sendCode(t, primary, PRIMARY)
    await M(primary.client, api.adminAuth.startOwnerReset, {})
    const pending = await Q(backup.client, api.adminAuth.pendingOwnerResets, { adminToken: backup.token })
    expect(pending).toHaveLength(1)
    expect(await Q(admin.client, api.adminAuth.pendingOwnerResets, { adminToken: admin.token })).toBeNull()
    expect(await M(admin.client, api.adminAuth.cancelOwnerReset, { adminToken: admin.token, requestId: pending[0].id, reason: REASON })).toMatchObject({ ok: false, error: "OWNER_ONLY" })
    const own = await reverify(primary)
    expect(own.ok).toBe(true)
    expect(await M(primary.client, api.adminAuth.cancelOwnerReset, { adminToken: primary.token, requestId: pending[0].id, reason: REASON })).toMatchObject({ ok: false, error: "SELF_CHANGE" })
    expect((await M(backup.client, api.adminAuth.cancelOwnerReset, { adminToken: backup.token, requestId: pending[0].id, reason: REASON })).ok).toBe(true)
    advance(25 * 3600_000)
    expect(await M(primary.client, api.adminAuth.completeOwnerReset)).toMatchObject({ ok: false, error: "DENIED" })
  })
})

describe("all six roles", () => {
  it("each role can do exactly what the backend matrix allows", async () => {
    const t = mk()
    await allFlags(t)
    const ENDPOINTS: Record<string, [any, any]> = {
      overview: [api.admin.overview, {}],
      users: [api.admin.listUsers, {}],
      audit: [api.audit.list, {}],
      staff: [api.staff.listStaff, {}],
      reports: [api.safety.listReports, {}],
      flags: [api.flags.listAdmin, {}],
    }
    const EXPECT: Record<string, string[]> = {
      super_admin: ["overview", "users", "audit", "staff", "reports", "flags"],
      admin: ["overview", "users", "audit", "staff", "reports", "flags"],
      moderator: ["users", "reports"],
      support: ["users"],
      finance: ["overview"],
      analyst: ["overview"],
    }
    for (const role of Object.keys(EXPECT)) {
      const a = await staffActor(t, role)
      const allowed: string[] = []
      for (const [name, [fn, extra]] of Object.entries(ENDPOINTS)) {
        const r = await Q(a.client, fn, { adminToken: a.token, ...extra })
        if (r !== null) allowed.push(name)
      }
      expect(allowed.sort(), role).toEqual([...EXPECT[role]].sort())
      const s = await Q(a.client, api.adminAuth.session, { adminToken: a.token })
      expect(s.role).toBe(role)
      expect(s.permissions).toContain("self.security")
    }
  })

  it("only super_admin may toggle flags; security flags are owner-only; reason required", async () => {
    const t = mk()
    await allFlags(t)
    const owner = await staffActor(t, "super_admin", "primary")
    const plainSuper = await staffActor(t, "super_admin", undefined, "plainSuper")
    const admin = await staffActor(t, "admin")
    const set = (a: any, key: string, enabled: boolean, reason = REASON) =>
      M(a.client, api.flags.setFlag, { adminToken: a.token, key, enabled, reason })
    expect(await set(admin, "blocking", false)).toMatchObject({ ok: false, error: "FORBIDDEN" })
    expect(await set(plainSuper, "admin_rbac", false)).toMatchObject({ ok: false, error: "OWNER_ONLY_FLAG" })
    expect(await set(plainSuper, "blocking", false, "short")).toMatchObject({ ok: false, error: "REASON_REQUIRED" })
    expect((await set(plainSuper, "blocking", false)).ok).toBe(true)
    expect((await set(owner, "blocking", true)).ok).toBe(true)
    const list = await Q(owner.client, api.flags.listAdmin, { adminToken: owner.token })
    expect(list.find((f: any) => f.key === "blocking").enabled).toBe(true)
  })

  it("the user list never exposes conversations, messages or full phone numbers", async () => {
    const t = mk()
    await allFlags(t)
    const sup = await staffActor(t, "support")
    const rows = await Q(sup.client, api.admin.listUsers, { adminToken: sup.token })
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(["createdAt", "id", "name", "ownerProtected", "phone", "status", "statusUntil"])
      expect(r.phone === null || r.phone.includes("•")).toBe(true)
      expect(typeof r.ownerProtected).toBe("boolean")
    }
  })
})

describe("direct calls cannot bypass 2FA", () => {
  it("every staff endpoint rejects a valid login + no/garbage admin token, and anonymous callers", async () => {
    const t = mk()
    await allFlags(t)
    const owner = await staffActor(t, "super_admin", "primary") // a real owner, real base session…
    const victim = await mkUser(t)
    const ids = await t.run(async (ctx) => ({
      report: await ctx.db.insert("reports", { reporterId: victim, reportedId: owner.id, category: "spam", status: "open", createdAt: Date.now() }),
      claim: await ctx.db.insert("ownerClaims", { userId: victim, email: BACKUP, status: "pending", createdAt: Date.now() }),
      reset: await ctx.db.insert("totpResetRequests", { userId: victim, status: "pending", createdAt: Date.now(), notBefore: Date.now() + 1 }),
    }))
    const bad = "z".repeat(64)
    const mutations: [any, any][] = [
      [api.staff.grantRole, { targetUserId: victim, role: "analyst", reason: REASON }],
      [api.staff.revokeRole, { targetUserId: victim, reason: REASON }],
      [api.accounts.setAccountStatus, { targetUserId: victim, status: "banned", reason: REASON }],
      [api.flags.setFlag, { key: "blocking", enabled: false, reason: REASON }],
      [api.safety.openReport, { reportId: ids.report }],
      [api.safety.resolveReport, { reportId: ids.report, outcome: "dismissed", reason: REASON }],
      [api.owners.decideBackupClaim, { claimId: ids.claim, approve: true, reason: REASON }],
      [api.owners.revokeBackupOwner, { targetUserId: victim, reason: REASON }],
      [api.adminAuth.reauth, { code: "123456" }],
      [api.adminAuth.regenerateRecoveryCodes, {}],
      [api.adminAuth.resetStaffTotp, { targetUserId: victim, reason: REASON }],
      [api.adminAuth.cancelOwnerReset, { requestId: ids.reset, reason: REASON }],
      [api.adminAuth.logoutEverywhere, {}],
    ]
    const queries: [any, any][] = [
      [api.admin.overview, {}], [api.admin.listUsers, {}], [api.audit.list, {}], [api.audit.verifyChain, {}],
      [api.staff.listStaff, {}], [api.safety.listReports, {}], [api.flags.listAdmin, {}],
      [api.owners.pendingClaims, {}], [api.adminAuth.pendingOwnerResets, {}], [api.adminAuth.session, {}],
    ]
    for (const token of [bad, ""]) {
      for (const [i, [fn, args]] of mutations.entries()) {
        const r = await M(owner.client, fn, { adminToken: token, ...args })
        expect(r.ok, `mutation #${i}`).toBe(false)
      }
      for (const [i, [fn, args]] of queries.entries()) {
        expect(await Q(owner.client, fn, { adminToken: token, ...args }), `query #${i}`).toBeNull()
      }
    }
    // anonymous (no login at all)
    for (const [i, [fn, args]] of mutations.entries()) {
      const r = await t.mutation(fn, { adminToken: bad, ...args })
      expect(r.ok, `anon mutation #${i}`).toBe(false)
    }
    for (const [i, [fn, args]] of queries.entries()) {
      expect(await t.query(fn, { adminToken: bad, ...args }), `anon query #${i}`).toBeNull()
    }
    // …and nothing was actually changed
    expect((await t.run((ctx) => ctx.db.get(victim)))?.accountStatus).toBeUndefined()
    expect((await t.run((ctx) => ctx.db.get(ids.claim)))?.status).toBe("pending")
    expect((await t.run((ctx) => ctx.db.get(ids.reset)))?.status).toBe("pending")
  })

  it("an enrolled-but-not-signed-in staff member (valid login, no 2FA yet) has no admin power", async () => {
    const t = mk()
    await allFlags(t)
    const a = await staffActor(t, "admin")
    const s = await newSession(t, a.id) // fresh login, never passed TOTP in this session
    expect(await Q(s.client, api.admin.overview, { adminToken: a.token })).toBeNull()
    expect(await Q(s.client, api.staff.listStaff, { adminToken: a.token })).toBeNull()
  })

  it("prelaunch no-TOTP login is limited to the primary owner and server flag", async () => {
    const t = mk()
    await allFlags(t)
    process.env.ADMIN_2FA_OPTIONAL = "true"
    const ownerId = await mkUser(t, "primary")
    await t.run((ctx) => ctx.db.insert("staffRoles", {
      userId: ownerId, role: "super_admin", ownerTier: "primary", active: true, grantedAt: Date.now(),
    }))
    const owner = await newSession(t, ownerId)
    expect(await M(owner.client, api.adminAuth.loginPrelaunchOwner)).toMatchObject({ ok: true })

    const adminId = await mkUser(t, "admin")
    await t.run((ctx) => ctx.db.insert("staffRoles", {
      userId: adminId, role: "admin", active: true, grantedAt: Date.now(),
    }))
    const admin = await newSession(t, adminId)
    expect(await M(admin.client, api.adminAuth.loginPrelaunchOwner)).toMatchObject({ ok: false, error: "FORBIDDEN" })

    delete process.env.ADMIN_2FA_OPTIONAL
    expect(await M(owner.client, api.adminAuth.loginPrelaunchOwner)).toMatchObject({ ok: false, error: "FEATURE_DISABLED" })
  })

  it("static scan: every exported function in admin modules is guarded or explicitly allow-listed", async () => {
    const SELF_SERVICE = new Set([
      "flags.list", "flags.setFlagInternal", "accounts.myAccountStatus",
      "owners.requestEmailVerification", "owners.storeCode", "owners.verifyEmail",
      "owners.claimOwnership", "owners.myStaffStatus",
      "safety.blockUser", "safety.unblockUser", "safety.myBlocks", "safety.reportUser",
      "adminAuth.status", "adminAuth.beginEnrollment", "adminAuth.confirmEnrollment",
      "adminAuth.login", "adminAuth.loginWithRecovery", "adminAuth.loginPrelaunchOwner", "adminAuth.loginAdminSession",
      "adminAuth.startOwnerReset", "adminAuth.completeOwnerReset",
    ])
    const GUARD = /(guard\(|queryGuard\(|verifyAdminSession\()/
    const files = ["admin", "adminAuth", "accounts", "audit", "flags", "owners", "safety", "staff"]
    const unguarded: string[] = []
    let checked = 0
    for (const f of files) {
      const src = (await (await import(`../../convex/${f}.ts?raw`)).default) as string
      const parts = src.split(/\nexport const /).slice(1)
      for (const p of parts) {
        const name = p.slice(0, p.indexOf(" ")).trim()
        if (!/^(mutation|query|action|internalMutation|internalQuery)\(/.test(p.slice(p.indexOf("=") + 1).trim())) continue
        checked++
        if (SELF_SERVICE.has(`${f}.${name}`)) continue
        if (!GUARD.test(p)) unguarded.push(`${f}.${name}`)
      }
    }
    expect(checked).toBeGreaterThan(30)
    expect(unguarded).toEqual([])
  })

  it("internal-only functions are declared internal (not client-callable)", async () => {
    // convex-test does not enforce visibility, so check the declarations; the
    // deployed visibility is verified separately with `convex function-spec`.
    const flags = (await import("../../convex/flags.ts?raw")).default as string
    const owners = (await import("../../convex/owners.ts?raw")).default as string
    expect(flags).toMatch(/export const setFlagInternal = internalMutation\(/)
    expect(owners).toMatch(/export const storeCode = internalMutation\(/)
  })
})

describe("dashboard data", () => {
  it("overview returns counts for roles with stats.view, nothing for others", async () => {
    const t = mk()
    await allFlags(t)
    const an = await staffActor(t, "analyst")
    const sup = await staffActor(t, "support")
    const o = await Q(an.client, api.admin.overview, { adminToken: an.token })
    expect(o.users.count).toBeGreaterThanOrEqual(2)
    expect(typeof o.openReports).toBe("number")
    expect(await Q(sup.client, api.admin.overview, { adminToken: sup.token })).toBeNull()
  })
})
