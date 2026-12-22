/**
 * Emoji grid shared by the composer picker and the message-reaction picker.
 *
 * Why this exists (the "shaking" bug): the old grids were 256px wide with eight
 * 32px buttons, so every cell (~26px) was narrower than its button. The content
 * overflowed sideways, and because `overflow-y: auto` also makes the x axis
 * scrollable, a finger resting on the panel dragged it left and right. On top
 * of that, tapping a button stole focus from the textarea, so the keyboard
 * closed and re-opened on every tap and the layout jumped.
 *
 * Fixes: buttons fill their cell (`w-full`), the panel never scrolls sideways,
 * scroll is contained inside the panel, and mouse-down is cancelled so the text
 * field keeps focus (no keyboard flicker).
 */
export function EmojiPanel<T extends string>({
  emojis,
  onPick,
  itemLabel,
  label,
  role,
  className = '',
  maxHeight = 'max-h-52',
}: {
  emojis: readonly T[]
  onPick: (emoji: T) => void
  itemLabel: (emoji: T) => string
  label?: string
  role?: 'dialog'
  /** Positioning classes from the caller (absolute, z-index, margins). */
  className?: string
  maxHeight?: string
}) {
  return (
    <div
      role={role}
      aria-label={label}
      className={`grid w-72 max-w-[calc(100vw-1.5rem)] touch-pan-y grid-cols-8 gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border border-border bg-card p-2 shadow-xl ${maxHeight} ${className}`}
    >
      {emojis.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={itemLabel(emoji)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(emoji)}
          className="flex h-9 w-full items-center justify-center rounded-lg text-xl leading-none hover:bg-accent active:bg-accent"
        >
          {emoji}
        </button>
      ))}
    </div>
  )
}
