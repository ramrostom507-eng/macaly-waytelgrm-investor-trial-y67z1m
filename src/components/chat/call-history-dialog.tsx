import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useQuery } from 'convex/react'
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Users, Video } from 'lucide-react'
import { api } from '../../../convex/_generated/api'
import { useI18n } from '@/lib/i18n'
import { Avatar, Modal } from './ui-bits'

export function CallHistoryDialog({ onClose, onConference }: { onClose: () => void; onConference?: () => void }) {
  const { lang } = useI18n()
  const navigate = useNavigate()
  const calls = useQuery(api.calls.history)
  const ar = lang === 'ar'
  const [filter, setFilter] = useState<'all' | 'missed'>('all')
  const visibleCalls = calls?.filter(call => filter === 'all' || call.status === 'missed') ?? []
  const missedCount = calls?.filter(call => call.status === 'missed').length ?? 0
  const label = (status: string, direction: string) => {
    if (status === 'missed') return ar ? 'مكالمة فائتة' : 'Missed call'
    if (status === 'declined') return ar ? 'مكالمة مرفوضة' : 'Declined call'
    return direction === 'outgoing' ? (ar ? 'مكالمة صادرة' : 'Outgoing call') : (ar ? 'مكالمة واردة' : 'Incoming call')
  }
  const duration = (ms: number) => {
    const total = Math.floor(ms / 1000)
    return total >= 3600
      ? [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60].map(n => String(n).padStart(2, '0')).join(':')
      : [Math.floor(total / 60), total % 60].map(n => String(n).padStart(2, '0')).join(':')
  }

  return (
    <Modal title={ar ? 'سجل المكالمات' : 'Call history'} onClose={onClose}>
      {onConference && (
        <button type="button" onClick={onConference}
          className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">
          <Users className="size-4" />
          {ar ? 'مكالمة جماعية جديدة' : 'New group call'}
        </button>
      )}
      <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-muted p-1">
        <button type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'} className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${filter === 'all' ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
          {ar ? 'الكل' : 'All'}
        </button>
        <button type="button" onClick={() => setFilter('missed')} aria-pressed={filter === 'missed'} className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${filter === 'missed' ? 'bg-background text-destructive shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
          {ar ? `الفائتة (${missedCount})` : `Missed (${missedCount})`}
        </button>
      </div>
      {calls === undefined ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{ar ? 'جارٍ التحميل…' : 'Loading…'}</p>
      ) : calls === null || visibleCalls.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{ar ? (filter === 'missed' ? 'لا توجد مكالمات فائتة' : 'لا توجد مكالمات سابقة') : (filter === 'missed' ? 'No missed calls' : 'No previous calls')}</p>
      ) : (
        <ul className="max-h-[65dvh] divide-y divide-border overflow-y-auto">
          {visibleCalls.map(call => {
            const missed = call.status === 'missed'
            const Icon = missed ? PhoneMissed : call.direction === 'outgoing' ? PhoneOutgoing : PhoneIncoming
            return (
              <li key={call._id}>
                <button type="button" onClick={() => { onClose(); if (call.conversationId) void navigate({ to: '/c/$conversationId', params: { conversationId: call.conversationId } }) }}
                  className="flex w-full items-center gap-3 px-1 py-3 text-start hover:bg-accent/50">
                  <Avatar name={call.otherName} src={call.otherAvatarUrl || undefined} size={42} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold" dir="auto">{call.otherName}</span>
                    <span className={`mt-0.5 flex items-center gap-1 text-xs ${missed ? 'text-destructive' : 'text-muted-foreground'}`}>
                      <Icon className="size-3.5" />
                      {label(call.status, call.direction)}
                      <span>·</span>
                      {call.mode === 'video' ? <Video className="size-3.5" /> : <Phone className="size-3.5" />}
                      {call.mode === 'video' ? (ar ? 'فيديو' : 'Video') : (ar ? 'صوت' : 'Audio')}
                      {call.durationMs > 0 && <><span>·</span><span dir="ltr">{duration(call.durationMs)}</span></>}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground" dir="auto">{new Date(call.startedAt).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}
