import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { errText, useAdmin } from '../ctx'

const CAT_AR: Record<string, string> = {
  spam: 'إزعاج', harassment: 'مضايقة', scam: 'احتيال', inappropriate: 'محتوى غير لائق',
  impersonation: 'انتحال', other: 'أخرى',
}
const ST_AR: Record<string, string> = { open: 'مفتوح', reviewing: 'قيد المراجعة', resolved: 'تمت المعالجة', dismissed: 'مرفوض' }

export function ReportsPage() {
  const { token, can, call, askReason, notify } = useAdmin()
  const [status, setStatus] = useState<'open' | 'reviewing' | 'resolved' | 'dismissed'>('open')
  const rows = useQuery(api.safety.listReports, { adminToken: token, status })
  const open = useMutation(api.safety.openReport)
  const resolve = useMutation(api.safety.resolveReport)
  const [view, setView] = useState<any>(null)

  if (rows === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (rows === null) return <p className="p-4 text-sm">غير مصرّح، أو أن ميزة البلاغات معطّلة.</p>

  const finish = async (id: any, outcome: 'resolved' | 'dismissed') => {
    const reason = await askReason(outcome === 'resolved' ? 'إغلاق البلاغ كمعالَج' : 'رفض البلاغ')
    if (!reason) return
    const r = await call(() => resolve({ adminToken: token, reportId: id, outcome, reason }))
    r?.ok ? (notify('تم'), setView(null)) : notify(errText(r?.error), 'err')
  }

  return (
    <div className="space-y-3 pt-2">
      <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as any)} className="w-48">
        {Object.entries(ST_AR).map(([v, l]) => <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>)}
      </NativeSelect>
      <p className="text-xs text-muted-foreground">يُعرض فقط مقتطف الرسالة التي أبلغ عنها العضو. فتح المقتطف يُسجَّل في سجل التدقيق.</p>
      <Table>
        <TableHeader><TableRow><TableHead>النوع</TableHead><TableHead>التاريخ</TableHead><TableHead>مقتطف</TableHead><TableHead /></TableRow></TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell>{CAT_AR[r.category]}</TableCell>
              <TableCell>{new Date(r.createdAt).toLocaleString('ar')}</TableCell>
              <TableCell>{r.hasSnapshot ? <Badge variant="secondary">نعم</Badge> : '—'}</TableCell>
              <TableCell>
                <Button size="xs" variant="outline" onClick={async () => {
                  const res = await call(() => open({ adminToken: token, reportId: r.id }))
                  res?.ok ? setView(res.report) : notify(errText(res?.error), 'err')
                }}>فتح</Button>
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">لا بلاغات</TableCell></TableRow>}
        </TableBody>
      </Table>

      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>بلاغ — {view && CAT_AR[view.category]}</DialogTitle></DialogHeader>
          {view && (
            <div className="space-y-3 text-sm">
              <div>الحالة: {ST_AR[view.status]}</div>
              {view.details && <div>تفاصيل المُبلِّغ: {view.details}</div>}
              {view.snapshot
                ? <div className="rounded-md bg-muted p-3"><div className="mb-1 text-xs text-muted-foreground">{new Date(view.snapshot.sentAt).toLocaleString('ar')} — {view.snapshot.kind}</div>{view.snapshot.text ?? '(مرفق بلا نص)'}</div>
                : <div className="text-muted-foreground">لا يوجد مقتطف رسالة.</div>}
              {can('reports.review') && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => finish(view.id, 'resolved')}>تمت المعالجة</Button>
                  <Button size="sm" variant="outline" onClick={() => finish(view.id, 'dismissed')}>رفض البلاغ</Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
