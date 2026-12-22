import { useConvex, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAdmin } from '../ctx'

const ACTIONS: [string, string][] = [
  ['', 'كل العمليات'],
  ['admin.login', 'دخول إداري'],
  ['admin.lockout', 'قفل الدخول'],
  ['admin.reauth', 'إعادة التحقق'],
  ['staff.grant', 'منح دور'],
  ['staff.revoke', 'سحب دور'],
  ['account.ban', 'حظر'],
  ['account.suspend', 'إيقاف مؤقت'],
  ['account.reinstate', 'إعادة تفعيل'],
  ['flag.set', 'تغيير مفتاح'],
  ['report.view_snapshot', 'فتح مقتطف بلاغ'],
  ['owner.claim', 'تسجيل مالك'],
  ['admin.totp_reset_staff', 'إعادة ضبط 2FA'],
]

export function AuditPage() {
  const { token, session } = useAdmin()
  const convex = useConvex()
  const [action, setAction] = useState('')
  const rows = useQuery(api.audit.list, { adminToken: token, limit: 100, action: action || undefined })
  const [chain, setChain] = useState<string>('')

  if (rows === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (rows === null) return <p className="p-4 text-sm">غير مصرّح.</p>

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect value={action} onChange={(e) => setAction(e.target.value)} className="w-52">
          {ACTIONS.map(([v, l]) => <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>)}
        </NativeSelect>
        {session.role === 'super_admin' && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const r: any = await convex.query(api.audit.verifyChain, { adminToken: token })
              setChain(!r ? 'غير مصرّح' : r.ok ? `سلسلة السجل سليمة (${r.checked} سجل)` : '⚠️ تم اكتشاف عبث في السجل')
            }}
          >
            فحص سلامة السجل
          </Button>
        )}
        {chain && <span className="text-sm">{chain}</span>}
      </div>
      <p className="text-xs text-muted-foreground">السجل للقراءة فقط؛ لا توجد أي وظيفة لتعديله أو حذفه، ومسلسل بالتجزئة لكشف العبث.</p>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow><TableHead>الوقت</TableHead><TableHead>العملية</TableHead><TableHead>المنفّذ</TableHead><TableHead>الهدف</TableHead><TableHead>النتيجة</TableHead><TableHead>السبب</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap">{new Date(r.createdAt).toLocaleString('ar')}</TableCell>
                <TableCell dir="ltr" className="text-right font-mono text-xs">{r.action}</TableCell>
                <TableCell dir="ltr" className="text-right font-mono text-xs">{r.actorId ? String(r.actorId).slice(-6) : 'نظام'}</TableCell>
                <TableCell dir="ltr" className="text-right font-mono text-xs">{r.targetId ? String(r.targetId).slice(-6) : '—'}</TableCell>
                <TableCell><Badge variant={r.result === 'success' ? 'secondary' : 'destructive'}>{r.result === 'success' ? 'نجاح' : r.result === 'denied' ? 'مرفوض' : 'خطأ'}</Badge></TableCell>
                <TableCell className="max-w-48 truncate" title={r.reason ?? ''}>{r.reason ?? '—'}</TableCell>
              </TableRow>
            ))}
            {rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">لا سجلات</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
