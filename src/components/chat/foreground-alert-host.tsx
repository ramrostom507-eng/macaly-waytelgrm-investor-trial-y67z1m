import { useNavigate } from '@tanstack/react-router'
import { MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { installAudioUnlock, onForegroundAlert, playMessageSound, vibrateShort, type ForegroundAlert } from '@/lib/foreground-alert'

/**
 * Shows the banner and plays the sound/vibration for a new message that arrives while the app is
 * open and visible (see useMessageNotifications). Tapping the banner opens that chat.
 */
export function ForegroundAlertHost() {
  const navigate = useNavigate()
  const { lang } = useI18n()
  const [alert, setAlert] = useState<ForegroundAlert | null>(null)

  useEffect(() => installAudioUnlock(), [])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = onForegroundAlert((a) => {
      playMessageSound()
      vibrateShort()
      setAlert(a)
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setAlert(null), 4500)
    })
    return () => {
      off()
      if (timer) clearTimeout(timer)
    }
  }, [])

  if (!alert) return null
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <button
        type="button"
        onClick={() => {
          setAlert(null)
          void navigate({ to: '/c/$conversationId', params: { conversationId: alert.conversationId } })
        }}
        aria-label={`${lang === 'ar' ? 'رسالة جديدة من' : 'New message from'} ${alert.title}`}
        className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-start shadow-xl"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <MessageCircle className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{alert.title}</span>
          {alert.preview && <span className="block truncate text-xs text-muted-foreground">{alert.preview}</span>}
        </span>
      </button>
    </div>
  )
}
