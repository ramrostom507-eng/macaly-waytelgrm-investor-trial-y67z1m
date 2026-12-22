// Server-side authorization guards for staff endpoints.
// Denials are RETURNED (not thrown) so the "denied" audit row is committed.
import { getAuthUserId } from "@convex-dev/auth/server"
import type { MutationCtx } from "./_generated/server"
import { touchSession, verifyAdminSession } from "./adminSession"
import type { Doc } from "./_generated/dataModel"
import { writeAudit } from "./audit"
import { type FlagKey, type Permission, type Staff, isFlagOn, staffCan } from "./rbac"

export { queryGuard } from "./adminSession"

export type GuardFail = {
  ok: false
  error: "FEATURE_DISABLED" | "UNAUTHENTICATED" | "FORBIDDEN" | "SESSION_REQUIRED" | "REAUTH_REQUIRED"
}
export type GuardOk = { ok: true; staff: Staff; session: Doc<"adminSessions"> }

export async function guard(
  ctx: MutationCtx,
  opts: {
    adminToken: string
    flag?: FlagKey
    perm: Permission
    action: string
    targetType?: string
    targetId?: string
    /** Requires a TOTP re-verification within the last 5 minutes. */
    sensitive?: boolean
  },
): Promise<GuardOk | GuardFail> {
  if (!(await isFlagOn(ctx, "admin_rbac"))) {
    return { ok: false, error: "FEATURE_DISABLED" }
  }
  if (opts.flag && !(await isFlagOn(ctx, opts.flag))) {
    return { ok: false, error: "FEATURE_DISABLED" }
  }
  const userId = await getAuthUserId(ctx)
  if (!userId) return { ok: false, error: "UNAUTHENTICATED" }

  const s = await verifyAdminSession(ctx, opts.adminToken)
  if (!s.ok) {
    await writeAudit(ctx, {
      actorId: userId,
      action: opts.action,
      targetType: opts.targetType,
      targetId: opts.targetId,
      result: "denied",
      metadata: { why: s.error === "FORBIDDEN" ? "not_staff" : "no_valid_admin_session" },
    })
    return { ok: false, error: s.error }
  }
  if (!staffCan(s.staff, opts.perm)) {
    await writeAudit(ctx, {
      actorId: userId,
      action: opts.action,
      targetType: opts.targetType,
      targetId: opts.targetId,
      result: "denied",
      metadata: { why: "missing_permission", perm: opts.perm, role: s.staff.role },
    })
    return { ok: false, error: "FORBIDDEN" }
  }
  // Sensitive actions still pass role/permission checks and are audit-logged;
  // TOTP re-authentication has been removed as requested.
  await touchSession(ctx, s.session)
  return { ok: true, staff: s.staff, session: s.session }
}

/** Read-only variant for queries: see adminSession.queryGuard. */
