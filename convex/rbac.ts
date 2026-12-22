// RBAC core: roles, permission matrix, staff lookup, feature-flag helper.
// Plain helpers only (no registered Convex functions in this file).
import { getAuthUserId } from "@convex-dev/auth/server"
import type { QueryCtx } from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"

export const ROLES = [
  "super_admin",
  "admin",
  "moderator",
  "support",
  "finance",
  "analyst",
] as const
export type Role = (typeof ROLES)[number]

/** Every flag is OFF unless a row enables it. */
export const FLAG_KEYS = [
  "owner_registration",
  "admin_rbac",
  "account_status",
  "blocking",
  "reporting",
  "phone_verification",
  "require_phone_verification",
  "push_notifications",
] as const
export type FlagKey = (typeof FLAG_KEYS)[number]

export type Permission =
  | "staff.view"
  | "staff.manage"
  | "users.view"
  | "users.suspend"
  | "users.ban"
  | "users.reinstate"
  | "reports.view"
  | "reports.review"
  | "audit.view"
  | "flags.manage"
  | "stats.view"
  | "finance.view"
  | "sms.manage"
  | "settings.manage"
  | "self.security"

const ALL: Permission[] = [
  "staff.view", "staff.manage", "users.view", "users.suspend", "users.ban",
  "users.reinstate", "reports.view", "reports.review", "audit.view",
  "flags.manage", "stats.view", "finance.view", "sms.manage", "settings.manage", "self.security",
]

const MATRIX: Record<Role, readonly Permission[]> = {
  super_admin: ALL,
  admin: [
    "staff.view", "staff.manage", "users.view", "users.suspend", "users.ban",
    "users.reinstate", "reports.view", "reports.review", "audit.view",
    "stats.view", "settings.manage", "self.security",
  ],
  moderator: ["users.view", "users.suspend", "reports.view", "reports.review", "self.security"],
  support: ["users.view", "self.security"],
  finance: ["finance.view", "stats.view", "self.security"],
  analyst: ["stats.view", "self.security"],
}

/** Higher number = more authority. Owners sit above plain super_admins. */
const ROLE_RANK: Record<Role, number> = {
  analyst: 1,
  support: 1,
  finance: 1,
  moderator: 2,
  admin: 3,
  super_admin: 4,
}
export const BACKUP_OWNER_RANK = 5
export const PRIMARY_OWNER_RANK = 6

export function roleRank(role: Role): number {
  return ROLE_RANK[role]
}

export type Staff = {
  userId: Id<"users">
  role: Role
  ownerTier?: "primary" | "backup"
  rank: number
}

export function staffRank(rec: Pick<Doc<"staffRoles">, "role" | "ownerTier">): number {
  if (rec.ownerTier === "primary") return PRIMARY_OWNER_RANK
  if (rec.ownerTier === "backup") return BACKUP_OWNER_RANK
  return ROLE_RANK[rec.role]
}

export function roleCan(role: Role, perm: Permission): boolean {
  return MATRIX[role].includes(perm)
}

/** Backend source of truth for what a role may do (the UI only reads this). */
export function permissionsOf(role: Role): readonly Permission[] {
  return MATRIX[role]
}

export function isAccountActive(
  user: Pick<Doc<"users">, "accountStatus" | "statusUntil"> & { deletedAt?: number },
  now = Date.now(),
): boolean {
  if (user.deletedAt !== undefined) return false
  const s = user.accountStatus ?? "active"
  if (s === "active") return true
  if (s === "suspended" && user.statusUntil !== undefined && user.statusUntil <= now) {
    return true
  }
  return false
}

export function validReason(reason: string | undefined): boolean {
  return typeof reason === "string" && reason.trim().length >= 10
}

export async function isFlagOn(ctx: QueryCtx, key: FlagKey): Promise<boolean> {
  const row = await ctx.db
    .query("featureFlags")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique()
  return row?.enabled === true
}

/**
 * The signed-in user as staff, or null. A suspended/banned account never
 * counts as staff.
 */
export async function getStaff(ctx: QueryCtx): Promise<Staff | null> {
  const userId = await getAuthUserId(ctx)
  if (!userId) return null
  const user = await ctx.db.get(userId)
  if (!user || !isAccountActive(user)) return null
  const rec = await ctx.db
    .query("staffRoles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique()
  if (!rec || !rec.active) return null
  return { userId, role: rec.role, ownerTier: rec.ownerTier, rank: staffRank(rec) }
}

export function staffCan(staff: Staff, perm: Permission): boolean {
  return roleCan(staff.role, perm)
}
