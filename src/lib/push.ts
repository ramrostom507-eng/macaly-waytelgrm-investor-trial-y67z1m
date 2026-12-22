import { useMutation, useQuery } from 'convex/react'
import { useEffect } from 'react'
import { api } from '../../convex/_generated/api'

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function keyToBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}
const bytesToB64u = (buf: ArrayBuffer | null) =>
  buf
    ? btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    : ''

/** Subscribe this browser (needs notification permission) and return what the server must store. */
export async function subscribeThisBrowser(vapidPublicKey: string) {
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (sub) {
    // Our VAPID key was rotated: the old subscription can never work again.
    const current = sub.options.applicationServerKey ? bytesToB64u(sub.options.applicationServerKey) : ''
    if (current && current !== vapidPublicKey) {
      await sub.unsubscribe()
      sub = null
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(vapidPublicKey) as BufferSource })
  return {
    endpoint: sub.endpoint,
    p256dh: bytesToB64u(sub.getKey('p256dh')),
    auth: bytesToB64u(sub.getKey('auth')),
  }
}

export async function currentEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null
  try {
    const reg = await navigator.serviceWorker.getRegistration()
    return (await reg?.pushManager.getSubscription())?.endpoint ?? null
  } catch {
    return null
  }
}

/** Keeps this browser registered while signed in (renews on every load / key change). */
export function usePushRegistration() {
  const config = useQuery(api.push.config)
  const register = useMutation(api.push.registerWeb)
  useEffect(() => {
    if (!config?.enabled || !config.webReady || !config.vapidPublicKey) return
    if (!pushSupported() || Notification.permission !== 'granted') return
    let cancelled = false
    const run = async () => {
      try {
        const s = await subscribeThisBrowser(config.vapidPublicKey!)
        if (!cancelled) await register({ ...s, locale: navigator.language })
      } catch {
        /* the browser may refuse (private mode, blocked); nothing to do */
      }
    }
    void run()
    const onMsg = (e: MessageEvent) => { if (e.data?.type === 'push-resubscribe') void run() }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => {
      cancelled = true
      navigator.serviceWorker.removeEventListener('message', onMsg)
    }
  }, [config?.enabled, config?.webReady, config?.vapidPublicKey, register])
}
