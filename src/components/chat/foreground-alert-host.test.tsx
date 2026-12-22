import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const nav = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => nav.navigate }))
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ lang: 'ar', dir: 'rtl', t: (k: string) => k }) }))
vi.mock('@/lib/foreground-alert', async (orig) => ({
  ...(await orig<typeof import('@/lib/foreground-alert')>()),
  playMessageSound: vi.fn(() => true),
  vibrateShort: vi.fn(() => true),
  installAudioUnlock: vi.fn(() => () => undefined),
}))

import { emitForegroundAlert, installAudioUnlock, playMessageSound, vibrateShort } from '@/lib/foreground-alert'
import { ForegroundAlertHost } from './foreground-alert-host'

const alert = (id: string, title = 'Sara', preview = 'hello') => ({ conversationId: id, title, preview })

beforeEach(() => {
  vi.useFakeTimers()
  nav.navigate.mockReset()
  vi.mocked(playMessageSound).mockClear()
  vi.mocked(vibrateShort).mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('ForegroundAlertHost', () => {
  it('renders nothing until a message arrives, and unlocks audio on mount', () => {
    const { container } = render(<ForegroundAlertHost />)
    expect(container).toBeEmptyDOMElement()
    expect(installAudioUnlock).toHaveBeenCalled()
  })

  it('shows the sender and preview, plays the sound and vibrates', () => {
    render(<ForegroundAlertHost />)
    act(() => emitForegroundAlert(alert('c1')))
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByText('Sara')).toBeInTheDocument()
    expect(screen.getByText('hello')).toBeInTheDocument()
    expect(playMessageSound).toHaveBeenCalledTimes(1)
    expect(vibrateShort).toHaveBeenCalledTimes(1)
  })

  it('tapping the banner opens that chat and dismisses it', () => {
    render(<ForegroundAlertHost />)
    act(() => emitForegroundAlert(alert('c1')))
    fireEvent.click(screen.getByRole('button'))
    expect(nav.navigate).toHaveBeenCalledWith({ to: '/c/$conversationId', params: { conversationId: 'c1' } })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('disappears by itself after about 4.5 seconds', () => {
    render(<ForegroundAlertHost />)
    act(() => emitForegroundAlert(alert('c1')))
    act(() => { vi.advanceTimersByTime(4400) })
    expect(screen.queryByRole('button')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a newer message replaces the banner and restarts the timer', () => {
    render(<ForegroundAlertHost />)
    act(() => emitForegroundAlert(alert('c1', 'Sara', 'first')))
    act(() => { vi.advanceTimersByTime(3000) })
    act(() => emitForegroundAlert(alert('c2', 'Omar', 'second')))
    expect(screen.queryByText('Sara')).toBeNull()
    expect(screen.getByText('Omar')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(3000) }) // 6s after the first, 3s after the second
    expect(screen.getByText('Omar')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(1600) })
    expect(screen.queryByText('Omar')).toBeNull()
    expect(playMessageSound).toHaveBeenCalledTimes(2)
  })

  it('stops listening when it is removed', () => {
    const { unmount } = render(<ForegroundAlertHost />)
    unmount()
    act(() => emitForegroundAlert(alert('c1')))
    expect(playMessageSound).not.toHaveBeenCalled()
  })
})
