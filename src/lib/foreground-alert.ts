/**
 * In-app alerts for a new message while the app is open and visible: a short sound, a short
 * vibration and a banner. (When the app is hidden or closed, Web Push shows a system
 * notification instead; the service worker stays silent while a window is visible, so the
 * two never double up.)
 *
 * This module has no React and does not touch the call ringtone (which has its own audio).
 */
export type ForegroundAlert = { conversationId: string; title: string; preview: string }
type Listener = (alert: ForegroundAlert) => void

const listeners = new Set<Listener>()
export const onForegroundAlert = (listener: Listener) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const emitForegroundAlert = (alert: ForegroundAlert) => listeners.forEach((l) => l(alert))

const PREF_KEY = 'waytelgrm-inapp-alerts'
/** On by default; the person can turn it off in Settings → Notifications. */
export function inAppAlertsEnabled(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== 'off'
  } catch {
    return true
  }
}
export function setInAppAlertsEnabled(on: boolean) {
  try {
    localStorage.setItem(PREF_KEY, on ? 'on' : 'off')
  } catch {
    /* storage unavailable: the choice just won't persist */
  }
}

let audio: AudioContext | null = null
function audioContext(): AudioContext | null {
  if (audio) return audio
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  try {
    audio = new Ctor()
  } catch {
    audio = null
  }
  return audio
}

/**
 * Browsers only allow sound after the person has touched the page. Unlock the audio engine
 * on the first tap/key so later alerts can play. Returns a cleanup function.
 */
export function installAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => undefined
  const events = ['pointerdown', 'touchend', 'keydown'] as const
  const cleanup = () => events.forEach((e) => window.removeEventListener(e, unlock))
  function unlock() {
    const c = audioContext()
    if (c && c.state === 'suspended') void c.resume().catch(() => undefined)
    cleanup()
  }
  events.forEach((e) => window.addEventListener(e, unlock, { passive: true }))
  return cleanup
}

/** A soft two-note blip. Returns false when the browser has not allowed sound yet. */
export function playMessageSound(): boolean {
  const c = audioContext()
  if (!c || c.state !== 'running') return false
  try {
    const t = c.currentTime
    const gain = c.createGain()
    gain.connect(c.destination)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.12, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
    ;[880, 1175].forEach((freq, i) => {
      const osc = c.createOscillator()
      osc.type = 'sine'
      osc.frequency.value = freq
      osc.connect(gain)
      osc.start(t + i * 0.12)
      osc.stop(t + i * 0.12 + 0.14)
    })
    return true
  } catch {
    return false
  }
}

/** Short double buzz. Browsers may refuse until the page has been touched; that is fine. */
export function vibrateShort(): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? navigator.vibrate([120, 60, 120]) : false
  } catch {
    return false
  }
}
