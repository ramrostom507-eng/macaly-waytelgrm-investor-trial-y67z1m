import { useEffect, useRef } from 'react'
import { emitForegroundAlert, inAppAlertsEnabled } from './foreground-alert'

type ChatItem = {
  conversationId: string
  title: string
  unreadCount: number
  lastMessagePreview: string
  /** Until when the caller muted this chat (older servers do not send it). */
  mutedUntil?: number | null
}

export const notificationsSupported = () =>
  typeof window !== 'undefined' && 'Notification' in window

/**
 * Alerts for new messages, plus an unread count in the page title.
 *
 * - App open and visible: a short in-app alert (sound, vibration, banner) for a message that
 *   arrives in a chat other than the one on screen. Muted chats and people who turned the
 *   alert off in Settings get nothing. No permission is needed for this.
 * - App open but not in view (another tab, minimised): a browser notification, which needs
 *   the person's permission (asked from the notification prompt / Settings, on a tap).
 * - App closed or in the background on a phone: Web Push (see public/sw.js).
 */
export function useMessageNotifications(chats: ChatItem[] | undefined, baseTitle: string, opts?: { activeId?: string }) {
  const seen = useRef<Map<string, number> | null>(null)
  const activeId = useRef(opts?.activeId)
  activeId.current = opts?.activeId

  useEffect(() => {
    if (!chats) return
    const total = chats.reduce((n, c) => n + c.unreadCount, 0)
    document.title = total > 0 ? `(${total > 99 ? '99+' : total}) ${baseTitle}` : baseTitle

    const prev = seen.current
    const next = new Map(chats.map((c) => [c.conversationId, c.unreadCount]))
    seen.current = next
    if (!prev) return // first load: never notify for old messages
    const visible = !document.hidden
    for (const c of chats) {
      if (!(c.unreadCount > (prev.get(c.conversationId) ?? 0))) continue
      if (visible) {
        const muted = !!c.mutedUntil && c.mutedUntil > Date.now()
        if (c.conversationId !== activeId.current && !muted && inAppAlertsEnabled()) {
          emitForegroundAlert({ conversationId: c.conversationId, title: c.title, preview: c.lastMessagePreview || '' })
        }
        continue
      }
      if (!notificationsSupported() || Notification.permission !== 'granted') continue
      try {
        const n = new Notification(c.title, {
          body: c.lastMessagePreview || '',
          tag: c.conversationId, // one notification per chat
          icon: '/logo192.png',
        })
        n.onclick = () => {
          window.focus()
          window.location.assign(`/c/${c.conversationId}`)
          n.close()
        }
      } catch {
        /* some browsers only allow notifications from a service worker */
      }
    }
  }, [chats, baseTitle])
}
