import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  static initialState: 'running' | 'suspended' = 'running'
  state: 'running' | 'suspended' = FakeAudioContext.initialState
  currentTime = 0
  destination = {}
  oscillators = 0
  resume = vi.fn(async () => { this.state = 'running' })
  constructor() { FakeAudioContext.instances.push(this) }
  createGain() {
    return { connect: vi.fn(), gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }
  }
  createOscillator() {
    this.oscillators++
    return { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() }
  }
}

/** The module keeps one audio engine, so each test loads a fresh copy. */
async function fresh(initialState: 'running' | 'suspended' = 'running', withAudio = true) {
  vi.resetModules()
  FakeAudioContext.instances = []
  FakeAudioContext.initialState = initialState
  if (withAudio) (window as any).AudioContext = FakeAudioContext
  else delete (window as any).AudioContext
  return import('./foreground-alert')
}

beforeEach(() => localStorage.clear())
afterEach(() => {
  delete (window as any).AudioContext
  delete (navigator as any).vibrate
})

describe('preference', () => {
  it('is on by default, can be turned off, and survives a reload', async () => {
    const m = await fresh()
    expect(m.inAppAlertsEnabled()).toBe(true)
    m.setInAppAlertsEnabled(false)
    expect(m.inAppAlertsEnabled()).toBe(false)
    expect((await fresh()).inAppAlertsEnabled()).toBe(false)
    m.setInAppAlertsEnabled(true)
    expect(m.inAppAlertsEnabled()).toBe(true)
  })
})

describe('event bus', () => {
  it('delivers to every listener until it unsubscribes', async () => {
    const m = await fresh()
    const a = vi.fn(), b = vi.fn()
    const offA = m.onForegroundAlert(a)
    m.onForegroundAlert(b)
    const alert = { conversationId: 'c1', title: 'Sara', preview: 'hi' }
    m.emitForegroundAlert(alert)
    offA()
    m.emitForegroundAlert(alert)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })
})

describe('sound', () => {
  it('plays a two-note blip when the browser allows sound', async () => {
    const m = await fresh('running')
    expect(m.playMessageSound()).toBe(true)
    expect(FakeAudioContext.instances[0].oscillators).toBe(2)
  })

  it('does not play (and does not throw) before the first tap, or when audio is unavailable', async () => {
    expect((await fresh('suspended')).playMessageSound()).toBe(false)
    expect((await fresh('running', false)).playMessageSound()).toBe(false)
  })

  it('unlocks the audio engine on the first tap only, then stops listening', async () => {
    const m = await fresh('suspended')
    const cleanup = m.installAudioUnlock()
    expect(m.playMessageSound()).toBe(false)
    window.dispatchEvent(new Event('pointerdown'))
    const ctx = FakeAudioContext.instances[0]
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(m.playMessageSound()).toBe(true)
    window.dispatchEvent(new Event('keydown'))
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    cleanup()
  })
})

describe('vibration', () => {
  it('returns what the browser answers, and false when unsupported or refused', async () => {
    const m = await fresh()
    expect(m.vibrateShort()).toBe(false) // no navigator.vibrate in this environment
    ;(navigator as any).vibrate = vi.fn(() => true)
    expect(m.vibrateShort()).toBe(true)
    expect((navigator as any).vibrate).toHaveBeenCalledWith([120, 60, 120])
    ;(navigator as any).vibrate = vi.fn(() => { throw new Error('blocked') })
    expect(m.vibrateShort()).toBe(false)
  })
})
