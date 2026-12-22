import { useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAdmin } from '../ctx'

const fmt = (c: { count: number; capped: boolean }) => `${c.count.toLocaleString('ar')}${c.capped ? '+' : ''}`

export function OverviewPage() {
  const { token } = useAdmin()
  const o = useQuery(api.admin.overview, { adminToken: token })
  if (o === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (o === null) return <p className="p-4 text-sm">غير مصرّح.</p>
  const cards: [string, string][] = [
    ['المستخدمون', fmt(o.users)],
    ['المحادثات', fmt(o.conversations)],
    ['الرسائل', fmt(o.messages)],
    ['المكالمات', fmt(o.calls)],
    ['بلاغات مفتوحة', String(o.openReports)],
    ['أعضاء الإدارة', String(o.staffCount)],
    ['عمليات التدقيق (24 س)', String(o.auditLast24h)],
    ['محاولات مرفوضة (24 س)', String(o.deniedLast24h)],
  ]
  return (
    <div className="grid grid-cols-2 gap-3 pt-2 md:grid-cols-4">
      {cards.map(([label, value]) => (
        <Card key={label}>
          <CardHeader className="pb-1"><CardTitle className="text-sm font-normal text-muted-foreground">{label}</CardTitle></CardHeader>
          <CardContent className="text-2xl font-bold">{value}</CardContent>
        </Card>
      ))}
    </div>
  )
}
