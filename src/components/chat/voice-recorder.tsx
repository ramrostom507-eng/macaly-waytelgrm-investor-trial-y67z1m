import { Mic, Send, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n'

const MAX_SECONDS = 300

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  const options = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  return options.find((o) => MediaRecorder.isTypeSupported(o)) ?? ''
}

function extensionFor(type: string): string {
  if (type.includes('mp4')) return 'm4a'
  if (type.includes('ogg')) return 'ogg'
  return 'webm'
}

function formatTime(total: number): string {
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

// Tap the mic to start recording, tap send to deliver it, or the bin to
// discard it. While recording, a bar covers the composer (its parent must be
// `relative`). The file is named voice-<timestamp>.<ext> so the thread can
// show it as a voice message with a player.
export function VoiceRecorder({
  onSend,
  disabled,
}: {
  onSend: (file: File) => Promise<void>
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const recRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunks = useRef<Blob[]>([])
  const sendOnStop = useRef(false)

  function release() {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    recRef.current = null
    setRecording(false)
    setSeconds(0)
  }

  // Leaving the chat while recording discards the recording.
  useEffect(
    () => () => {
      sendOnStop.current = false
      const rec = recRef.current
      if (rec && rec.state !== 'inactive') rec.stop()
      streamRef.current?.getTracks().forEach((track) => track.stop())
    },
    [],
  )

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => {
    if (recording && seconds >= MAX_SECONDS) stop(true)
  })

  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => setError(null), 5000)
    return () => window.clearTimeout(timer)
  }, [error])

  async function begin() {
    setError(null)
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(t('voiceUnsupported'))
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch {
      setError(t('callMicDenied'))
      return
    }
    const mime = pickMime()
    let rec: MediaRecorder
    try {
      rec = mime
        ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 48_000 })
        : new MediaRecorder(stream, { audioBitsPerSecond: 48_000 })
    } catch {
      stream.getTracks().forEach((track) => track.stop())
      setError(t('voiceUnsupported'))
      return
    }
    // Each recorder owns its chunks: a late event from a previous recorder must
    // never leak into this recording (it corrupted the WebM header).
    const ownChunks: Blob[] = []
    chunks.current = ownChunks
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) ownChunks.push(e.data)
    }
    rec.onstop = () => {
      const type = (rec.mimeType || mime || 'audio/webm').split(';')[0]
      const blob = new Blob(ownChunks, { type })
      const shouldSend = sendOnStop.current
      sendOnStop.current = false
      release()
      if (shouldSend && blob.size > 0) {
        const file = new File(
          [blob],
          `voice-${Date.now()}.${extensionFor(type)}`,
          { type },
        )
        void onSend(file)
      }
    }
    streamRef.current = stream
    recRef.current = rec
    // Periodic chunks avoid keeping one ever-growing encoded blob in memory.
    rec.start(1000)
    setSeconds(0)
    setRecording(true)
  }

  function stop(send: boolean) {
    // Very short taps are treated as accidental and discarded.
    sendOnStop.current = send && seconds >= 1
    const rec = recRef.current
    if (rec && rec.state !== 'inactive') rec.stop()
    else release()
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void begin()}
        disabled={disabled}
        aria-label={t('voiceMessage')}
        title={t('voiceMessage')}
        className="rounded-full bg-primary p-2.5 text-primary-foreground hover:opacity-90 disabled:opacity-40"
      >
        <Mic className="size-5" />
      </button>

      {error && (
        <p
          role="alert"
          className="absolute inset-x-0 bottom-full bg-card px-4 py-1.5 text-center text-xs font-medium text-destructive"
        >
          {error}
        </p>
      )}

      {recording && (
        <div className="absolute inset-0 z-10 flex items-center gap-3 bg-card px-3 sm:px-5">
          <button
            type="button"
            onClick={() => stop(false)}
            aria-label={t('cancel')}
            title={t('cancel')}
            className="rounded-full p-2.5 text-destructive hover:bg-accent"
          >
            <Trash2 className="size-5" />
          </button>
          <div className="flex flex-1 items-center justify-center gap-2" role="status">
            <span className="size-2.5 animate-pulse rounded-full bg-destructive" />
            <span className="text-sm text-muted-foreground">
              {t('voiceRecording')}
            </span>
            <span dir="ltr" className="font-medium tabular-nums">
              {formatTime(seconds)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => stop(true)}
            aria-label={t('send')}
            title={t('send')}
            className="rounded-full bg-primary p-2.5 text-primary-foreground hover:opacity-90"
          >
            <Send className="size-5 rtl:-scale-x-100" />
          </button>
        </div>
      )}
    </>
  )
}
