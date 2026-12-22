import { useAction, useConvex, useMutation, useQuery } from 'convex/react'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n, type TKey } from '@/lib/i18n'
import { Avatar, Modal, inputClass, primaryButtonClass } from './ui-bits'

const VIEW = 280 // crop square, in CSS pixels
const OUT = 512 // saved avatar size, in pixels

type Offset = { x: number; y: number }
type Notice = { kind: 'ok' | 'error' | 'info'; key: TKey } | null

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Wait (briefly) for the browser to report it is online again. */
async function untilOnline(maxMs = 5000) {
  const start = Date.now()
  while (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (Date.now() - start > maxMs) return
    await sleep(300)
  }
}

class RejectedError extends Error {}

function Cropper({
  file,
  onCancel,
  onDone,
}: {
  file: File
  onCancel: () => void
  onDone: (blob: Blob) => void
}) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [bmp, setBmp] = useState<ImageBitmap | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const drag = useRef<{ x: number; y: number; start: Offset } | null>(null)

  useEffect(() => {
    let cancelled = false
    createImageBitmap(file)
      .then((b) => !cancelled && setBmp(b))
      .catch(() => !cancelled && setUnreadable(true))
    return () => {
      cancelled = true
    }
  }, [file])

  const base = bmp ? VIEW / Math.min(bmp.width, bmp.height) : 1
  const scale = base * zoom

  function clamp(o: Offset, s = scale): Offset {
    if (!bmp) return o
    const maxX = Math.max(0, (bmp.width * s - VIEW) / 2)
    const maxY = Math.max(0, (bmp.height * s - VIEW) / 2)
    return {
      x: Math.min(maxX, Math.max(-maxX, o.x)),
      y: Math.min(maxY, Math.max(-maxY, o.y)),
    }
  }

  function paint(ctx: CanvasRenderingContext2D, ratio: number, o: Offset) {
    if (!bmp) return
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, VIEW * ratio, VIEW * ratio)
    const w = bmp.width * scale * ratio
    const h = bmp.height * scale * ratio
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(
      bmp,
      (VIEW * ratio) / 2 - w / 2 + o.x * ratio,
      (VIEW * ratio) / 2 - h / 2 + o.y * ratio,
      w,
      h,
    )
  }

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !bmp) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = VIEW * dpr
    canvas.height = VIEW * dpr
    paint(ctx, dpr, clamp(offset))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bmp, zoom, offset])

  function exportBlob() {
    const out = document.createElement('canvas')
    out.width = OUT
    out.height = OUT
    const ctx = out.getContext('2d')
    if (!ctx) return
    paint(ctx, OUT / VIEW, clamp(offset))
    out.toBlob((blob) => blob && onDone(blob), 'image/jpeg', 0.9)
  }

  return (
    <Modal
      title={t('adjustPhoto')}
      onClose={onCancel}
      footer={
        unreadable ? undefined : (
          <button
            type="button"
            disabled={!bmp}
            onClick={exportBlob}
            className={primaryButtonClass}
          >
            {t('usePhoto')}
          </button>
        )
      }
    >
      {unreadable ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t('photoUnreadable')}
        </p>
      ) : (
        <div className="flex flex-col items-center gap-4">
          <div
            className="relative overflow-hidden rounded-xl bg-muted"
            style={{ width: VIEW, height: VIEW, touchAction: 'none' }}
          >
            <canvas
              ref={canvasRef}
              style={{ width: VIEW, height: VIEW, cursor: 'grab' }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId)
                drag.current = { x: e.clientX, y: e.clientY, start: clamp(offset) }
              }}
              onPointerMove={(e) => {
                const d = drag.current
                if (!d) return
                setOffset(
                  clamp({
                    x: d.start.x + (e.clientX - d.x),
                    y: d.start.y + (e.clientY - d.y),
                  }),
                )
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full"
              style={{ boxShadow: '0 0 0 999px hsl(var(--card) / 0.72)' }}
            />
          </div>
          <p className="text-center text-xs text-muted-foreground">
            {t('adjustHint')}
          </p>
          <label className="flex w-full items-center gap-3 text-sm">
            <span className="shrink-0">{t('zoom')}</span>
            <input
              type="range"
              min={1}
              max={4}
              step={0.01}
              value={zoom}
              onChange={(e) => {
                const z = Number(e.target.value)
                setZoom(z)
                setOffset((o) => clamp(o, base * z))
              }}
              className="w-full accent-primary"
            />
          </label>
        </div>
      )}
    </Modal>
  )
}

export function ProfileDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const convex = useConvex()
  const me = useQuery(api.users.me)
  const updateProfile = useMutation(api.users.updateProfile)
  const createAvatarUpload = useAction(api.appFiles.createAvatarUpload)
  const finalizeAvatar = useAction(api.profile.finalizeAvatar)
  const removeAvatar = useAction(api.profile.removeAvatar)

  const [name, setName] = useState('')
  const [bio, setBio] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [picked, setPicked] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const [hasCamera, setHasCamera] = useState(false)
  const galleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (me && !loaded) {
      setName(me.name)
      setBio(me.bio)
      setLoaded(true)
    }
  }, [me, loaded])

  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current)
    },
    [],
  )

  // The camera shortcut only exists on touch devices; on a computer the gallery
  // picker already offers every file, so showing both would be a duplicate.
  useEffect(() => {
    setHasCamera(window.matchMedia('(pointer: coarse)').matches)
  }, [])

  const dirty =
    loaded && !!me && (name.trim() !== me.name || bio.trim() !== me.bio)

  /** True when the server already holds this exact file as the avatar. */
  async function alreadySaved(fileId: string | null): Promise<boolean> {
    if (!fileId) return false
    try {
      const fresh = await convex.query(api.users.me, {})
      return !!fresh && fresh.avatarUrl.includes(fileId)
    } catch {
      return false
    }
  }

  async function uploadAvatar(blob: Blob) {
    setPicked(null)
    setBusy(true)
    setNotice({ kind: 'info', key: 'photoSaving' })

    // The grant is created once and reused on retry, so a retry can never
    // create a second file. The current photo is only replaced by the server
    // after finalize succeeds.
    let grant: Awaited<ReturnType<typeof createAvatarUpload>> | null = null
    const attempt = async () => {
      if (!grant) grant = await createAvatarUpload({ fileSize: blob.size })
      const put = await fetch(grant.uploadUrl, {
        method: grant.method,
        headers: grant.headers,
        body: blob,
      })
      // 412 = this exact upload already landed (the first response was lost).
      if (!put.ok && put.status !== 412) throw new Error('upload failed')
      const res = await finalizeAvatar({ fileId: grant.fileId })
      if (!res.ok) throw new RejectedError('rejected')
    }

    try {
      try {
        await attempt()
      } catch (first) {
        if (first instanceof RejectedError) throw first
        // Temporary problem: say so, wait for the network, then try once more.
        setNotice({ kind: 'info', key: 'photoRetrying' })
        await untilOnline()
        await sleep(1500)
        const fileId = (grant as { fileId: string } | null)?.fileId ?? null
        if (!(await alreadySaved(fileId))) {
          try {
            await attempt()
          } catch (second) {
            if (second instanceof RejectedError) throw second
            const id = (grant as { fileId: string } | null)?.fileId ?? null
            if (!(await alreadySaved(id))) throw second
          }
        }
      }
      setNotice({ kind: 'ok', key: 'photoUpdated' })
    } catch {
      setNotice({ kind: 'error', key: 'photoFailedFinal' })
    } finally {
      setBusy(false)
    }
  }

  async function removePhoto() {
    setBusy(true)
    setNotice(null)
    try {
      await removeAvatar({})
      setNotice({ kind: 'ok', key: 'photoRemoved' })
    } catch {
      setNotice({ kind: 'error', key: 'photoFailed' })
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    setNotice(null)
    if (!name.trim()) return setNotice({ kind: 'error', key: 'errNameRequired' })
    if (bio.trim().length > 140) {
      return setNotice({ kind: 'error', key: 'errBioLong' })
    }
    setBusy(true)
    try {
      const res = await updateProfile({ name, bio })
      if (res.ok) {
        setNotice({ kind: 'ok', key: 'profileSaved' })
        closeTimer.current = setTimeout(onClose, 900)
      } else {
        setNotice({ kind: 'error', key: 'saveFailed' })
      }
    } catch {
      setNotice({ kind: 'error', key: 'saveFailed' })
    } finally {
      setBusy(false)
    }
  }

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) setPicked(file)
  }

  const photoBtn =
    'inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent disabled:opacity-50'

  const noticeClass =
    notice?.kind === 'ok'
      ? 'text-online'
      : notice?.kind === 'error'
        ? 'text-destructive'
        : 'text-muted-foreground'

  return (
    <>
      <Modal
        title={t('profile')}
        onClose={onClose}
        dirty={dirty}
        footer={
          <div className="space-y-2">
            <p
              role={notice?.kind === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`min-h-5 text-sm font-medium ${noticeClass}`}
            >
              {notice ? t(notice.key) : ''}
            </p>
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className={primaryButtonClass}
            >
              {busy ? t('pleaseWait') : t('save')}
            </button>
          </div>
        }
      >
        <div className="space-y-5">
          <div className="flex flex-col items-center gap-3">
            <Avatar name={name || me?.name || '?'} src={me?.avatarUrl} size={96} />
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => galleryRef.current?.click()}
                className={photoBtn}
              >
                <ImagePlus className="size-4" aria-hidden />
                {t('choosePhoto')}
              </button>
              {hasCamera && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => cameraRef.current?.click()}
                  className={photoBtn}
                >
                  <Camera className="size-4" aria-hidden />
                  {t('takePhoto')}
                </button>
              )}
              {me?.avatarUrl && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removePhoto()}
                  className={`${photoBtn} text-destructive`}
                >
                  <Trash2 className="size-4" aria-hidden />
                  {t('removePhoto')}
                </button>
              )}
            </div>
            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={onFile}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="user"
              className="hidden"
              onChange={onFile}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="pf-name">
              {t('name')}
            </label>
            <input
              id="pf-name"
              className={inputClass}
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="pf-bio">
              {t('bio')}
            </label>
            <textarea
              id="pf-bio"
              rows={3}
              dir="auto"
              className={inputClass}
              value={bio}
              maxLength={140}
              placeholder={t('bioPlaceholder')}
              onChange={(e) => setBio(e.target.value)}
            />
            <p className="mt-1 text-end text-xs text-muted-foreground">
              {bio.length}/140
            </p>
          </div>
        </div>
      </Modal>
      {picked && (
        <Cropper
          file={picked}
          onCancel={() => setPicked(null)}
          onDone={(blob) => void uploadAvatar(blob)}
        />
      )}
    </>
  )
}
