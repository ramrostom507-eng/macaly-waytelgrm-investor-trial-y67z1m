import { Check } from 'lucide-react'
import { useState } from 'react'
import { CHAT_THEME_IDS, normalizeChatTheme, type ChatThemeId } from '../../../convex/chatThemes'
import { useI18n } from '@/lib/i18n'
import { Modal, primaryButtonClass } from './ui-bits'

/**
 * Calm chat backgrounds. The colours live in styles.css (`[data-chat-theme="<id>"]`, light and dark);
 * they change ONLY the background, never the message bubbles. Each conversation has its own
 * background, saved on the server per person (so it survives reopening the app, a refresh, signing
 * out and in, and a new device).
 */
export const CHAT_BACKGROUNDS = [
  { id: 'default', ar: 'نعناعي', en: 'Mint' },
  { id: 'ocean', ar: 'محيطي', en: 'Ocean' },
  { id: 'forest', ar: 'غابة', en: 'Forest' },
  { id: 'sunset', ar: 'غروب', en: 'Sunset' },
  { id: 'lavender', ar: 'لافندر', en: 'Lavender' },
  { id: 'sand', ar: 'رملي', en: 'Sand' },
  { id: 'rose', ar: 'وردي هادئ', en: 'Rose' },
  { id: 'aqua', ar: 'تركوازي', en: 'Aqua' },
] as const satisfies readonly { id: ChatThemeId; ar: string; en: string }[]

export type ChatBackgroundId = (typeof CHAT_BACKGROUNDS)[number]['id']

export function isChatBackgroundId(value: unknown): value is ChatBackgroundId {
  return CHAT_BACKGROUNDS.some((b) => b.id === value)
}

/** The chat surface: applies this conversation's background to everything inside it. */
export function ChatSurface({ theme, className, children }: { theme?: string | null; className?: string; children: React.ReactNode }) {
  return (
    <div data-chat-theme={normalizeChatTheme(theme)} className={className}>
      {children}
    </div>
  )
}

/**
 * Save the background of one conversation. Succeeds only if the server reports it stored exactly the
 * requested background: a backend that silently falls back to "default" (or returns no value) is a
 * failure, never a successful save.
 */
export async function saveChatBackground<TId>(
  update: (args: { conversationId: TId; chatTheme: string }) => Promise<{ status: string; chatTheme?: string } | null | undefined>,
  conversationId: TId,
  theme: ChatThemeId,
): Promise<void> {
  const res = await update({ conversationId, chatTheme: theme })
  if (res?.status !== 'ok' || res.chatTheme !== theme) throw new Error('BACKGROUND_NOT_SAVED')
}

/** Swatches plus a live preview with the real bubble classes. Controlled: nothing is saved here. */
export function ChatBackgroundPicker({ value, onChange }: { value: ChatBackgroundId; onChange: (id: ChatBackgroundId) => void }) {
  const { lang } = useI18n()
  const ar = lang === 'ar'
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label={ar ? 'خلفية المحادثة' : 'Chat background'} className="grid grid-cols-4 gap-2">
        {CHAT_BACKGROUNDS.map((item) => {
          const active = value === item.id
          const name = ar ? item.ar : item.en
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={name}
              onClick={() => onChange(item.id)}
              className="flex flex-col items-center gap-1.5 rounded-xl p-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                data-chat-theme={item.id}
                className={`flex size-12 items-center justify-center rounded-full border-2 bg-chat-bg ${active ? 'border-primary' : 'border-border'}`}
              >
                {active && <Check className="size-5 text-primary" aria-hidden />}
              </span>
              <span className={active ? 'font-semibold' : 'text-muted-foreground'}>{name}</span>
            </button>
          )
        })}
      </div>

      {/* Live preview. Physical layout (dir=ltr) like the real chat: sent right, received left. */}
      <div dir="ltr" aria-hidden data-chat-theme={value} className="space-y-2 rounded-xl bg-chat-bg p-3">
        <div className="flex justify-start">
          <span dir="auto" className="message-bubble message-bubble-in inline-block rounded-2xl bg-bubble-in px-3 py-1.5 text-sm text-bubble-in-foreground shadow-sm">
            {ar ? 'مرحباً! كيف حالك؟' : 'Hi! How are you?'}
          </span>
        </div>
        <div className="flex justify-end">
          <span dir="auto" className="message-bubble message-bubble-out inline-block rounded-2xl bg-bubble-out px-3 py-1.5 text-sm text-bubble-out-foreground shadow-sm">
            {ar ? 'بخير، شكراً 💚' : 'Great, thanks 💚'}
          </span>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {ar ? 'تنطبق هذه الخلفية على هذه المحادثة فقط.' : 'This background applies to this conversation only.'}
      </p>
    </div>
  )
}

/** Dialog for ONE conversation: choose, preview, then "Save". Stays open and says so if saving fails. */
export function ChatBackgroundDialog({
  current,
  onSave,
  onClose,
}: {
  current: string | null | undefined
  onSave: (theme: ChatThemeId) => Promise<void>
  onClose: () => void
}) {
  const { lang } = useI18n()
  const ar = lang === 'ar'
  const saved = normalizeChatTheme(current)
  const [draft, setDraft] = useState<ChatThemeId>(saved)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const dirty = draft !== saved

  const save = async () => {
    if (saving) return
    if (!dirty) {
      onClose()
      return
    }
    setSaving(true)
    setFailed(false)
    try {
      await onSave(draft)
      onClose()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={ar ? 'خلفية هذه المحادثة' : 'Chat background'}
      onClose={onClose}
      dirty={dirty}
      footer={
        <div className="space-y-2">
          {failed && (
            <p role="alert" className="text-center text-xs text-destructive">
              {ar ? 'تعذّر حفظ الخلفية. حاول مرة أخرى.' : 'Could not save the background. Try again.'}
            </p>
          )}
          <button type="button" className={primaryButtonClass} disabled={saving} onClick={() => void save()}>
            {saving ? (ar ? 'جارٍ الحفظ…' : 'Saving…') : ar ? 'حفظ الخلفية' : 'Save background'}
          </button>
        </div>
      }
    >
      <ChatBackgroundPicker value={draft} onChange={setDraft} />
    </Modal>
  )
}

export { CHAT_THEME_IDS }
