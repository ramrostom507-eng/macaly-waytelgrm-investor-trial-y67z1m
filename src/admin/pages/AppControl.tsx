import { useEffect, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useAdmin, errText } from '../ctx'

export function AppControlPage() {
  const { token, call, askReason, notify, isPrimary } = useAdmin()
  const status = useQuery(api.appControl.adminStatus, { adminToken: token })
  const setPaused = useMutation(api.appControl.setPaused)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (status) setMessage(status.message ?? '')
  }, [status?.message])

  if (!isPrimary) return <p className="p-4 text-sm text-muted-foreground">هذا التحكم متاح للمالك الرئيسي فقط.</p>
  if (status === undefined) return <p className="p-4 text-sm text-muted-foreground">جارٍ تحميل حالة التطبيق…</p>
  if (status === null) return <p className="p-4 text-sm">تعذّر التحقق من صلاحية المالك.</p>

  const toggle = async (paused: boolean) => {
    const reason = await askReason(
      paused ? 'إيقاف التطبيق مؤقتاً' : 'إعادة تشغيل التطبيق',
      'اكتب سبباً واضحاً. سيبقى قسم الإدارة متاحاً لك حتى أثناء الإيقاف.',
    )
    if (!reason) return
    const result = await call(() => setPaused({
      adminToken: token,
      paused,
      message: paused ? message.trim() || undefined : undefined,
      reason,
    }))
    if (result?.ok) notify(paused ? 'تم إيقاف واجهة التطبيق للمستخدمين' : 'تمت إعادة تشغيل التطبيق')
    else notify(errText(result?.error), 'err')
  }

  return (
    <div className="space-y-3 pt-2">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle className="text-base">التحكم بحالة التطبيق</CardTitle>
            <Badge variant={status.paused ? 'destructive' : 'secondary'}>
              {status.paused ? 'متوقف مؤقتاً' : 'يعمل'}
            </Badge>
          </div>
          <CardDescription>
            هذا المفتاح يوقف واجهة الاستخدام العامة ويعرض رسالة صيانة. تبقى لوحة الإدارة متاحة لك.
            لا يحذف التطبيق من المتاجر ولا يلغي حسابات المستخدمين.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <span className="font-medium">{status.paused ? 'إعادة تشغيل التطبيق' : 'إيقاف التطبيق مؤقتاً'}</span>
            <Switch checked={status.paused} onCheckedChange={(value) => void toggle(value)} />
          </label>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="app-pause-message">رسالة تظهر للمستخدمين أثناء التوقف</label>
            <Input
              id="app-pause-message"
              maxLength={240}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="التطبيق متوقف مؤقتاً للصيانة، سنعود قريباً."
              disabled={!status.paused}
            />
            <p className="text-xs text-muted-foreground">تُحفظ الرسالة عند تفعيل الإيقاف، وبحد أقصى 240 حرفاً.</p>
          </div>
          {status.updatedAt && (
            <p className="text-xs text-muted-foreground">
              آخر تغيير: {new Date(status.updatedAt).toLocaleString('ar')}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
