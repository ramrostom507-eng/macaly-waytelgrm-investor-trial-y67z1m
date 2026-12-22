import { useMutation, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { errText, useAdmin } from '../ctx'

const PROVIDER_AR: Record<string, string> = {
  auto: 'تلقائي (WATEEL إن كان مفعّلاً وإلا النموذج الاحتياطي)',
  wateel: 'WATEEL TRANSLATE فقط',
  llm: 'نموذج المنصة الاحتياطي فقط',
}

export function describeCode(code: string): string {
  if (code.startsWith('MISSING_ENV:')) return `إعداد ناقص على الخادم: ${code.slice(12)}`
  const map: Record<string, string> = {
    CREDITS: 'رصيد خدمة الذكاء الاصطناعي منتهٍ',
    HTTP_401: 'المفتاح مرفوض (401)',
    HTTP_403: 'المفتاح غير مصرّح (403)',
    HTTP_429: 'تجاوز حد الطلبات (429)',
    WATEEL_NOT_ENABLED: 'WATEEL TRANSLATE غير مفعّل على الخادم',
    WATEEL_TRANSLATE_HTTP_401: 'مفتاح WATEEL مرفوض (401)',
    WATEEL_TRANSLATE_HTTP_403: 'مفتاح WATEEL غير مصرّح (403)',
    WATEEL_TRANSLATE_HTTP_429: 'WATEEL: تجاوز حد الطلبات',
    BAD_RESPONSE: 'ردّ غير مفهوم من النموذج',
    EMPTY_RESULT: 'ترجمة فارغة',
    NETWORK: 'تعذّر الاتصال بالشبكة',
    TIMEOUT: 'انتهت مهلة الطلب',
    NO_TEXT: 'الرسالة لا تحتوي نصاً',
    UNKNOWN: 'سبب غير معروف',
  }
  return map[code] ?? code
}

const Dot = ({ ok }: { ok: boolean }) => (
  <span className={`inline-block size-2.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-destructive'}`} />
)

export function TranslationPage() {
  const { token, call, askReason, notify } = useAdmin()
  const s = useQuery(api.translationAdmin.status, { adminToken: token })
  const setProvider = useMutation(api.translationAdmin.setProvider)
  const requestTest = useMutation(api.translationAdmin.requestTest)

  if (s === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (s === null) return <p className="p-4 text-sm">غير مصرّح.</p>

  const change = async (provider: 'auto' | 'wateel' | 'llm') => {
    const reason = await askReason('تغيير مزوّد الترجمة', 'التغيير يؤثر على كل الترجمات الجديدة. اكتب السبب.')
    if (!reason) return
    const r = await call(() => setProvider({ adminToken: token, provider, reason }))
    r?.ok ? notify('تم حفظ المزوّد') : notify(errText(r?.error), 'err')
  }

  const test = async () => {
    const r = await call(() => requestTest({ adminToken: token }))
    if (r?.ok) notify('بدأ اختبار الترجمة، تظهر النتيجة بعد لحظات')
    else notify(r?.error === 'TOO_SOON' ? 'انتظر 30 ثانية بين الاختبارات' : errText(r?.error), 'err')
  }

  const total = s.done + s.failed + s.pending
  return (
    <div className="space-y-3 pt-2">
      <Card>
        <CardHeader><CardTitle className="text-base">المزوّد</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <NativeSelect value={s.preference} onChange={(e) => change(e.target.value as any)}>
            {Object.entries(PROVIDER_AR).map(([v, l]) => <NativeSelectOption key={v} value={v}>{l}</NativeSelectOption>)}
          </NativeSelect>
          <div>المزوّد الفعّال حالياً: <Badge>{s.activeProvider === 'wateel' ? 'WATEEL TRANSLATE' : 'نموذج المنصة'}</Badge></div>
          <ul className="space-y-1">
            <li><Dot ok={s.config.llm} /> إعدادات النموذج الاحتياطي {s.config.llm ? 'مكتملة' : 'ناقصة'}</li>
            <li><Dot ok={s.config.wateelEnabled} /> WATEEL TRANSLATE {s.config.wateelEnabled ? 'مفعّل' : 'غير مفعّل'}</li>
            <li><Dot ok={s.config.wateelConfigured} /> رابط ومفتاح WATEEL {s.config.wateelConfigured ? 'مضبوطان' : 'غير مضبوطين'}</li>
          </ul>
          <p className="text-xs text-muted-foreground">المفاتيح تُضبط على الخادم فقط ولا تظهر هنا أبداً. تُعرض حالة الإعداد فقط.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">اختبار حقيقي</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p className="text-muted-foreground">يترجم جملة إنجليزية إلى العربية عبر المزوّد الفعّال (يستهلك طلباً واحداً).</p>
          <Button variant="outline" onClick={test}>تشغيل الاختبار</Button>
          {s.lastTest ? (
            <div className="flex flex-wrap items-center gap-2">
              <Dot ok={s.lastTest.ok} />
              <span>{s.lastTest.ok ? 'نجح' : `فشل: ${describeCode(s.lastTest.errorCode ?? 'UNKNOWN')}`}</span>
              <span className="text-muted-foreground">· {s.lastTest.provider} · {s.lastTest.ms}ms · {new Date(s.lastTest.at).toLocaleString('ar')}</span>
            </div>
          ) : <p className="text-muted-foreground">لم يُشغَّل اختبار بعد.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">آخر {total} ترجمة</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex gap-3">
            <span>ناجحة: <b>{s.done}</b></span><span>فاشلة: <b>{s.failed}</b></span><span>قيد التنفيذ: <b>{s.pending}</b></span>
          </div>
          {s.topErrors.length > 0 && (
            <ul className="list-disc ps-5">
              {s.topErrors.map((e) => <li key={e.code}>{describeCode(e.code)} — {e.count}</li>)}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
