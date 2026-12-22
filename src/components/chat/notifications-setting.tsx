import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n } from '@/lib/i18n'
import { notificationsSupported } from '@/lib/notifications'
import { inAppAlertsEnabled, setInAppAlertsEnabled } from '@/lib/foreground-alert'
import { pushSupported, subscribeThisBrowser } from '@/lib/push'

const PLATFORM: Record<string, string> = { web: 'Web', android: 'Android', ios: 'iPhone' }

export function NotificationsSetting() {
  const { t, lang } = useI18n()
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(
    notificationsSupported() ? Notification.permission : 'unsupported',
  )
  const config = useQuery(api.push.config)
  const devices = useQuery(api.push.myDevices)
  const register = useMutation(api.push.registerWeb)
  const removeDevice = useMutation(api.push.removeDevice)
  const setPreview = useMutation(api.push.setPreview)
  const sendTest = useMutation(api.push.sendTestToMe)
  const [msg, setMsg] = useState<string | null>(null)
  const [inApp, setInApp] = useState(inAppAlertsEnabled)

  const browserSupported = pushSupported()
  const pushAvailable = !!config?.enabled && config.webReady && browserSupported
  const webDeviceRegistered = !!devices?.some((d) => d.platform === 'web' && d.active)

  async function enable() {
    setMsg(null)
    try {
      const p = await Notification.requestPermission()
      setPerm(p)
      if (p === 'granted' && pushAvailable && config?.vapidPublicKey) {
        const s = await subscribeThisBrowser(config.vapidPublicKey)
        const r = await register({ ...s, locale: navigator.language })
        if (!r.ok) setMsg(t('pushFailed'))
      }
    } catch {
      setMsg(t('pushFailed'))
    }
  }

  async function test() {
    const r = await sendTest({})
    setMsg(
      r.ok ? t('pushTestSent') : r.error === 'TOO_SOON' ? t('pushTestSoon') : r.error === 'NO_DEVICES' ? t('pushTestNoDevices') : t('pushFailed'),
    )
  }

  const ar = lang === 'ar'

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{t('pushTitle')}</h3>
      <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs leading-6">
        <p className="font-semibold">{ar ? 'إذن الهاتف/المتصفح' : 'Device/browser permission'}: {
          perm === 'granted' ? (ar ? 'مسموح' : 'Granted') :
          perm === 'denied' ? (ar ? 'مرفوض' : 'Denied') :
          perm === 'unsupported' ? (ar ? 'غير مدعوم' : 'Unsupported') :
          (ar ? 'لم يُطلب بعد' : 'Not requested')
        }</p>
        <p className="font-semibold">{ar ? 'خدمة Web Push على الخادم' : 'Web Push server'}: {
          config === undefined ? (ar ? 'جارٍ التحقق…' : 'Checking…') :
          !config ? (ar ? 'تعذّر قراءة الحالة' : 'Status unavailable') :
          !config.enabled ? (ar ? 'متوقفة من مفتاح الإدارة' : 'Disabled by admin feature flag') :
          !config.webReady ? (ar ? 'مفاتيح VAPID غير صالحة أو ناقصة' : 'VAPID keys missing or invalid') :
          (ar ? 'جاهزة' : 'Ready')
        }</p>
        <p className="text-muted-foreground">{ar
          ? 'إذن الهاتف وحده لا يعني أن إشعارات الخلفية تعمل؛ يلزم أن تكون خدمة Web Push جاهزة وأن يكون هذا الجهاز مسجلاً.'
          : 'Permission alone does not mean background notifications work; Web Push must be ready and this device must be registered.'}</p>
      </div>

      <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs leading-6">
        <p className="font-semibold">{ar ? 'الإشعارات الأصلية Android/iPhone' : 'Native Android/iPhone push'}: {config?.nativeReady ? (ar ? 'مهيأة' : 'Configured') : (ar ? 'غير مهيأة' : 'Not configured')}</p>
        <p className="text-muted-foreground">{ar
          ? 'هذا المسار يحتاج إعداد Firebase منفصلاً، ولا يمنع Web Push من العمل داخل نسخة TWA إذا كانت مفاتيح VAPID جاهزة.'
          : 'This separate path needs Firebase service credentials. It does not prevent TWA Web Push from working when VAPID is ready.'}</p>
      </div>

      {perm === 'unsupported' ? (
        <p className="text-sm text-muted-foreground">{t('notificationsUnsupported')}</p>
      ) : perm === 'denied' ? (
        <p className="text-sm text-muted-foreground">{t('notificationsBlocked')}</p>
      ) : pushAvailable && !webDeviceRegistered ? (
        <button type="button" onClick={() => void enable()} className="rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-accent">
          {ar ? 'تفعيل إشعارات هذا الجهاز' : 'Enable notifications on this device'}
        </button>
      ) : pushAvailable && webDeviceRegistered ? (
        <p className="text-sm font-medium">{ar ? 'هذا الجهاز مسجّل لإشعارات Web Push' : 'This device is registered for Web Push'}</p>
      ) : null}

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={inApp}
          onChange={(e) => {
            setInApp(e.target.checked)
            setInAppAlertsEnabled(e.target.checked)
          }}
        />
        {lang === 'ar' ? 'صوت واهتزاز عند وصول رسالة والتطبيق مفتوح' : 'Sound and vibration for new messages while the app is open'}
      </label>
      {pushAvailable && <p className="text-xs text-muted-foreground">{t('pushIosHint')}</p>}

      {pushAvailable && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config?.preview ?? true} onChange={(e) => void setPreview({ preview: e.target.checked })} />
            {t('pushPreview')}
          </label>
          {webDeviceRegistered && (
            <button type="button" onClick={() => void test()} className="rounded-full border border-border px-4 py-2 text-sm hover:bg-accent">
              {t('pushTest')}
            </button>
          )}
          {devices && devices.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-muted-foreground">{t('pushDevices')}</p>
              <ul className="space-y-1">
                {devices.map((d) => (
                  <li key={d.id} className="flex items-center justify-between text-sm">
                    <span>{PLATFORM[d.platform]}{d.active ? '' : ' ⚠'}</span>
                    <button type="button" className="text-xs text-destructive underline" onClick={() => void removeDevice({ deviceId: d.id })}>
                      {t('pushRemove')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <p className="text-xs text-muted-foreground">{t('notificationsNote')}</p>
    </section>
  )
}
