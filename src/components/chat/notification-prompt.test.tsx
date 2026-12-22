import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  config: undefined as undefined | { enabled: boolean; webReady: boolean; vapidPublicKey?: string },
  register: vi.fn(),
  pushSupported: true,
  subscribe: vi.fn(),
}))

vi.mock('convex/react', () => ({
  useQuery: () => state.config,
  useMutation: () => state.register,
}))
vi.mock('../../../convex/_generated/api', () => ({ api: { push: { config: 'push.config', registerWeb: 'push.registerWeb' } } }))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ lang: 'ar', dir: 'rtl', t: (k: string) => k }) }))
vi.mock('@/lib/push', () => ({ pushSupported: () => state.pushSupported, subscribeThisBrowser: (...a: unknown[]) => state.subscribe(...a) }))

import { NotificationPrompt } from './notification-prompt'

class FakeNotification {
  static permission: NotificationPermission = 'default'
  static requestPermission = vi.fn(async () => FakeNotification.permission)
}
const SNOOZE = 'waytelgrm-notif-prompt-until'
const AVAILABLE = { enabled: true, webReady: true, vapidPublicKey: 'PUBKEY' }
const enableBtn = () => screen.getByRole('button', { name: '\u062a\u0641\u0639\u064a\u0644' })
const laterBtn = () => screen.getByRole('button', { name: '\u0644\u0627\u062d\u0642\u064b\u0627' })

beforeEach(() => {
  localStorage.clear()
  state.config = AVAILABLE
  state.pushSupported = true
  state.register = vi.fn().mockResolvedValue({ ok: true })
  state.subscribe = vi.fn().mockResolvedValue({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a' })
  FakeNotification.permission = 'default'
  FakeNotification.requestPermission = vi.fn(async () => FakeNotification.permission)
  ;(window as any).Notification = FakeNotification
})
afterEach(() => {
  cleanup()
  delete (window as any).Notification
})

describe('when the prompt must NOT appear', () => {
  it.each([
    ['the server config has not loaded', () => { state.config = undefined }],
    ['push is switched off', () => { state.config = { ...AVAILABLE, enabled: false } }],
    ['the server keys are not ready', () => { state.config = { ...AVAILABLE, webReady: false } }],
    ['the browser cannot do push', () => { state.pushSupported = false }],
    ['permission is already granted', () => { FakeNotification.permission = 'granted' }],
    ['permission was refused', () => { FakeNotification.permission = 'denied' }],
    ['it was dismissed less than 7 days ago', () => { localStorage.setItem(SNOOZE, String(Date.now() + 86_400_000)) }],
  ])('%s', (_name, arrange) => {
    arrange()
    const { container } = render(<NotificationPrompt />)
    expect(container).toBeEmptyDOMElement()
  })

  it('browser without Notification support', () => {
    delete (window as any).Notification
    const { container } = render(<NotificationPrompt />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('when it appears', () => {
  it('shows the invitation with a turn-on and a later button', () => {
    render(<NotificationPrompt />)
    expect(screen.getByRole('region')).toBeInTheDocument()
    expect(enableBtn()).toBeEnabled()
    expect(laterBtn()).toBeEnabled()
  })

  it('turning on asks for permission, subscribes with the server key, registers the device, and hides', async () => {
    FakeNotification.requestPermission = vi.fn(async () => { FakeNotification.permission = 'granted'; return 'granted' as NotificationPermission })
    const { container } = render(<NotificationPrompt />)
    fireEvent.click(enableBtn())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1)
    expect(state.subscribe).toHaveBeenCalledWith('PUBKEY')
    expect(state.register).toHaveBeenCalledWith(expect.objectContaining({ endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a', locale: expect.any(String) }))
  })

  it('a refusal hides it and does not ask again for 30 days; nothing is registered', async () => {
    FakeNotification.requestPermission = vi.fn(async () => { FakeNotification.permission = 'denied'; return 'denied' as NotificationPermission })
    const { container } = render(<NotificationPrompt />)
    fireEvent.click(enableBtn())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
    expect(state.subscribe).not.toHaveBeenCalled()
    expect(state.register).not.toHaveBeenCalled()
    expect(Number(localStorage.getItem(SNOOZE))).toBeGreaterThan(Date.now() + 29 * 86_400_000)
  })

  it('"Later" hides it for 7 days and asks for nothing', () => {
    const { container } = render(<NotificationPrompt />)
    fireEvent.click(laterBtn())
    expect(container).toBeEmptyDOMElement()
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled()
    const until = Number(localStorage.getItem(SNOOZE))
    expect(until).toBeGreaterThan(Date.now() + 6 * 86_400_000)
    expect(until).toBeLessThan(Date.now() + 8 * 86_400_000)
  })

  it('stays visible with an error and can retry when the server refuses the registration', async () => {
    FakeNotification.requestPermission = vi.fn(async () => { FakeNotification.permission = 'granted'; return 'granted' as NotificationPermission })
    state.register = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true })
    const { container } = render(<NotificationPrompt />)
    fireEvent.click(enableBtn())
    expect(await screen.findByText(/\u062a\u0639\u0630\u0651\u0631/)).toBeInTheDocument()
    fireEvent.click(enableBtn())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
    expect(state.register).toHaveBeenCalledTimes(2)
  })

  it('stays visible with an error when subscribing throws', async () => {
    FakeNotification.requestPermission = vi.fn(async () => { FakeNotification.permission = 'granted'; return 'granted' as NotificationPermission })
    state.subscribe = vi.fn().mockRejectedValue(new Error('no service worker'))
    render(<NotificationPrompt />)
    fireEvent.click(enableBtn())
    expect(await screen.findByText(/\u062a\u0639\u0630\u0651\u0631/)).toBeInTheDocument()
    expect(state.register).not.toHaveBeenCalled()
  })
})
