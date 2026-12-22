export type CallRingtoneId =
  | 'classic' | 'bright' | 'double' | 'digital' | 'gentle'
  | 'urgent' | 'bells' | 'pulse' | 'marimba' | 'soft'

export const CALL_RINGTONES: Array<{ id: CallRingtoneId; ar: string; en: string; notes: number[]; wave: OscillatorType }> = [
  { id: 'classic', ar: 'كلاسيكية', en: 'Classic', notes: [880, 660, 880], wave: 'sine' },
  { id: 'bright', ar: 'مشرقة', en: 'Bright', notes: [1046, 1318, 1568], wave: 'sine' },
  { id: 'double', ar: 'رنين مزدوج', en: 'Double ring', notes: [740, 740, 988, 988], wave: 'triangle' },
  { id: 'digital', ar: 'رقمية', en: 'Digital', notes: [1200, 900, 1200, 1500], wave: 'square' },
  { id: 'gentle', ar: 'هادئة', en: 'Gentle', notes: [523, 659, 784], wave: 'sine' },
  { id: 'urgent', ar: 'واضحة', en: 'Distinct', notes: [988, 988, 784, 988], wave: 'sawtooth' },
  { id: 'bells', ar: 'أجراس', en: 'Bells', notes: [784, 988, 1174], wave: 'triangle' },
  { id: 'pulse', ar: 'نبضات', en: 'Pulse', notes: [660, 880, 660, 880], wave: 'square' },
  { id: 'marimba', ar: 'ماريمبا', en: 'Marimba', notes: [587, 784, 880], wave: 'triangle' },
  { id: 'soft', ar: 'ناعمة', en: 'Soft', notes: [440, 554, 659], wave: 'sine' },
]

const STORAGE_KEY = 'waytelgrm-call-ringtone-v1'
const DEFAULT_SETTINGS = { tone: 'classic' as CallRingtoneId, volume: 0.8 }

export function getCallRingtoneSettings() {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    const validTone = CALL_RINGTONES.some((tone) => tone.id === saved?.tone)
    return {
      tone: validTone ? saved.tone as CallRingtoneId : DEFAULT_SETTINGS.tone,
      volume: typeof saved?.volume === 'number' ? Math.min(1, Math.max(0.2, saved.volume)) : DEFAULT_SETTINGS.volume,
    }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveCallRingtoneSettings(settings: { tone: string; volume: number }) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Keep the current session usable when browser storage is unavailable.
  }
}

export function playCallRingtone(audio: AudioContext, toneId: string, volume = 0.8) {
  const tone = CALL_RINGTONES.find((item) => item.id === toneId) ?? CALL_RINGTONES[0]
  const safeVolume = Math.min(1, Math.max(0, volume))
  const now = audio.currentTime
  tone.notes.forEach((frequency, index) => {
    const start = now + index * 0.24
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    oscillator.type = tone.wave
    oscillator.frequency.setValueAtTime(frequency, start)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.32 * safeVolume), start + 0.025)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.19)
    oscillator.connect(gain)
    gain.connect(audio.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.21)
  })
}
