import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { CALL_RINGTONES, getCallRingtoneSettings, playCallRingtone, saveCallRingtoneSettings } from '@/lib/call-ringtones'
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
  const [ringTone, setRingTone] = useState(() => getCallRingtoneSettings().tone)
  const [ringVolume, setRingVolume] = useState(() => getCallRingtoneSettings().volume)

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
      <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-3">
        <div>
          <p className="text-sm font-semibold">{ar ? 'نغمة المكالمات' : 'Call ringtone'}</p>
          <p className="text-xs text-muted-foreground">{ar ? 'اختر نغمتك واستمع إليها قبل الحفظ. تعمل المعاينة والرنة عندما يكون التطبيق مفتوحاً.' : 'Choose and preview a ringtone. Preview and in-app ringing work while the app is open.'}</p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label={ar ? 'نغمة المكالمات' : 'Call ringtone'} value={ringTone} onChange={(e) => {
            const next = e.target.value
            setRingTone(next)
            saveCallRingtoneSettings({ tone: next, volume: ringVolume })
          }} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm">
            {CALL_RINGTONES.map((tone) => <option key={tone.id} value={tone.id}>{ar ? tone.ar : tone.en}</option>)}
          </select>
          <button type="button" onClick={() => {
            const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
            if (!Ctor) return
            const audio = new Ctor()
            void audio.resume().then(() => {
              playCallRingtone(audio, ringTone, ringVolume)
              window.setTimeout(() => { void audio.close().catch(() => undefined) }, 1800)
            }).catch(() => { void audio.close().catch(() => undefined) })
          }} className="rounded-full border border-border px-3 py-2 text-xs font-medium">
            {ar ? 'معاينة' : 'Preview'}
          </button>
        </div>
        <label className="block space-y-1 text-xs">
          <span>{ar ? 'مستوى صوت الرنين' : 'Ringtone volume'}: {Math.round(ringVolume * 100)}%</span>
          <input type="range" min="0.2" max="1" step="0.05" value={ringVolume} onChange={(e) => {
            const next = Number(e.target.value)
            setRingVolume(next)
            saveCallRingtoneSettings({ tone: ringTone, volume: next })
          }} className="w-full accent-primary" />
        </label>
        <p className="text-[11px] text-muted-foreground">{ar ? 'تنبيه: هذا يضبط الرنين داخل التطبيق المفتوح فقط؛ رنين الإشعار عند إغلاق التطبيق يتبع قناة إشعارات Android.' : 'Note: this controls in-app ringing only. Background notification sound is controlled by Android notification channels.'}</p>
      </div>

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
