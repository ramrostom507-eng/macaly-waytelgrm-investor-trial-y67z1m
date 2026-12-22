import { useMutation } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { errText, useAdmin } from '../ctx'

export function SecurityPage() {
  const { token, session, call, notify, endSession } = useAdmin()
  const regen = useMutation(api.adminAuth.regenerateRecoveryCodes)
  const everywhere = useMutation(api.adminAuth.logoutEverywhere)
  const [codes, setCodes] = useState<string[] | null>(null)

  return (
    <div className="space-y-3 pt-2">
      <Card>
        <CardHeader><CardTitle className="text-base">الجلسة الحالية</CardTitle></CardHeader>
        <CardContent className="space-y-1 text-sm">
          <div>تنتهي الجلسة نهائياً: {new Date(session.expiresAt).toLocaleString('ar')}</div>
          <div className="text-muted-foreground">تنتهي أيضاً بعد 30 دقيقة من عدم النشاط، وترتبط بجلسة دخولك الحالية فقط.</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">رموز الاسترداد</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">إنشاء رموز جديدة يُبطل القديمة كلها فوراً. تظهر مرة واحدة فقط.</p>
          <Button
            variant="outline"
            onClick={async () => {
              const r = await call(() => regen({ adminToken: token }))
              r?.ok ? setCodes(r.recoveryCodes) : notify(errText(r?.error), 'err')
            }}
          >
            إنشاء رموز استرداد جديدة
          </Button>
          {codes && (
            <div dir="ltr" className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-sm">
              {codes.map((c) => <span key={c}>{c}</span>)}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">إنهاء كل الجلسات الإدارية</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">استخدمه عند الاشتباه بسرقة جلسة. يُنهي جلساتك الإدارية على كل الأجهزة.</p>
          <Button
            variant="destructive"
            onClick={async () => {
              const r = await everywhere({ adminToken: token })
              r?.ok ? endSession() : notify(errText(r?.error), 'err')
            }}
          >
            إنهاء كل الجلسات
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
