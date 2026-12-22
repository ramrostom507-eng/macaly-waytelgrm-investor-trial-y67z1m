import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { errText, useAdmin } from '../ctx'

const STATUS_AR: Record<string, string> = { active: 'نشط', suspended: 'موقوف مؤقتاً', banned: 'محظور' }
const ROLES: [string, string][] = [
  ['super_admin', 'مدير أعلى'], ['admin', 'مدير'], ['moderator', 'مشرف'],
  ['support', 'دعم'], ['finance', 'مالية'], ['analyst', 'محلل'],
]
const DAY = 86_400_000

export function UsersPage() {
  const { token, can, call, askReason, notify } = useAdmin()
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  const rows = useQuery(api.admin.listUsers, { adminToken: token, search: term || undefined })
  const setStatus = useMutation(api.accounts.setAccountStatus)
  const grant = useMutation(api.staff.grantRole)
  const [role, setRole] = useState('moderator')

  const run = async (label: string, fn: (reason: string) => Promise<any>) => {
    const reason = await askReason(label)
    if (!reason) return
    const r = await call(() => fn(reason))
    r?.ok ? notify('تم التنفيذ') : notify(errText(r?.error), 'err')
  }

  if (rows === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (rows === null) return <p className="p-4 text-sm">غير مصرّح.</p>

  return (
    <div className="space-y-3 pt-2">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()) }}>
        <Input placeholder="بحث بالاسم أو رقم الهاتف كاملاً" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit" variant="outline">بحث</Button>
      </form>
      <p className="text-xs text-muted-foreground">تُعرض بيانات الحساب فقط — لا محادثات ولا رسائل، والأرقام مخفية جزئياً.</p>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>الاسم</TableHead><TableHead>الهاتف</TableHead><TableHead>الحالة</TableHead><TableHead>إجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((u) => (
              <TableRow key={u.id}>
                <TableCell>{u.name ?? '—'}</TableCell>
                <TableCell dir="ltr" className="text-right">{u.phone ?? '—'}</TableCell>
                <TableCell>
                  <Badge variant={u.status === 'active' ? 'secondary' : 'destructive'}>{STATUS_AR[u.status]}</Badge>
                  {u.statusUntil && <div className="text-xs text-muted-foreground">حتى {new Date(u.statusUntil).toLocaleDateString('ar')}</div>}
                </TableCell>
                <TableCell className="space-x-1 space-x-reverse whitespace-nowrap">
                  {u.ownerProtected ? (
                    <Badge variant="secondary">المالك — محمي</Badge>
                  ) : <>
                  {can('users.suspend') && u.status === 'active' && (
                    <Button size="xs" variant="outline" onClick={() => run('إيقاف مؤقت (7 أيام)', (reason) => setStatus({ adminToken: token, targetUserId: u.id, status: 'suspended', until: Date.now() + 7 * DAY, reason }))}>إيقاف 7 أيام</Button>
                  )}
                  {can('users.ban') && u.status !== 'banned' && (
                    <Button size="xs" variant="destructive" onClick={() => run('حظر دائم', (reason) => setStatus({ adminToken: token, targetUserId: u.id, status: 'banned', reason }))}>حظر</Button>
                  )}
                  {can('users.reinstate') && u.status !== 'active' && (
                    <Button size="xs" variant="outline" onClick={() => run('إعادة تفعيل الحساب', (reason) => setStatus({ adminToken: token, targetUserId: u.id, status: 'active', reason }))}>إعادة تفعيل</Button>
                  )}
                  {can('staff.manage') && (
                    <span className="inline-flex gap-1">
                      <NativeSelect value={role} onChange={(e) => setRole(e.target.value)} className="h-6 w-24 text-xs">
                        {ROLES.map(([v, l]) => <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>)}
                      </NativeSelect>
                      <Button size="xs" onClick={() => run(`منح دور «${ROLES.find((r) => r[0] === role)?.[1]}»`, (reason) => grant({ adminToken: token, targetUserId: u.id, role: role as any, reason }))}>منح</Button>
                    </span>
                  )}
                  </>}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">لا نتائج</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
