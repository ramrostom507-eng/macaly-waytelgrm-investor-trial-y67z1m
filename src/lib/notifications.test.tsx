import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onForegroundAlert, setInAppAlertsEnabled } from './foreground-alert'
import { useMessageNotifications } from './notifications'

type Chat = { conversationId: string; title: string; unreadCount: number; lastMessagePreview: string; mutedUntil?: number | null }
const chat = (id: string, unreadCount: number, extra: Partial<Chat> = {}): Chat => ({ conversationId: id, title: 'Chat ' + id, unreadCount, lastMessagePreview: 'preview ' + id, ...extra })

let hidden = false
let alerts: Array<{ conversationId: string; title: string; preview: string }> = []
let off: () => void
const shown: Array<{ title: string; options: any }> = []

class FakeNotification {
  static permission: NotificationPermission = 'granted'
  onclick: null | (() => void) = null
  constructor(title: string, options: any) { shown.push({ title, options }) }
  close() {}
}

beforeEach(() => {
  hidden = false
  alerts = []
  shown.length = 0
  localStorage.clear()
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
  FakeNotification.permission = 'granted'
  ;(window as any).Notification = FakeNotification
  off = onForegroundAlert((a) => alerts.push(a))
})
afterEach(() => {
  off()
  delete (window as any).Notification
})

function setup(initial: Chat[], opts?: { activeId?: string }) {
  const hook = renderHook(({ chats, o }) => useMessageNotifications(chats, 'WAYTELGRM', o), { initialProps: { chats: initial, o: opts } })
  return { ...hook, update: (chats: Chat[], o = opts) => hook.rerender({ chats, o }) }
}

describe('app open and visible', () => {
  it('alerts once for a new message in another chat, with its title and preview', () => {
    const h = setup([chat('a', 0), chat('b', 0)], { activeId: 'a' })
    h.update([chat('a', 0), chat('b', 1)])
    expect(alerts).toEqual([{ conversationId: 'b', title: 'Chat b', preview: 'preview b' }])
    expect(shown).toHaveLength(0) // no system notification while the app is in view
  })

  it('stays quiet for the chat that is open on screen', () => {
    const h = setup([chat('a', 0)], { activeId: 'a' })
    h.update([chat('a', 1)])
    expect(alerts).toHaveLength(0)
  })

  it('stays quiet on first load, when nothing grew, and when messages were read', () => {
    const h = setup([chat('a', 3), chat('b', 2)])
    expect(alerts).toHaveLength(0)
    h.update([chat('a', 3), chat('b', 2)])
    h.update([chat('a', 0), chat('b', 2)])
    expect(alerts).toHaveLength(0)
  })

  it('stays quiet for a chat that is muted, but alerts again once the mute has passed', () => {
    const h = setup([chat('b', 0, { mutedUntil: Date.now() + 60_000 })])
    h.update([chat('b', 1, { mutedUntil: Date.now() + 60_000 })])
    expect(alerts).toHaveLength(0)
    h.update([chat('b', 2, { mutedUntil: Date.now() - 1_000 })])
    expect(alerts).toHaveLength(1)
  })

  it('stays quiet when the person turned in-app alerts off', () => {
    setInAppAlertsEnabled(false)
    const h = setup([chat('b', 0)])
    h.update([chat('b', 1)])
    expect(alerts).toHaveLength(0)
  })

  it('needs no notification permission', () => {
    FakeNotification.permission = 'denied'
    const h = setup([chat('b', 0)])
    h.update([chat('b', 1)])
    expect(alerts).toHaveLength(1)
  })

  it('treats an older server (no mutedUntil field) as not muted', () => {
    const h = setup([chat('b', 0)])
    h.update([chat('b', 1)])
    expect(alerts).toHaveLength(1)
  })
})

describe('app open but not in view (unchanged behaviour)', () => {
  it('shows a browser notification when permission was granted, and no in-app alert', () => {
    hidden = true
    const h = setup([chat('b', 0)])
    h.update([chat('b', 1)])
    expect(alerts).toHaveLength(0)
    expect(shown).toEqual([{ title: 'Chat b', options: { body: 'preview b', tag: 'b', icon: '/logo192.png' } }])
  })

  it('shows nothing without permission', () => {
    hidden = true
    FakeNotification.permission = 'default'
    const h = setup([chat('b', 0)])
    h.update([chat('b', 1)])
    expect(shown).toHaveLength(0)
  })
})

describe('page title', () => {
  it('shows the total unread count, capped at 99+', () => {
    const h = setup([chat('a', 2), chat('b', 3)])
    expect(document.title).toBe('(5) WAYTELGRM')
    h.update([chat('a', 100)])
    expect(document.title).toBe('(99+) WAYTELGRM')
    h.update([chat('a', 0)])
    expect(document.title).toBe('WAYTELGRM')
  })
})
