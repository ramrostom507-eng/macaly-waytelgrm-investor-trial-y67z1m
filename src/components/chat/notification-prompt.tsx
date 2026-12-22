import { useMutation, useQuery } from 'convex/react'
import { Bell } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n } from '@/lib/i18n'
import { notificationsSupported } from '@/lib/notifications'
import { pushSupported, subscribeThisBrowser } from '@/lib/push'

const SNOOZE_KEY = 'waytelgrm-notif-prompt-until'
const DAY = 86_400_000

function snoozed(): boolean {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now()
  } catch {
    return false
  }
}
function snooze(days: number) {
  try {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + days * DAY))
  } catch {
    /* storage unavailable: the banner may come back next visit */
  }
}

/**
 * A visible, dismissible invitation to turn notifications on. Until now the only way was a button
 * buried in Settings, so most accounts never registered a device and could not receive anything.
 * The permission is requested on the person's tap (browsers require that); "Later" hides it for 7 days.
 */
export function NotificationPrompt() {
  const { lang } = useI18n()
  const ar = lang === 'ar'
  const config = useQuery(api.push.config)
  const register = useMutation(api.push.registerWeb)
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() => (notificationsSupported() ? Notification.permission : 'unsupported'))
  const [hidden, setHidden] = useState(snoozed)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const vapidPublicKey = config?.vapidPublicKey
  const available = !!config?.enabled && !!config.webReady && !!vapidPublicKey && pushSupported()
  if (!available || hidden || perm === 'unsupported' || perm === 'denied') return null
  if (perm === 'granted' && !failed) return null

  async function enable() {
    if (busy || !vapidPublicKey) return
    setBusy(true)
    setFailed(false)
    try {
      const p = await Notification.requestPermission()
      setPerm(p)
      if (p === 'granted') {
        const s = await subscribeThisBrowser(vapidPublicKey)
        const r = await register({ ...s, locale: navigator.language })
        if (!r.ok) setFailed(true)
      } else if (p === 'denied') {
        snooze(30)
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div role="region" aria-label={ar ? 'تفعيل الإشعارات' : 'Turn on notifications'} className="pointer-events-none fixed inset-x-0 top-0 z-40 flex justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-border bg-card p-3 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Bell className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{ar ? 'فعّل الإشعارات' : 'Turn on notifications'}</p>
            <p className="text-xs text-muted-foreground">
              {failed
                ? ar ? 'تعذّر تفعيل الإشعارات. حاول مرة أخرى.' : 'Could not turn notifications on. Try again.'
                : ar ? 'لتصلك الرسائل والمكالمات حتى لو كان التطبيق مغلقًا.' : 'To get messages and calls even when the app is closed.'}
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" disabled={busy} onClick={() => void enable()} className="rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-60">
                {busy ? (ar ? 'جارٍ التفعيل…' : 'Turning on…') : ar ? 'تفعيل' : 'Turn on'}
              </button>
              <button type="button" onClick={() => { snooze(7); setHidden(true) }} className="rounded-full border border-border px-4 py-1.5 text-xs font-medium hover:bg-accent">
                {ar ? 'لاحقًا' : 'Later'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
