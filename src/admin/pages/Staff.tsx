import { useMutation, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { roleName } from '../AdminApp'
import { errText, useAdmin } from '../ctx'

export function StaffPage() {
  const { token, can, isOwner, isPrimary, session, call, askReason, notify } = useAdmin()
  const staff = useQuery(api.staff.listStaff, { adminToken: token })
  const claims = useQuery(api.owners.pendingClaims, isPrimary ? { adminToken: token } : 'skip')
  const resets = useQuery(api.adminAuth.pendingOwnerResets, isOwner ? { adminToken: token } : 'skip')

  const revoke = useMutation(api.staff.revokeRole)
  const reset2fa = useMutation(api.adminAuth.resetStaffTotp)
  const revokeBackup = useMutation(api.owners.revokeBackupOwner)
  const decide = useMutation(api.owners.decideBackupClaim)
  const cancelReset = useMutation(api.adminAuth.cancelOwnerReset)

  const act = async (title: string, fn: (reason: string) => Promise<any>) => {
    const reason = await askReason(title)
    if (!reason) return
    const r = await call(() => fn(reason))
    r?.ok ? notify('تم التنفيذ') : notify(errText(r?.error), 'err')
  }

  if (staff === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (staff === null) return <p className="p-4 text-sm">غير مصرّح.</p>

  return (
    <div className="space-y-4 pt-2">
      <Table>
        <TableHeader>
          <TableRow><TableHead>الاسم</TableHead><TableHead>الدور</TableHead><TableHead>الصفة</TableHead><TableHead>إجراءات</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {staff.map((s) => {
            const me = s.userId === session.userId
            return (
              <TableRow key={s.userId}>
                <TableCell>{s.name ?? String(s.userId).slice(-6)}{me && ' (أنت)'}</TableCell>
                <TableCell><Badge>{roleName(s.role)}</Badge></TableCell>
                <TableCell>{s.ownerTier ? <Badge variant="secondary">🔒 {s.ownerTier === 'primary' ? 'مالك رئيسي' : 'مالك احتياطي'}</Badge> : '—'}</TableCell>
                <TableCell className="space-x-1 space-x-reverse whitespace-nowrap">
                  {!me && can('staff.manage') && s.ownerTier !== 'primary' && (
                    <Button size="xs" variant="outline" onClick={() => act('إعادة ضبط المصادقة الثنائية لهذا العضو', (reason) => reset2fa({ adminToken: token, targetUserId: s.userId, reason }))}>إعادة ضبط 2FA</Button>
                  )}
                  {!me && can('staff.manage') && !s.ownerTier && (
                    <Button size="xs" variant="destructive" onClick={() => act('سحب الصلاحيات الإدارية', (reason) => revoke({ adminToken: token, targetUserId: s.userId, reason }))}>سحب الدور</Button>
                  )}
                  {isPrimary && s.ownerTier === 'backup' && (
                    <Button size="xs" variant="destructive" onClick={() => act('سحب صفة المالك الاحتياطي', (reason) => revokeBackup({ adminToken: token, targetUserId: s.userId, reason }))}>سحب الملكية الاحتياطية</Button>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        المالك الرئيسي لا يمكن سحبه أو خفضه أو إيقافه من أي حساب. منح الأدوار يتم من صفحة المستخدمين، وما تراه هنا يحدده الخادم.
      </p>

      {isPrimary && (
        <Card>
          <CardHeader><CardTitle className="text-base">طلبات المالك الاحتياطي</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {claims?.length === 0 && <p className="text-sm text-muted-foreground">لا طلبات.</p>}
            {claims?.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-md border p-2 text-sm">
                <span>طلب بتاريخ {new Date(c.createdAt).toLocaleString('ar')}</span>
                <span className="space-x-1 space-x-reverse">
                  <Button size="xs" onClick={() => act('الموافقة على مالك احتياطي', (reason) => decide({ adminToken: token, claimId: c.id, approve: true, reason }))}>موافقة</Button>
                  <Button size="xs" variant="outline" onClick={() => act('رفض طلب المالك الاحتياطي', (reason) => decide({ adminToken: token, claimId: c.id, approve: false, reason }))}>رفض</Button>
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {isOwner && (
        <Card>
          <CardHeader><CardTitle className="text-base">طلبات استعادة مصادقة المالكين (24 ساعة)</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {resets?.length === 0 && <p className="text-sm text-muted-foreground">لا طلبات معلّقة.</p>}
            {resets?.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-md border p-2 text-sm">
                <span>تبدأ الصلاحية بعد {new Date(r.notBefore).toLocaleString('ar')}</span>
                {r.userId !== session.userId
                  ? <Button size="xs" variant="destructive" onClick={() => act('إلغاء طلب الاستعادة (اشتباه)', (reason) => cancelReset({ adminToken: token, requestId: r.id, reason }))}>إلغاء الطلب</Button>
                  : <span className="text-muted-foreground">طلبك أنت</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
