import { useMutation, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { errText, useAdmin } from '../ctx'

const FLAG_AR: Record<string, [string, string]> = {
  owner_registration: ['تسجيل المالكين', 'يسمح بتوثيق بريد المالك وتسجيله (تفعيله أول خطوة لإنشاء المالك الرئيسي).'],
  admin_rbac: ['لوحة الإدارة والصلاحيات', 'المفتاح الرئيسي: بدونه لا يعمل أي إجراء إداري ولا يمكن إنشاء جلسة إدارية.'],
  account_status: ['تعليق وحظر الحسابات', 'تفعيل إجراءات الإيقاف المؤقت والحظر وإعادة التفعيل من اللوحة.'],
  blocking: ['حظر المستخدمين لبعضهم', 'يسمح للمستخدم بحظر مستخدم آخر.'],
  reporting: ['الإبلاغ عن المستخدمين', 'يسمح بالإبلاغ ومراجعة البلاغات.'],
  phone_verification: ['توثيق الهاتف عبر SMS', 'يسمح بطلب رمز التحقق وإدخاله (يحتاج مزوّد SMS مضبوطاً).'],
  require_phone_verification: ['إلزام توثيق الهاتف', 'يمنع غير الموثّقين من بدء المحادثات وإرسال الرسائل. فعّله فقط بعد نجاح التوثيق عملياً.'],
  push_notifications: ['الإشعارات الفورية', 'يفعّل تسجيل الأجهزة وإرسال إشعارات الرسائل والمكالمات (يحتاج مفاتيح VAPID/Firebase).'],
}

export function FlagsPage() {
  const { token, call, askReason, notify } = useAdmin()
  const flags = useQuery(api.flags.listAdmin, { adminToken: token })
  const setFlag = useMutation(api.flags.setFlag)

  if (flags === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ التحميل…</p>
  if (flags === null) return <p className="p-4 text-sm">غير مصرّح.</p>

  const toggle = async (key: string, enabled: boolean) => {
    const label = FLAG_AR[key]?.[0] ?? key
    const reason = await askReason(`${enabled ? 'تفعيل' : 'تعطيل'}: ${label}`, 'تغيير المفاتيح يؤثر على التطبيق كله. اكتب السبب (10 أحرف على الأقل).')
    if (!reason) return
    const r = await call(() => setFlag({ adminToken: token, key: key as any, enabled, reason }))
    r?.ok ? notify('تم تغيير المفتاح') : notify(errText(r?.error), 'err')
  }

  return (
    <div className="space-y-2 pt-2">
      <p className="text-xs text-muted-foreground">كل المزايا الجديدة معطّلة افتراضياً. التغيير يتطلب سبباً وإعادة تحقق، ويُسجَّل في التدقيق. مفاتيح الأمان الأساسية يغيّرها المالك فقط (يفرض الخادم ذلك).</p>
      {flags.map((f) => (
        <div key={f.key} className="flex items-center justify-between gap-3 rounded-lg border p-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-medium">
              {FLAG_AR[f.key]?.[0] ?? f.key}
              {f.ownerOnly && <Badge variant="secondary">للمالك</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">{FLAG_AR[f.key]?.[1]}</p>
            <p dir="ltr" className="text-left font-mono text-[11px] text-muted-foreground">
              {f.key}{f.updatedAt ? ` · ${new Date(f.updatedAt).toLocaleString('ar')}` : ''}
            </p>
          </div>
          <Switch checked={f.enabled} onCheckedChange={(v) => toggle(f.key, v)} />
        </div>
      ))}
    </div>
  )
}
