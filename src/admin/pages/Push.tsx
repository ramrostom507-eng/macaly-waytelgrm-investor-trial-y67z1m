import { useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useAdmin } from '../ctx'

const Dot = ({ ok }: { ok: boolean }) => (
  <span className={`inline-block size-2.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-destructive'}`} />
)

const CODE_AR: Record<string, string> = {
  VAPID_NOT_CONFIGURED: 'مفاتيح VAPID غير مضبوطة على الخادم',
  FCM_NOT_CONFIGURED: 'حساب خدمة Firebase غير مضبوط',
  FCM_AUTH_401: 'Firebase رفض بيانات الاعتماد (401)',
  FCM_AUTH_403: 'Firebase رفض الصلاحية (403)',
  UNREGISTERED: 'جهاز لم يعد مسجّلاً (يُعطَّل تلقائياً)',
  INVALID_TOKEN: 'رمز جهاز غير صالح',
  ENDPOINT_NOT_ALLOWED: 'عنوان إشعار غير مسموح (حماية)',
  EXPIRED: 'انتهت صلاحية الإشعار قبل إرساله',
  CALL_ENDED: 'انتهت المكالمة قبل الإشعار',
  MESSAGE_DELETED: 'حُذفت الرسالة قبل الإشعار',
  DEVICE_OFF: 'الجهاز معطّل',
  NETWORK: 'تعذّر الاتصال بخدمة الإشعارات',
  HTTP_429: 'تجاوز حد الطلبات (429)',
}
const describe = (c: string) => CODE_AR[c] ?? c

export function PushPage() {
  const { token } = useAdmin()
  const s = useQuery(api.pushAdmin.status, { adminToken: token })
  if (s === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (s === null) return <p className="p-4 text-sm">غير مصرّح.</p>
  const p = s.last24h.byProvider
  return (
    <div className="space-y-3 pt-2">
      <Card>
        <CardHeader><CardTitle className="text-base">الإعداد</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          <div><Dot ok={s.enabled} /> الميزة {s.enabled ? 'مفعّلة' : 'معطّلة (مفتاح push_notifications)'}</div>
          <div><Dot ok={s.config.vapid} /> مفاتيح VAPID (الويب) {s.config.vapid ? 'مضبوطة' : 'غير مضبوطة'}</div>
          <div><Dot ok={s.config.fcm} /> Firebase (Android وiPhone) {s.config.fcm ? 'مضبوط' : 'غير مضبوط'}</div>
          <p className="pt-1 text-xs text-muted-foreground">المفاتيح تُضبط على الخادم فقط؛ لا تظهر هنا ولا عناوين الأجهزة.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">الأجهزة المسجّلة</CardTitle></CardHeader>
        <CardContent className="flex flex-wrap gap-4 text-sm">
          <span>ويب: <b>{s.devices.web}</b></span>
          <span>Android: <b>{s.devices.android}</b></span>
          <span>iPhone: <b>{s.devices.ios}</b></span>
          <span className="text-muted-foreground">معطّلة: {s.devices.inactive}</span>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">آخر 24 ساعة</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div>
            الإجمالي: <b>{s.last24h.total}</b> · نجح: <b>{s.last24h.sent}</b>
            {s.last24h.successRate !== null && <> · نسبة النجاح: <b>{s.last24h.successRate}%</b></>}
          </div>
          <div className="text-muted-foreground">
            Web: نجح {p.webpush.sent} / فشل {p.webpush.failed} / منتهٍ {p.webpush.gone} / بالانتظار {p.webpush.queued}
          </div>
          <div className="text-muted-foreground">
            FCM: نجح {p.fcm.sent} / فشل {p.fcm.failed} / منتهٍ {p.fcm.gone} / بالانتظار {p.fcm.queued}
          </div>
          {s.queuedAgeSeconds !== null && s.queuedAgeSeconds > 120 && (
            <p className="text-destructive">⚠ أقدم إشعار منتظر عمره {s.queuedAgeSeconds} ثانية.</p>
          )}
          {s.topErrors.length > 0 && (
            <ul className="list-disc ps-5">{s.topErrors.map((e) => <li key={e.code}>{describe(e.code)} — {e.count}</li>)}</ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
