import { useEffect } from 'react'
import { useAuthActions } from '@convex-dev/auth/react'
import { MessageCircle, ShieldAlert } from 'lucide-react'
import {
  AuthLoading,
  Authenticated,
  Unauthenticated,
  useQuery,
  useMutation,
} from 'convex/react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n } from '@/lib/i18n'
import { AuthScreen } from './auth-screen'
import { CallProvider } from './call-provider'
import { ChatList } from './chat-list'
import { SettingsDialog } from './settings-dialog'
import { ForegroundAlertHost } from './foreground-alert-host'
import { NotificationPrompt } from './notification-prompt'
import { Thread } from './thread'

export function AppGate({ activeId }: { activeId?: string }) {
  const { t } = useI18n()
  const appControl = useQuery(api.appControl.publicStatus)
  if (appControl === undefined) {
    return <div className="flex min-h-dvh items-center justify-center bg-chat-bg text-muted-foreground">جارٍ التحقق من حالة الخدمة…</div>
  }
  if (appControl.paused) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-chat-bg px-8 text-center">
        <ShieldAlert className="size-12 text-primary" aria-hidden />
        <h1 className="text-xl font-bold">واي تلغرم متوقف مؤقتاً</h1>
        <p className="max-w-sm text-sm text-muted-foreground">
          {appControl.message || 'نجري بعض أعمال الصيانة والتحسين. سنعود للعمل قريباً.'}
        </p>
      </div>
    )
  }
  return (
    <>
      <AuthLoading>
        <div className="flex min-h-dvh items-center justify-center bg-chat-bg text-muted-foreground">
          {t('loading')}
        </div>
      </AuthLoading>
      <Unauthenticated>
        <AuthScreen />
      </Unauthenticated>
      <Authenticated>
        <CallProvider>
          <Shell activeId={activeId} />
        </CallProvider>
      </Authenticated>
    </>
  )
}

function useRegisterServiceWorker() {
  useEffect(() => {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }
  }, [])
}

function Restricted() {
  const { t } = useI18n()
  const { signOut } = useAuthActions()
  const status = useQuery(api.accounts.myAccountStatus)
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-chat-bg px-8 text-center">
      <ShieldAlert className="size-12 text-destructive" aria-hidden />
      <h2 className="text-lg font-semibold">{t('accountRestricted')}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">
        {status?.status === 'suspended' ? t('accountSuspended') : t('accountBanned')}
      </p>
      {status?.status === 'suspended' && status.until && (
        <p className="text-sm">
          {t('accountSuspendedUntil')} {new Date(status.until).toLocaleString()}
        </p>
      )}
      <button
        type="button"
        onClick={() => void signOut()}
        className="mt-2 rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-accent"
      >
        {t('logout')}
      </button>
    </div>
  )
}

function Shell({ activeId }: { activeId?: string }) {
  const { t } = useI18n()
  useRegisterServiceWorker()
  const me = useQuery(api.users.me)
  const heartbeat = useMutation(api.users.heartbeat)
  useEffect(() => {
    let active = true
    let lastPing = 0
    const ping = () => {
      if (!active || document.visibilityState !== 'visible') return
      // focus, pageshow and visibilitychange often fire together
      if (Date.now() - lastPing < 5_000) return
      lastPing = Date.now()
      void heartbeat().catch(() => undefined)
    }
    // Authenticated already gates this component; do not wait for the profile query.
    ping()
    const timer = window.setInterval(ping, 40_000)
    document.addEventListener('visibilitychange', ping)
    window.addEventListener('focus', ping)
    window.addEventListener('pageshow', ping)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', ping)
      window.removeEventListener('focus', ping)
      window.removeEventListener('pageshow', ping)
    }
  }, [heartbeat])
  // Signed in, but the server treats the account as signed-out: suspended/banned.
  if (me === null) return <Restricted />
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background">
      {me && !me.language && (
        <SettingsDialog required onClose={() => undefined} />
      )}
      {me && me.language && (
        <>
          <NotificationPrompt />
          <ForegroundAlertHost />
        </>
      )}
      <aside
        className={`${
          activeId ? 'hidden md:flex' : 'flex'
        } h-full w-full flex-col border-border md:w-96 md:shrink-0 md:border-e`}
      >
        <ChatList activeId={activeId} />
      </aside>
      <main
        className={`${activeId ? 'flex' : 'hidden md:flex'} h-full min-w-0 flex-1 flex-col`}
      >
        {activeId ? (
          <Thread
            key={activeId}
            conversationId={activeId as Id<'conversations'>}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center bg-chat-bg px-8 text-center">
            <div className="mb-4 flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
              <MessageCircle className="size-8" aria-hidden />
            </div>
            <h2 className="text-lg font-semibold">{t('selectChat')}</h2>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {t('selectChatHint')}
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
