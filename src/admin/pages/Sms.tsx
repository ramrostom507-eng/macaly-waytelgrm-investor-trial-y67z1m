import { useMutation, useQuery } from 'convex/react'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { errText, useAdmin } from '../ctx'

const Dot = ({ ok }: { ok: boolean }) => (
  <span className={`inline-block size-2.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} />
)

export function SmsPage() {
  const { token, call, askReason, notify } = useAdmin()
  const s = useQuery(api.otpAdmin.status, { adminToken: token })
  const save = useMutation(api.otpAdmin.setSettings)
  const [order, setOrder] = useState('')
  const [cap, setCap] = useState('')
  const [blocked, setBlocked] = useState('')

  useEffect(() => {
    if (s) {
      setOrder(s.order.join(', '))
      setCap(String(s.dailyCapPerCountry))
      setBlocked(s.blockedCountries.join(', '))
    }
  }, [s?.order.join(','), s?.dailyCapPerCountry, s?.blockedCountries.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  if (s === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (s === null) return <p className="p-4 text-sm">غير مصرّح (للمالك فقط).</p>

  const submit = async () => {
    const reason = await askReason('تغيير إعدادات رسائل SMS', 'يؤثر على تكلفة الرسائل وعلى من يستطيع التوثيق.')
    if (!reason) return
    const r = await call(() =>
      save({
        adminToken: token,
        providers: order.split(',').map((x) => x.trim()).filter(Boolean),
        dailyCapPerCountry: Number(cap),
        blockedCountries: blocked.split(',').map((x) => x.trim()).filter(Boolean),
        reason,
      }),
    )
    r?.ok ? notify('تم حفظ الإعدادات') : notify(errText(r?.error), 'err')
  }

  return (
    <div className="space-y-3 pt-2">
      <Card>
        <CardHeader><CardTitle className="text-base">المزوّدون</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ul className="space-y-1">
            {s.providers.map((p) => (
              <li key={p.name}><Dot ok={p.configured} /> <span dir="ltr">{p.name}</span> — {p.configured ? 'مضبوط' : 'غير مضبوط على الخادم'}</li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            المفاتيح تُضبط على الخادم فقط ولا تظهر هنا. المزوّدون المسمّون مبنيون وفق وثائقهم العامة ولم يُجرَّبوا بحساب حي بعد: جرّب كل واحد برقم حقيقي قبل الاعتماد عليه.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">التوجيه والميزانية</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <label className="block">ترتيب المزوّدين (الأول أساسي، والباقي احتياطي)
            <Input dir="ltr" value={order} onChange={(e) => setOrder(e.target.value)} placeholder="infobip, vonage, http" />
          </label>
          <label className="block">الحد اليومي للرسائل لكل دولة
            <Input dir="ltr" inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ''))} />
          </label>
          <label className="block">دول محظورة (رمز من حرفين، مفصولة بفواصل)
            <Input dir="ltr" value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder="XX, YY" />
          </label>
          <Button onClick={submit}>حفظ</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">آخر 24 ساعة حسب الدولة</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <Table>
            <TableHeader><TableRow><TableHead>الدولة</TableHead><TableHead>طُلبت</TableHead><TableHead>أُرسلت</TableHead><TableHead>فشلت</TableHead><TableHead>وُثّقت</TableHead></TableRow></TableHeader>
            <TableBody>
              {s.last24h.map((c) => (
                <TableRow key={c.country}><TableCell dir="ltr">{c.country}</TableCell><TableCell>{c.requested}</TableCell><TableCell>{c.sent}</TableCell><TableCell>{c.failed}</TableCell><TableCell>{c.verified}</TableCell></TableRow>
              ))}
              {s.last24h.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">لا نشاط</TableCell></TableRow>}
            </TableBody>
          </Table>
          {s.topErrors.length > 0 && (
            <ul className="list-disc ps-5">{s.topErrors.map((e) => <li key={e.code} dir="ltr" className="text-right">{e.code} — {e.count}</li>)}</ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
