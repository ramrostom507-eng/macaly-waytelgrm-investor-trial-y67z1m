import { useQuery } from 'convex/react'
import { Check, Phone, Video } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n } from '@/lib/i18n'
import { useCall } from './call-provider'
import { Avatar, Modal } from './ui-bits'

const MAX_INVITEES = 7

/** Pick several contacts and call them together, without creating a group chat. */
export function ConferenceDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const contacts = useQuery(api.contacts.list)
  const { startConference, busy } = useCall()
  const [selected, setSelected] = useState<Id<'users'>[]>([])
  const [search, setSearch] = useState('')

  const list = (contacts ?? []).filter((contact) => {
    const needle = search.trim().toLowerCase()
    if (!needle) return true
    return `${contact.alias} ${contact.name} ${contact.phone}`.toLowerCase().includes(needle)
  })

  const toggle = (id: Id<'users'>) =>
    setSelected((current) =>
      current.includes(id)
        ? current.filter((value) => value !== id)
        : current.length >= MAX_INVITEES ? current : [...current, id],
    )

  async function begin(mode: 'audio' | 'video') {
    if (!selected.length || busy) return
    if (await startConference(selected, mode)) onClose()
  }

  const footer = (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground" dir="ltr">{selected.length}/{MAX_INVITEES}</span>
      <button type="button" disabled={!selected.length || busy} onClick={() => void begin('audio')}
        className="ms-auto flex items-center gap-2 rounded-full bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground disabled:opacity-40">
        <Phone className="size-4" />{t('callVoice')}
      </button>
      <button type="button" disabled={!selected.length || busy} onClick={() => void begin('video')}
        className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-40">
        <Video className="size-4" />{t('callVideo')}
      </button>
    </div>
  )

  return (
    <Modal title={t('callConference')} onClose={onClose} footer={footer}>
      <p className="mb-2 text-xs text-muted-foreground">{t('callConferencePick')}</p>
      <input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('callConferenceSearch')}
        className="mb-2 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        dir="auto"
      />
      {contacts === undefined ? null : list.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('callConferenceNone')}</p>
      ) : (
        <ul className="max-h-[50dvh] divide-y divide-border overflow-y-auto">
          {list.map((contact) => {
            const on = selected.includes(contact.userId)
            const label = contact.alias || contact.name || contact.phone
            return (
              <li key={contact.userId}>
                <button type="button" onClick={() => toggle(contact.userId)} aria-pressed={on}
                  className="flex w-full items-center gap-3 px-1 py-2.5 text-start hover:bg-accent/50">
                  <Avatar name={label} src={contact.avatarUrl || undefined} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold" dir="auto">{label}</span>
                    <span className="block truncate text-xs text-muted-foreground" dir="ltr">{contact.phone}</span>
                  </span>
                  <span className={`flex size-6 items-center justify-center rounded-full border ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border'}`}>
                    {on && <Check className="size-4" />}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}
