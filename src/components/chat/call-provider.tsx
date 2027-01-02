import { useAction, useMutation, useQuery } from 'convex/react'
import type { LocalVideoTrack, RemoteVideoTrack, Room } from 'livekit-client'
import { Languages, Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2 } from 'lucide-react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n } from '@/lib/i18n'
import { Avatar } from './ui-bits'
import { getCallRingtoneSettings, playCallRingtone } from '@/lib/call-ringtones'

// Loaded on the first call. Set in joinRoom before any room exists.
let lk: typeof import('livekit-client')

type Mode = 'audio' | 'video'
type ConnState = 'new' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed' | 'duplicate'
type RemotePerson = { identity: string; name: string; video: RemoteVideoTrack | LocalVideoTrack | null }
type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } }
type SpeechRecognitionEventLike = { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }
type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike
  webkitSpeechRecognition?: new () => SpeechRecognitionLike
}
type CallApi = {
  startCall: (conversationId: Id<'conversations'>, mode: Mode) => Promise<void>
  startGroupCall: (conversationId: Id<'conversations'>, mode: Mode) => Promise<void>
  joinGroupCall: (conversationId: Id<'conversations'>) => Promise<void>
  /** Ad-hoc call with people picked from contacts (no chat is created). */
  startConference: (userIds: Id<'users'>[], mode: Mode) => Promise<boolean>
  busy: boolean
}

const CONNECT_TIMEOUT_MS = 25_000
const MAX_JOIN_ATTEMPTS = 4

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`${label} timed out`)), ms)
    promise.then(
      (value) => { window.clearTimeout(timer); resolve(value) },
      (error) => { window.clearTimeout(timer); reject(error) },
    )
  })
}

const CallContext = createContext<CallApi | null>(null)

export function useCall(): CallApi {
  const ctx = useContext(CallContext)
  if (!ctx) throw new Error('useCall must be used inside CallProvider')
  return ctx
}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { t, lang } = useI18n()
  const tRef = useRef(t)
  tRef.current = t
  const current = useQuery(api.calls.current)
  const start = useMutation(api.calls.start)
  const startGroup = useMutation(api.calls.startGroup)
  const joinGroup = useMutation(api.calls.joinGroup)
  const startConferenceMutation = useMutation(api.calls.startConference)
  const answer = useMutation(api.calls.answer)
  const decline = useMutation(api.calls.decline)
  const endCall = useMutation(api.calls.end)
  const getLiveKitToken = useAction(api.livekit.getToken)
  const me = useQuery(api.users.me)
  const translateLiveCaption = useAction(api.callTranslation.translate)
  const captions = useQuery(api.callTranslation.list, current?.status === 'active' ? { callId: current.callId } : 'skip')
  const [liveTranslateEnabled, setLiveTranslateEnabled] = useState(false)
  const [speakTranslations, setSpeakTranslations] = useState(false)
  const lastSpokenCaption = useRef<string | null>(null)

  const roomRef = useRef<Room | null>(null)
  const joiningCallRef = useRef<string | null>(null)
  const activeCallRef = useRef<{ callId: Id<'calls'>; mode: Mode } | null>(null)
  const joinRoomRef = useRef<(callId: Id<'calls'>, mode: Mode) => Promise<void>>(async () => undefined)
  const audioHostRef = useRef<HTMLDivElement>(null)
  const connStateRef = useRef<ConnState>('new')
  const hadCall = useRef(false)
  const [localVideo, setLocalVideo] = useState<LocalVideoTrack | null>(null)
  const [remotePeople, setRemotePeople] = useState<RemotePerson[]>([])
  const [connState, setConnState] = useState<ConnState>('new')
  const [connectedAt, setConnectedAt] = useState<number | null>(null)
  const [muted, setMuted] = useState(false)
  const [camOff, setCamOff] = useState(false)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [publishError, setPublishError] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [answering, setAnswering] = useState(false)
  const [ending, setEnding] = useState(false)
  const [dismissedCallId, setDismissedCallId] = useState<Id<'calls'> | null>(null)
  const [slow, setSlow] = useState(false)

  const updateConn = useCallback((next: ConnState) => {
    connStateRef.current = next
    setConnState(next)
  }, [])

  // The room is the source of truth: rebuild the participant list from it on every event.
  const syncRemote = useCallback((room: Room) => {
    if (roomRef.current !== room) return
    setRemotePeople(Array.from(room.remoteParticipants.values()).map((participant) => {
      const publication = participant.getTrackPublication(lk.Track.Source.Camera)
      const video = publication && publication.isSubscribed && !publication.isMuted
        ? publication.videoTrack ?? null
        : null
      return { identity: participant.identity, name: participant.name || '', video }
    }))
  }, [])

  const syncLocal = useCallback((room: Room) => {
    if (roomRef.current !== room) return
    const publication = room.localParticipant.getTrackPublication(lk.Track.Source.Camera)
    setLocalVideo(publication && !publication.isMuted ? publication.videoTrack ?? null : null)
  }, [])

  const teardown = useCallback(() => {
    joiningCallRef.current = null
    const room = roomRef.current
    roomRef.current = null
    if (room) void room.disconnect()
    audioHostRef.current?.replaceChildren()
    setLocalVideo(null)
    setRemotePeople([])
    updateConn('new')
    setConnectedAt(null)
    setMuted(false)
    setCamOff(false)
    setSoundBlocked(false)
    setPublishError(false)
  }, [updateConn])

  useEffect(() => {
    if (current) {
      hadCall.current = true
      return
    }
    if (current === null && hadCall.current) {
      hadCall.current = false
      teardown()
    }
  }, [current, teardown])

  useEffect(() => teardown, [teardown])

  // Publishing the mic/camera must never eject the person from the room: a
  // failure only raises a banner with a retry button.
  const publishLocal = useCallback(async (room: Room, mode: Mode) => {
    const local = room.localParticipant
    const attempt = async (enable: () => Promise<unknown>) => {
      for (let i = 0; i < 3; i += 1) {
        if (roomRef.current !== room) return false
        try {
          await enable()
          return true
        } catch (error) {
          console.warn('LiveKit publish failed', error)
          if (lk.MediaDeviceFailure.getFailure(error)) {
            setNotice(tRef.current('callMicDenied'))
            return false // permission denied / no device: retrying will not help
          }
          await sleep(1500)
        }
      }
      return false
    }
    const micOk = local.isMicrophoneEnabled || await attempt(() => local.setMicrophoneEnabled(true))
    if (roomRef.current !== room) return
    setMuted(!micOk)
    let camOk = true
    if (mode === 'video') {
      camOk = local.isCameraEnabled || await attempt(() => local.setCameraEnabled(true))
      if (roomRef.current !== room) return
      setCamOff(!camOk)
    }
    setPublishError(!micOk || !camOk)
    syncLocal(room)
  }, [syncLocal])

  const buildRoom = useCallback((callId: Id<'calls'>) => {
    const room = new lk.Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    const sync = () => { syncRemote(room); syncLocal(room) }
    room
      .on(lk.RoomEvent.ParticipantConnected, sync)
      .on(lk.RoomEvent.ParticipantDisconnected, sync)
      .on(lk.RoomEvent.ParticipantNameChanged, sync)
      .on(lk.RoomEvent.TrackPublished, sync)
      .on(lk.RoomEvent.TrackUnpublished, sync)
      .on(lk.RoomEvent.TrackMuted, sync)
      .on(lk.RoomEvent.TrackUnmuted, sync)
      .on(lk.RoomEvent.LocalTrackPublished, sync)
      .on(lk.RoomEvent.LocalTrackUnpublished, sync)
      .on(lk.RoomEvent.TrackSubscribed, (track) => {
        // Remote audio is attached to real media elements in every call mode,
        // so people are heard in video calls too (and adaptive streaming works).
        if (track.kind === lk.Track.Kind.Audio) audioHostRef.current?.appendChild(track.attach())
        sync()
      })
      .on(lk.RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === lk.Track.Kind.Audio) track.detach().forEach((element) => element.remove())
        sync()
      })
      .on(lk.RoomEvent.AudioPlaybackStatusChanged, () => setSoundBlocked(!room.canPlaybackAudio))
      .on(lk.RoomEvent.Reconnecting, () => { if (roomRef.current === room) updateConn('reconnecting') })
      .on(lk.RoomEvent.Reconnected, () => {
        if (roomRef.current !== room) return
        updateConn('connected')
        sync()
      })
      .on(lk.RoomEvent.Disconnected, (reason) => {
        if (roomRef.current !== room) return // we closed it ourselves
        roomRef.current = null
        joiningCallRef.current = null
        audioHostRef.current?.replaceChildren()
        setRemotePeople([])
        setLocalVideo(null)
        if (reason === lk.DisconnectReason.DUPLICATE_IDENTITY) {
          // The same account joined from another tab/device. Do not fight it by
          // reconnecting automatically: let the person choose (retry button).
          updateConn('duplicate')
          setNotice(tRef.current('callElsewhere'))
          return
        }
        const active = activeCallRef.current
        if (
          !active || active.callId !== callId ||
          reason === lk.DisconnectReason.CLIENT_INITIATED ||
          reason === lk.DisconnectReason.PARTICIPANT_REMOVED ||
          reason === lk.DisconnectReason.ROOM_DELETED
        ) {
          updateConn('disconnected')
          return
        }
        updateConn('reconnecting')
        void joinRoomRef.current(active.callId, active.mode) // fresh token + new room
      })
    return room
  }, [syncRemote, syncLocal, updateConn])

  const joinRoom = useCallback(async (callId: Id<'calls'>, mode: Mode) => {
    if (joiningCallRef.current === callId || roomRef.current) return
    joiningCallRef.current = callId
    updateConn(connectedAtRefHasValue.current ? 'reconnecting' : 'connecting')
    setNotice(null)
    setPublishError(false)
    for (let attempt = 1; ; attempt += 1) {
      if (joiningCallRef.current !== callId) return
      let room: Room | null = null
      try {
        const [credentials, livekit] = await Promise.all([getLiveKitToken({ callId }), import('livekit-client')])
        lk = livekit
        if (joiningCallRef.current !== callId) return
        room = buildRoom(callId)
        roomRef.current = room
        await withTimeout(room.connect(credentials.url, credentials.token), CONNECT_TIMEOUT_MS, 'connect')
        if (joiningCallRef.current !== callId || roomRef.current !== room) {
          await room.disconnect().catch(() => undefined)
          return
        }
        updateConn('connected')
        setConnectedAt((previous) => previous ?? Date.now())
        syncRemote(room)
        syncLocal(room)
        void room.startAudio().catch(() => undefined)
        setSoundBlocked(!room.canPlaybackAudio)
        void publishLocal(room, mode) // in the background: never blocks or ends the join
        return
      } catch (error) {
        console.error('LiveKit call connection failed', error)
        if (room) {
          if (roomRef.current === room) roomRef.current = null
          void room.disconnect().catch(() => undefined)
        }
        if (joiningCallRef.current !== callId) return
        const message = error instanceof Error ? error.message : ''
        const terminal = /not a participant|not configured/i.test(message) || attempt >= MAX_JOIN_ATTEMPTS
        if (terminal) {
          updateConn('failed')
          setNotice(/not a participant/i.test(message) ? tRef.current('callFailed') : tRef.current('callNetworkHint'))
          joiningCallRef.current = null
          return
        }
        updateConn('reconnecting')
        await sleep(Math.min(1000 * 2 ** (attempt - 1), 8000))
      }
    }
  }, [buildRoom, getLiveKitToken, publishLocal, syncLocal, syncRemote, updateConn])

  const connectedAtRefHasValue = useRef(false)
  connectedAtRefHasValue.current = connectedAt !== null
  joinRoomRef.current = joinRoom

  useEffect(() => {
    activeCallRef.current = current && current.status === 'active'
      ? { callId: current.callId, mode: current.mode }
      : null
  }, [current?.callId, current?.status, current?.mode])

  useEffect(() => {
    if (!current || current.status !== 'active') return
    void joinRoom(current.callId, current.mode)
  }, [current?.callId, current?.status, current?.mode, joinRoom])

  // Network came back after a failed/lost connection: rejoin by itself.
  useEffect(() => {
    const onOnline = () => {
      const active = activeCallRef.current
      if (!active || roomRef.current || joiningCallRef.current) return
      if (connStateRef.current === 'failed' || connStateRef.current === 'disconnected') {
        void joinRoomRef.current(active.callId, active.mode)
      }
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  const startCall = useCallback(async (conversationId: Id<'conversations'>, mode: Mode) => {
    if (current || starting) return
    setNotice(null)
    setStarting(true)
    try {
      const result = await start({ conversationId, mode })
      if (!result.ok) {
        setNotice(result.reason === 'busy' ? t('callBusy') : t('callFailed'))
        return
      }
      // The caller joins only after the callee accepts and the call becomes active.
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t('callFailed'))
    } finally {
      setStarting(false)
    }
  }, [current, starting, start, t])

  const joinGroupCall = useCallback(async (conversationId: Id<'conversations'>) => {
    if (starting) return
    setNotice(null)
    setStarting(true)
    try {
      const result = await joinGroup({ conversationId })
      if (!result.ok) setNotice(result.reason === 'busy' ? t('callBusy') : t('callFailed'))
    } catch (error) {
      console.error('joinGroup failed', error)
      setNotice(t('callFailed'))
    } finally {
      setStarting(false)
    }
  }, [starting, joinGroup, t])

  const startGroupCall = useCallback(async (conversationId: Id<'conversations'>, mode: Mode) => {
    if (current || starting) return
    setNotice(null)
    setStarting(true)
    try {
      const result = await startGroup({ conversationId, mode })
      if (!result.ok) {
        if (result.reason === 'already_active') {
          // A call is already running in this group: join it instead of starting another.
          const joined = await joinGroup({ conversationId })
          if (!joined.ok) setNotice(joined.reason === 'busy' ? t('callBusy') : t('callFailed'))
        } else {
          setNotice(result.reason === 'too_many' ? t('callGroupLimit') : t('callBusy'))
        }
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t('callFailed'))
    } finally {
      setStarting(false)
    }
  }, [current, starting, startGroup, joinGroup, t])

  const startConference = useCallback(async (userIds: Id<'users'>[], mode: Mode) => {
    if (current || starting) return false
    setNotice(null)
    setStarting(true)
    try {
      const result = await startConferenceMutation({ userIds, mode })
      if (!result.ok) {
        setNotice(
          result.reason === 'too_many' ? t('callGroupLimit')
            : result.reason === 'no_invitees' ? t('callFailed')
              : t('callBusy'),
        )
        return false
      }
      return true
    } catch (error) {
      console.error('startConference failed', error)
      setNotice(t('callFailed'))
      return false
    } finally {
      setStarting(false)
    }
  }, [current, starting, startConferenceMutation, t])

  async function accept() {
    if (!current || current.role !== 'callee' || answering) return
    setNotice(null)
    setAnswering(true)
    try {
      const result = await answer({ callId: current.callId })
      if (!result.ok) setNotice(t('callFailed'))
    } catch (error) {
      console.error('Accept call failed', error)
      setNotice(t('callFailed'))
    } finally {
      setAnswering(false)
    }
  }

  async function hangUp() {
    if (!current || ending) return
    const callId = current.callId
    setNotice(null)
    setEnding(true)
    // Stop local microphone/camera/audio immediately; do not make the user
    // wait for the network round-trip before leaving the call screen.
    setDismissedCallId(callId)
    teardown()
    try {
      const result = await endCall({ callId })
      if (!result?.ok) {
        setDismissedCallId(null)
        setNotice(t('callFailed'))
        return
      }
    } catch (error) {
      console.error('End call failed', error)
      setDismissedCallId(null)
      setNotice(t('callFailed'))
    } finally {
      setEnding(false)
    }
  }

  async function toggleMute() {
    const next = !muted
    setMuted(next)
    try {
      await roomRef.current?.localParticipant.setMicrophoneEnabled(!next)
    } catch (error) {
      console.warn('toggle microphone failed', error)
      setMuted(true)
      setPublishError(true)
    }
  }

  async function toggleCamera() {
    const next = !camOff
    setCamOff(next)
    try {
      await roomRef.current?.localParticipant.setCameraEnabled(!next)
      if (roomRef.current) syncLocal(roomRef.current)
    } catch (error) {
      console.warn('toggle camera failed', error)
      setCamOff(true)
      setPublishError(true)
    }
  }

  function retryPublish() {
    const room = roomRef.current
    const active = activeCallRef.current
    if (!room || !active) return
    setPublishError(false)
    void publishLocal(room, active.mode)
  }

  function retryConnection() {
    const active = activeCallRef.current
    if (!active || roomRef.current) return
    joiningCallRef.current = null
    setNotice(null)
    void joinRoom(active.callId, active.mode)
  }

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 7000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const api_ = useMemo<CallApi>(
    () => ({ startCall, startGroupCall, joinGroupCall, startConference, busy: !!current || starting }),
    [startCall, startGroupCall, joinGroupCall, startConference, current, starting],
  )

  const callVisible = !!current && dismissedCallId !== current.callId
  const incoming = callVisible && current?.role === 'callee' && current.status === 'ringing'
  const outgoing = callVisible && current?.role === 'caller' && current.status === 'ringing'
  const inCall = callVisible && !!current && current.status === 'active'
  const role = current?.role
  const isRinging = current?.status === 'ringing'
  const title = current?.isConference ? t('callConferenceTitle') : current?.otherName ?? ''

  useEffect(() => {
    if (!role || !isRinging) return
    const Ctor = window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    let audio: AudioContext
    try { audio = new Ctor() } catch { return }
    const callee = role === 'callee'
    const settings = getCallRingtoneSettings()
    void audio.resume().catch(() => undefined)
    const ring = () => {
      playCallRingtone(audio, settings.tone, settings.volume)
      if (callee) navigator.vibrate?.([350, 150, 350, 150, 650])
    }
    ring()
    const timer = window.setInterval(ring, 2800)
    return () => {
      window.clearInterval(timer)
      if (callee) navigator.vibrate?.(0)
      void audio.close().catch(() => undefined)
    }
  }, [role, isRinging])

  useEffect(() => {
    setSlow(false)
    if (!current || current.status !== 'active' || connState === 'connected') return
    const timer = window.setTimeout(() => setSlow(true), 12000)
    return () => window.clearTimeout(timer)
  }, [current?.callId, current?.status, connState])

  // Only dismiss call notifications while the app is actually visible.
  // The call query also updates in the background; closing here unconditionally
  // hid the incoming-call notification before the person could see it.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    let cancelled = false
    const dismissVisibleCallNotifications = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const registration = await navigator.serviceWorker.getRegistration()
        if (cancelled || document.visibilityState !== 'visible') return
        const shown = await registration?.getNotifications()
        if (cancelled || document.visibilityState !== 'visible') return
        shown?.filter((notification) => notification.tag.startsWith('call-'))
          .forEach((notification) => notification.close())
      } catch {
        // Notification access can be unavailable in restricted browser contexts.
      }
    }
    void dismissVisibleCallNotifications()
    document.addEventListener('visibilitychange', dismissVisibleCallNotifications)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', dismissVisibleCallNotifications)
    }
  }, [current?.callId, current?.status])

  const activeCallId = current?.status === 'active' ? current.callId : null

  useEffect(() => {
    if (!liveTranslateEnabled || !activeCallId || connState !== 'connected' || muted) return
    const speechWindow = window as SpeechWindow
    const SpeechCtor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition
    if (!SpeechCtor) {
      setNotice(lang === 'ar' ? 'الترجمة الصوتية المباشرة غير مدعومة في هذا المتصفح.' : 'Live speech recognition is not supported in this browser.')
      setLiveTranslateEnabled(false)
      return
    }
    let disposed = false
    let restartAllowed = true
    let restartTimer: number | undefined
    const recognition = new SpeechCtor()
    recognition.lang = (me?.language || 'en').split('-')[0]
    recognition.continuous = true
    recognition.interimResults = false
    recognition.onresult = event => {
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        if (!result?.isFinal) continue
        const phrase = result[0]?.transcript?.trim()
        if (phrase) void translateLiveCaption({ callId: activeCallId, text: phrase }).catch(() => {
          if (!disposed) setNotice(lang === 'ar' ? 'تعذرت ترجمة جزء من المكالمة. تحقق من الاتصال.' : 'A call segment could not be translated. Check the connection.')
        })
      }
    }
    recognition.onerror = event => {
      if (disposed || event.error === 'no-speech' || event.error === 'aborted') return
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'audio-capture') {
        restartAllowed = false
        setLiveTranslateEnabled(false)
        setNotice(lang === 'ar'
          ? 'يلزم السماح للميكروفون واستخدام التعرّف الصوتي لترجمة المكالمة.'
          : 'Allow microphone access and speech recognition to translate the call.')
        return
      }
      setNotice(lang === 'ar' ? 'تعذرت ترجمة جزء من المكالمة. تحقق من الاتصال.' : 'A call segment could not be translated. Check the connection.')
    }
    recognition.onend = () => {
      if (!disposed && restartAllowed) restartTimer = window.setTimeout(() => {
        try { recognition.start() } catch { /* a start already in progress */ }
      }, 400)
    }
    try { recognition.start() } catch { setNotice(lang === 'ar' ? 'تعذّر تشغيل التعرّف على الكلام.' : 'Could not start speech recognition.') }
    return () => {
      disposed = true
      if (restartTimer !== undefined) window.clearTimeout(restartTimer)
      recognition.onend = null
      try { recognition.stop() } catch { /* already stopped */ }
    }
  }, [liveTranslateEnabled, activeCallId, connState, muted, me?.language, lang, translateLiveCaption])

  useEffect(() => {
    if (!activeCallId) {
      setLiveTranslateEnabled(false)
      setSpeakTranslations(false)
      lastSpokenCaption.current = null
    }
  }, [activeCallId])

  useEffect(() => {
    if (!speakTranslations || !captions?.length || !('speechSynthesis' in window)) return
    const latest = captions[0]
    if (!latest || lastSpokenCaption.current === latest._id) return
    lastSpokenCaption.current = latest._id
    const utterance = new SpeechSynthesisUtterance(latest.translatedText)
    utterance.lang = latest.targetLanguage
    window.speechSynthesis.speak(utterance)
  }, [captions, speakTranslations])

  let statusText = ''
  if (current?.role === 'caller' && current.status === 'ringing') statusText = t('callCalling')
  else if (connState === 'duplicate') statusText = t('callElsewhere')
  else if (connState === 'reconnecting') statusText = t('callReconnecting')
  else if (connState === 'failed' || connState === 'disconnected') statusText = t('callConnectionLost')
  else if (connState !== 'connected') statusText = t('callConnecting')

  const canRetryConnection = connState === 'failed' || connState === 'disconnected' || connState === 'duplicate'
  const gridCols = remotePeople.length <= 1 ? 'grid-cols-1' : remotePeople.length <= 4 ? 'grid-cols-2' : 'grid-cols-3'

  return (
    <CallContext.Provider value={api_}>
      {children}
      {/* Remote audio elements live here for the whole call, in every mode. */}
      <div ref={audioHostRef} className="sr-only" aria-hidden="true" />
      {notice && (
        <div role="status" className="fixed inset-x-4 top-4 z-[60] mx-auto max-w-sm rounded-xl bg-foreground px-4 py-3 text-center text-sm text-background shadow-lg">
          {notice}
        </div>
      )}
      {incoming && current && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-background px-6 py-16 text-foreground">
          <div className="flex flex-col items-center gap-4 pt-10 text-center">
            <Avatar name={current.otherName} src={current.otherAvatarUrl || undefined} size={112} />
            <h2 className="text-2xl font-semibold" dir="auto">{title}</h2>
            {current.isConference && <p className="text-sm text-muted-foreground" dir="auto">{current.otherName}</p>}
            <p className="text-muted-foreground">{current.mode === 'video' ? t('callIncomingVideo') : t('callIncomingVoice')}</p>
          </div>
          <div className="flex items-center gap-16">
            <RoundButton label={t('callDecline')} onClick={() => { void decline({ callId: current.callId }).catch((error) => { console.error('Decline call failed', error); setNotice(t('callFailed')) }) }} className="bg-destructive text-destructive-foreground">
              <PhoneOff className="size-7" />
            </RoundButton>
            <RoundButton label={t('callAccept')} onClick={() => void accept()} disabled={answering} className="bg-online text-primary-foreground">
              {current.mode === 'video' ? <Video className="size-7" /> : <Phone className="size-7" />}
            </RoundButton>
          </div>
        </div>
      )}
      {outgoing && current && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-background px-6 py-16 text-foreground">
          <div className="flex flex-col items-center gap-4 pt-10 text-center">
            <Avatar name={title} src={current.otherAvatarUrl || undefined} size={112} />
            <h2 className="text-2xl font-semibold" dir="auto">{title}</h2>
            <p role="status" className="text-sm font-medium text-primary">{t('callCalling')}</p>
          </div>
          <RoundButton label={ending ? (lang === 'ar' ? 'جارٍ إنهاء المكالمة…' : 'Ending call…') : t('callEnd')} onClick={() => void hangUp()} disabled={ending} className="bg-destructive text-destructive-foreground">
            <PhoneOff className="size-7" />
          </RoundButton>
        </div>
      )}
      {inCall && current && (
        <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background text-foreground">
          {current.mode === 'video' && (
            <div className={`absolute inset-0 grid auto-rows-fr gap-1 bg-muted p-1 ${gridCols}`}>
              {remotePeople.map((person, index) => {
                const label = person.name || `${t('callParticipant')} ${index + 1}`
                return (
                  <div key={person.identity} className="relative min-h-0 overflow-hidden rounded-lg bg-background">
                    {person.video
                      ? <VideoTile track={person.video} muted className="size-full object-cover" />
                      : <div className="flex size-full items-center justify-center"><Avatar name={label} size={72} /></div>}
                    <span className="absolute bottom-2 start-2 rounded-md bg-black/55 px-2 py-1 text-xs text-white" dir="auto">{label}</span>
                  </div>
                )
              })}
              {remotePeople.length === 0 && connState === 'connected' && (
                <p className="col-span-full flex items-center justify-center text-sm text-muted-foreground">{t('callWaitingOthers')}</p>
              )}
            </div>
          )}
          <div className="safe-top relative z-10 flex flex-col items-center gap-3 px-6 pt-12 text-center">
            {current.mode === 'audio' && <Avatar name={title} src={current.otherAvatarUrl || undefined} size={112} />}
            <div className="rounded-2xl bg-card/80 px-4 py-2 backdrop-blur">
              <h2 className="text-xl font-semibold" dir="auto">{title}</h2>
              <p className="text-sm text-muted-foreground">
                {statusText || (connectedAt ? <CallTimer since={connectedAt} /> : '')}
              </p>
              {current.isGroup && connState === 'connected' && (
                <p className="text-xs text-muted-foreground">{remotePeople.length + 1} {t('callParticipantsCount')}</p>
              )}
              {slow && connState !== 'connected' && <p className="mt-1 max-w-64 text-xs text-destructive">{t('callNetworkHint')}</p>}
            </div>
            {canRetryConnection && (
              <button type="button" onClick={retryConnection}
                className="rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground shadow-lg">
                {t('callRetryPublish')}
              </button>
            )}
            {publishError && connState === 'connected' && (
              <div className="flex max-w-72 flex-col items-center gap-2 rounded-2xl bg-card/90 px-4 py-3 text-xs backdrop-blur">
                <span dir="auto">{t('callPublishFailed')}</span>
                <button type="button" onClick={retryPublish}
                  className="rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground">
                  {t('callRetryPublish')}
                </button>
              </div>
            )}
            {soundBlocked && connState === 'connected' && (
              <button type="button" onClick={() => void roomRef.current?.startAudio()}
                className="flex items-center gap-2 rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background shadow-lg">
                <Volume2 className="size-4" />
                {t('callEnableSound')}
              </button>
            )}
          </div>
          {current.mode === 'video' && localVideo && (
            <VideoTile track={localVideo} muted className="absolute end-4 top-24 z-10 h-40 w-28 -scale-x-100 rounded-xl border border-border bg-muted object-cover shadow-lg" />
          )}
          {captions && captions.length > 0 && (
            <div className="absolute inset-x-4 bottom-28 z-20 mx-auto flex max-w-lg flex-col gap-1.5" aria-live="polite">
              {captions.slice(0, 3).reverse().map(caption => (
                <div key={caption._id} className="rounded-xl bg-black/75 px-3 py-2 text-center text-sm text-white shadow-lg backdrop-blur">
                  <span className="mb-0.5 block text-[10px] font-semibold text-white/70">{caption.speakerName}</span>
                  <span className="block text-[11px] text-white/65" dir="auto">{caption.originalText}</span>
                  <span className="block" dir="auto">{caption.translatedText}</span>
                </div>
              ))}
            </div>
          )}
          <div className="relative z-30 mt-auto flex items-center justify-center gap-3 px-3 pt-6" style={{ paddingBottom: 'max(2.5rem, env(safe-area-inset-bottom))' }}>
            <RoundButton label={muted ? t('callUnmute') : t('callMute')} onClick={() => void toggleMute()} className={muted ? 'bg-foreground text-background' : 'bg-secondary text-secondary-foreground'}>
              {muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
            </RoundButton>
            {current.mode === 'video' && (
              <RoundButton label={camOff ? t('callCameraOn') : t('callCameraOff')} onClick={() => void toggleCamera()} className={camOff ? 'bg-foreground text-background' : 'bg-secondary text-secondary-foreground'}>
                {camOff ? <VideoOff className="size-6" /> : <Video className="size-6" />}
              </RoundButton>
            )}
            <button type="button" aria-pressed={liveTranslateEnabled} onClick={() => setLiveTranslateEnabled(value => !value)} className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-semibold ${liveTranslateEnabled ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'}`}>
              <Languages className="size-5" />
              <span>{liveTranslateEnabled ? (lang === 'ar' ? 'الترجمة مفعّلة' : 'Translate on') : (lang === 'ar' ? 'ترجمة المكالمة' : 'Translate call')}</span>
              <span className="text-[9px] font-normal opacity-80">{lang === 'ar' ? 'فعّلها على الهاتفين' : 'Enable on both phones'}</span>
            </button>
            <button type="button" aria-pressed={speakTranslations} onClick={() => setSpeakTranslations(value => !value)} className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 text-[10px] font-semibold ${speakTranslations ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground'}`}>
              <Volume2 className="size-5" />
              {speakTranslations ? (lang === 'ar' ? 'إيقاف النطق' : 'Voice off') : (lang === 'ar' ? 'سماع الترجمة' : 'Speak translation')}
            </button>
            <RoundButton label={ending ? (lang === 'ar' ? 'جارٍ إنهاء المكالمة…' : 'Ending call…') : t('callEnd')} onClick={() => void hangUp()} disabled={ending} className="bg-destructive text-destructive-foreground">
              <PhoneOff className="size-6" />
            </RoundButton>
          </div>
        </div>
      )}
    </CallContext.Provider>
  )
}

function RoundButton({ label, onClick, className, children, disabled = false }: {
  label: string
  onClick: () => void
  className: string
  children: React.ReactNode
  disabled?: boolean
}) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={`pointer-events-auto touch-manipulation flex size-16 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 disabled:cursor-wait disabled:opacity-60 ${className}`}>
      {children}
    </button>
  )
}

// Video is attached through LiveKit (track.attach) so adaptive streaming knows
// the element is visible and keeps the video flowing.
function VideoTile({ track, muted, className }: {
  track: RemoteVideoTrack | LocalVideoTrack
  muted: boolean
  className: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    track.attach(element)
    return () => { track.detach(element) }
  }, [track])
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />
}

function CallTimer({ since }: { since: number }) {
  const [now, setNow] = useState(since)
  useEffect(() => {
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const total = Math.max(0, Math.floor((now - since) / 1000))
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return <span dir="ltr">{`${mm}:${ss}`}</span>
}
