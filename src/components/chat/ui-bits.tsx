import { Languages, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { hueFrom, initialsOf } from '@/lib/phone'

export function Avatar({
  name,
  size = 44,
  group = false,
  src,
}: {
  name: string
  size?: number
  group?: boolean
  src?: string
}) {
  const hue = hueFrom(name || '?')
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        onError={() => setBroken(true)}
        className="shrink-0 rounded-full object-cover select-none"
        style={{ width: size, height: size }}
        draggable={false}
      />
    )
  }
  return (
    <div
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.38,
        backgroundColor: `hsl(${hue} 52% ${group ? 38 : 46}%)`,
      }}
    >
      {initialsOf(name)}
    </div>
  )
}

export function LangButton({ className = '' }: { className?: string }) {
  const { t, toggleLang } = useI18n()
  return (
    <button
      type="button"
      onClick={toggleLang}
      className={`inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-accent ${className}`}
    >
      <Languages className="size-4" aria-hidden />
      {t('language')}
    </button>
  )
}

export function Modal({
  title,
  onClose,
  children,
  hideClose = false,
  footer,
  dirty = false,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  hideClose?: boolean
  /** Pinned below the scrolling content, always visible and tappable. */
  footer?: React.ReactNode
  /** Unsaved edits: the backdrop stops closing, Esc/X ask before discarding. */
  dirty?: boolean
}) {
  const { t } = useI18n()

  // On phones the on-screen keyboard shrinks the *visual* viewport but not the
  // layout viewport, so follow the visual one to keep the footer on screen.
  const [vv, setVv] = useState<{ top: number; height: number } | null>(null)
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    const update = () => setVv({ top: v.offsetTop, height: v.height })
    update()
    v.addEventListener('resize', update)
    v.addEventListener('scroll', update)
    return () => {
      v.removeEventListener('resize', update)
      v.removeEventListener('scroll', update)
    }
  }, [])

  const requestClose = useCallback(() => {
    if (dirty && !window.confirm(t('discardChanges'))) return
    onClose()
  }, [dirty, onClose, t])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  return (
    <div
      className="fixed inset-x-0 z-50 flex items-end justify-center bg-foreground/40 sm:items-center sm:p-4"
      style={vv ? { top: vv.top, height: vv.height } : { top: 0, bottom: 0 }}
      onMouseDown={(e) => {
        // A tap outside never throws away unsaved edits.
        if (e.target === e.currentTarget && !dirty) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex max-h-[94%] w-full flex-col overflow-hidden rounded-t-2xl bg-card text-card-foreground shadow-xl sm:max-w-md sm:rounded-2xl">
        <div className="flex shrink-0 items-center justify-between px-5 pt-5 pb-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          {!hideClose && (
            <button
              type="button"
              onClick={requestClose}
              aria-label={t('close')}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-accent"
            >
              <X className="size-5" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer ? (
          <div className="safe-bottom shrink-0 border-t border-border bg-card px-5 pt-3 pb-3">
            {footer}
          </div>
        ) : (
          <div className="safe-bottom shrink-0" />
        )}
      </div>
    </div>
  )
}

export const inputClass =
  'w-full rounded-xl border border-input bg-background px-3.5 py-3 text-base text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/30'

export const primaryButtonClass =
  'inline-flex w-full items-center justify-center rounded-xl bg-primary px-4 py-3 text-base font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50'
