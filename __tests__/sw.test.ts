// @vitest-environment node
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

type Win = { visibilityState: string; postMessage: ReturnType<typeof vi.fn>; focus?: ReturnType<typeof vi.fn>; navigate?: ReturnType<typeof vi.fn> }
const win = (visibilityState: string, extra: Partial<Win> = {}): Win => ({ visibilityState, postMessage: vi.fn(), ...extra })

/** Runs the real public/sw.js with a fake service-worker global. */
function loadSw(wins: Win[] = []) {
  const handlers: Record<string, (e: any) => void> = {}
  const showNotification = vi.fn().mockResolvedValue(undefined)
  const openWindow = vi.fn().mockResolvedValue(undefined)
  const self = {
    addEventListener: (type: string, h: (e: any) => void) => { handlers[type] = h },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(), matchAll: vi.fn().mockResolvedValue(wins), openWindow },
    registration: { showNotification },
  }
  vm.runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, Date, JSON })
  const push = async (data: unknown) => {
    let pending: Promise<unknown> = Promise.resolve()
    handlers.push({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => { pending = p } })
    await pending
  }
  return { handlers, showNotification, openWindow, push, self }
}
const lastOptions = (s: ReturnType<typeof loadSw>) => s.showNotification.mock.calls.at(-1)![1]

describe('public/sw.js', () => {
  it('shows a message notification when the app is closed, and alerts every time (renotify)', async () => {
    const s = loadSw([])
    await s.push({ kind: 'message', title: 'Sara', body: 'hi', tag: 'chat-1', conversationId: 'abc' })
    await s.push({ kind: 'message', title: 'Sara', body: 'second', tag: 'chat-1', conversationId: 'abc' })
    expect(s.showNotification).toHaveBeenCalledTimes(2)
    const o = lastOptions(s)
    expect(s.showNotification.mock.calls[1][0]).toBe('Sara')
    expect(o).toMatchObject({ body: 'second', tag: 'chat-1', renotify: true, silent: false, requireInteraction: false, vibrate: [150, 80, 150] })
    expect(o.data).toEqual({ url: '/c/abc' })
  })

  it('stays silent for a message while a window is visible (the in-app alert handles it) and tells that window', async () => {
    const visible = win('visible')
    const s = loadSw([visible])
    await s.push({ kind: 'message', title: 'Sara', body: 'hi', tag: 'chat-1' })
    expect(s.showNotification).not.toHaveBeenCalled()
    expect(visible.postMessage).toHaveBeenCalledWith({ type: 'push-received', data: expect.objectContaining({ kind: 'message' }) })
  })

  it('shows the notification when the only window is hidden (app in the background)', async () => {
    const s = loadSw([win('hidden')])
    await s.push({ kind: 'message', title: 'Sara', body: 'hi', tag: 'chat-1' })
    expect(s.showNotification).toHaveBeenCalledTimes(1)
  })

  it('always shows a call, even with a visible window, and keeps it on screen with a long vibration', async () => {
    const s = loadSw([win('visible')])
    await s.push({ kind: 'call', title: 'Sara', body: 'Incoming call', tag: 'call-9', conversationId: 'abc' })
    expect(s.showNotification).toHaveBeenCalledTimes(1)
    expect(lastOptions(s)).toMatchObject({ tag: 'call-9', renotify: true, requireInteraction: true, vibrate: [500, 250, 500, 250, 500, 250, 500] })
  })

  it('a message that carries a call id is a missed-call alert with its own vibration', async () => {
    const s = loadSw([])
    await s.push({ kind: 'message', title: 'Sara', body: 'Missed call', tag: 'call-9', callId: 'c9' })
    expect(lastOptions(s)).toMatchObject({ tag: 'call-9', renotify: true, requireInteraction: false, vibrate: [300, 150, 300] })
  })

  it('falls back to safe defaults for an empty or unreadable payload', async () => {
    const s = loadSw([])
    await s.push({})
    expect(s.showNotification.mock.calls[0][0]).toBe('WAYTELGRM')
    expect(lastOptions(s)).toMatchObject({ tag: 'wateelgram', body: '' })
    expect(lastOptions(s).data).toEqual({ url: '/' })
  })

  it('tapping a notification focuses an open window on that chat, or opens one', async () => {
    const focus = vi.fn().mockResolvedValue(undefined)
    const navigate = vi.fn().mockResolvedValue(undefined)
    const open = loadSw([win('hidden', { focus, navigate })])
    const close = vi.fn()
    let pending: Promise<unknown> = Promise.resolve()
    open.handlers.notificationclick({ notification: { close, data: { url: '/c/abc' } }, waitUntil: (p: Promise<unknown>) => { pending = p } })
    await pending
    expect(close).toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith('/c/abc')
    expect(focus).toHaveBeenCalled()

    const none = loadSw([])
    none.handlers.notificationclick({ notification: { close: vi.fn(), data: { url: '/c/xyz' } }, waitUntil: (p: Promise<unknown>) => { pending = p } })
    await pending
    expect(none.openWindow).toHaveBeenCalledWith('/c/xyz')
  })

  it('asks open windows to renew an expired subscription', async () => {
    const w = win('visible')
    const s = loadSw([w])
    let pending: Promise<unknown> = Promise.resolve()
    s.handlers.pushsubscriptionchange({ waitUntil: (p: Promise<unknown>) => { pending = p } })
    await pending
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'push-resubscribe' })
  })
})
