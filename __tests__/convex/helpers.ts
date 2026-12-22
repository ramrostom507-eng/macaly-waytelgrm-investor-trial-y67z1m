// @vitest-environment edge-runtime
/// <reference types="vite/client" />
// Shared helpers for the Phase 1A/1B security tests.
import { convexTest } from "convex-test"
import { vi } from "vitest"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import { hashCode } from "../../convex/cryptoUtil"
import { base32Decode, totpAt } from "../../convex/totp"

export { api, internal, schema, hashCode }
export const modules = import.meta.glob("../../convex/**/*.*s")
export type T = ReturnType<typeof convexTest>
export const mk = () => convexTest(schema, modules)

export const REASON = "valid reason text"
export const PRIMARY = "primary.owner@example.com"
export const BACKUP = "backup.owner@example.com"
export const PRIMARY_PHONE = "+963944280644"
export const BACKUP_PHONE = "+963956395609"

export const M = (c: any, fn: any, args: any = {}): Promise<any> => c.mutation(fn, args)
export const Q = (c: any, fn: any, args: any = {}): Promise<any> => c.query(fn, args)

export function setupEnv() {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  process.env.TOTP_ENC_KEY = key
  process.env.OWNER_PRIMARY_EMAIL = PRIMARY
  process.env.OWNER_BACKUP_EMAILS = BACKUP
  process.env.OWNER_PRIMARY_PHONE = PRIMARY_PHONE
  process.env.OWNER_BACKUP_PHONES = BACKUP_PHONE
  process.env.OWNER_BOOTSTRAP_CODE = "test-owner-bootstrap-code-32-chars-min"
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-06T10:00:00Z"))
}
export function teardownEnv() {
  vi.useRealTimers()
}
export const advance = (ms: number) => vi.setSystemTime(Date.now() + ms)

let n = 0
export const mkUser = (t: T, name = "u") =>
  t.run((ctx) =>
    ctx.db.insert("users", { name: `${name}${n}`, phone: `+9639${String(++n).padStart(8, "0")}` }),
  )

export const flagOn = (t: T, key: string) =>
  t.run((ctx) => ctx.db.insert("featureFlags", { key, enabled: true, updatedAt: Date.now() }))
export const allFlags = async (t: T) => {
  for (const k of ["admin_rbac", "owner_registration", "account_status", "blocking", "reporting"]) {
    await flagOn(t, k)
  }
}

export async function newSession(t: T, userId: any) {
  const sid = await t.run((ctx) =>
    ctx.db.insert("authSessions", { userId, expirationTime: Date.now() + 7 * 86400_000 }),
  )
  return { client: t.withIdentity({ subject: `${userId}|${sid}` }), sid }
}

/** A regular (non-staff) user with a normal login session. */
export async function regular(t: T, name = "reg") {
  const id = await mkUser(t, name)
  const s = await newSession(t, id)
  return { id, client: s.client, sid: s.sid }
}

export type Actor = {
  id: any
  client: any
  sid: any
  secret: Uint8Array
  token: string
  recoveryCodes: string[]
}

/** Next valid TOTP code for this secret (advances the clock one step). */
export async function nextCode(secret: Uint8Array) {
  advance(31_000)
  return totpAt(secret, Date.now())
}

/** Creates a staff member, enrolls TOTP and signs in to the admin panel. */
export async function staffActor(
  t: T,
  role: string,
  ownerTier?: "primary" | "backup",
  name = role,
): Promise<Actor> {
  const id = await mkUser(t, name)
  await t.run((ctx) =>
    ctx.db.insert("staffRoles", { userId: id, role: role as any, ownerTier, active: true, grantedAt: Date.now() }),
  )
  const { client, sid } = await newSession(t, id)
  const b = await M(client, api.adminAuth.beginEnrollment)
  if (!b.ok) throw new Error("enroll begin failed: " + JSON.stringify(b))
  const secret = base32Decode(b.secret)
  const code = await totpAt(secret, Date.now())
  const c = await M(client, api.adminAuth.confirmEnrollment, { code })
  if (!c.ok) throw new Error("enroll confirm failed: " + JSON.stringify(c))
  return { id, client, sid, secret, token: c.token, recoveryCodes: c.recoveryCodes }
}

/** Fresh TOTP re-verification (needed for sensitive actions after 5 minutes). */
export async function reverify(a: Actor) {
  return M(a.client, api.adminAuth.reauth, { adminToken: a.token, code: await nextCode(a.secret) })
}
