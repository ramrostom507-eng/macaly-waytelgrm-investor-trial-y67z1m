import { useQuery } from 'convex/react'
import { Phone, Video } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n } from '@/lib/i18n'
import { useCall } from './call-provider'

/** Shown inside a group while a group call is running and you are not in it yet. */
export function GroupCallBadge({ conversationId }: { conversationId: Id<'conversations'> }) {
  const { t } = useI18n()
  const state = useQuery(api.calls.activeGroupCall, { conversationId })
  const { joinGroupCall, busy } = useCall()
  if (!state || !state.active || state.joined) return null
  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-primary/10 px-4 py-2 text-sm">
      {state.mode === 'video' ? <Video className="size-4 shrink-0 text-primary" /> : <Phone className="size-4 shrink-0 text-primary" />}
      <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
        {t('callGroupActive')} · {state.participants} {t('callParticipantsCount')}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void joinGroupCall(conversationId)}
        className="shrink-0 rounded-full bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {t('callJoin')}
      </button>
    </div>
  )
}
