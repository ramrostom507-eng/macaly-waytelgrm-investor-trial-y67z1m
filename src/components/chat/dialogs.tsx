import { useNavigate } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n, type TKey } from '@/lib/i18n'
import { normalizePhone } from '@/lib/phone'
import { PhoneField, phoneFromValue, usePhoneValue } from './phone-field'
import { ContactPicker, contactLabel } from './contacts-dialog'
import { Avatar, Modal, inputClass, primaryButtonClass } from './ui-bits'
import type { Id } from '../../../convex/_generated/dataModel'

export function NewChatDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const startDirect = useMutation(api.conversations.startDirect)
  const [phoneValue, setPhoneValue] = usePhoneValue()
  const [error, setError] = useState<TKey | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const typedPhone = phoneValue.typed.trim()
    if (!phoneValue.iso && !/^(\+|00)/.test(typedPhone)) {
      return setError(typedPhone ? 'errNoCountry' : 'errInvalidPhone')
    }
    const composed = phoneFromValue(phoneValue)
    const phone = composed ? normalizePhone(composed) : null
    if (!phone) return setError('errInvalidPhone')
    setBusy(true)
    try {
      const res = await startDirect({ phone })
      if (res.status === 'ok') {
        onClose()
        await navigate({
          to: '/c/$conversationId',
          params: { conversationId: res.conversationId },
        })
      } else if (res.status === 'not_found') setError('errNotFound')
      else if (res.status === 'self') setError('errSelf')
      else if (res.status === 'unavailable') setError('errUnavailable')
      else setError('errInvalidPhone')
    } catch {
      setError('errGeneric')
    } finally {
      setBusy(false)
    }
  }

  const contacts = useQuery(api.contacts.list)
  async function openContact(phone: string) {
    setError(null)
    const res = await startDirect({ phone })
    if (res.status === 'ok') {
      onClose()
      await navigate({ to: '/c/$conversationId', params: { conversationId: res.conversationId } })
    } else setError(res.status === 'unavailable' ? 'errUnavailable' : 'errNotFound')
  }

  return (
    <Modal title={t('newChat')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="nc-phone">
            {t('phone')}
          </label>
          <PhoneField
            id="nc-phone"
            autoFocus
            value={phoneValue}
            onChange={setPhoneValue}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t('phoneHint')}</p>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {t(error)}
          </p>
        )}
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy ? t('pleaseWait') : t('startChat')}
        </button>
      </form>
      {contacts && contacts.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{t('chooseContacts')}</h3>
          <ul className="max-h-48 space-y-1 overflow-y-auto">
            {contacts.map((c) => (
              <li key={c.userId}>
                <button
                  type="button"
                  onClick={() => void openContact(c.phone)}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-start hover:bg-accent"
                >
                  <Avatar name={contactLabel(c)} src={c.avatarUrl} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium" dir="auto">{contactLabel(c)}</span>
                    <span className="block truncate text-xs text-muted-foreground" dir="ltr">{c.phone}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}

export function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const createGroup = useMutation(api.conversations.createGroup)
  const createAvatarUpload = useAction(api.appFiles.createAvatarUpload)
  const finalizeGroupAvatar = useAction(api.profile.finalizeGroupAvatar)
  const [groupPhoto, setGroupPhoto] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [phones, setPhones] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const togglePicked = (p: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      next.has(p) ? next.delete(p) : next.add(p)
      return next
    })
  const [error, setError] = useState<TKey | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setMissing([])
    const list = [
      ...new Set([
        ...phones.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean),
        ...picked,
      ]),
    ]
    if (!title.trim()) return setError('errGroupTitle')
    if (list.length === 0) return setError('errGroupNoMembers')
    setBusy(true)
    try {
      const res = await createGroup({ title, phones: list })
      if (res.status === 'ok') {
        if (groupPhoto) {
          let bitmap: ImageBitmap | null = null
          try {
            bitmap = await createImageBitmap(groupPhoto)
            const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(1, Math.round(bitmap.width * scale))
            canvas.height = Math.max(1, Math.round(bitmap.height * scale))
            const context = canvas.getContext('2d')
            if (!context) throw new Error('Image processing failed')
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
            const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Image processing failed')), 'image/jpeg', 0.82))
            if (blob.size > 1_500_000) throw new Error('Group photo is too large')
            const grant = await createAvatarUpload({ fileSize: blob.size })
            const put = await fetch(grant.uploadUrl, { method: grant.method, headers: grant.headers, body: blob })
            if (!put.ok && put.status !== 412) throw new Error('Photo upload failed')
            const saved = await finalizeGroupAvatar({ conversationId: res.conversationId, fileId: grant.fileId })
            if (!saved.ok) throw new Error('Photo could not be saved')
          } finally { bitmap?.close() }
        }
        onClose()
        await navigate({
          to: '/c/$conversationId',
          params: { conversationId: res.conversationId },
        })
      } else if (res.status === 'missing') {
        setError('errGroupMissing')
        setMissing(res.missing)
      } else if (res.status === 'no_title') setError('errGroupTitle')
      else if (res.status === 'no_members') setError('errGroupNoMembers')
      else setError('errGeneric')
    } catch {
      setError('errGeneric')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={t('newGroup')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="ng-title">
            {t('groupName')}
          </label>
          <input
            id="ng-title"
            autoFocus
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="ng-photo">{lang === 'ar' ? 'صورة المجموعة (اختياري)' : 'Group photo (optional)'}</label>
          <input id="ng-photo" type="file" accept="image/*" className="w-full text-sm" onChange={event => setGroupPhoto(event.target.files?.[0] ?? null)} />
          {groupPhoto && <p className="mt-1 text-xs text-muted-foreground">{groupPhoto.name}</p>}
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t('chooseContacts')}</p>
          <ContactPicker selected={picked} onToggle={togglePicked} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="ng-phones">
            {t('groupPhones')}
          </label>
          <textarea
            id="ng-phones"
            dir="ltr"
            rows={4}
            className={`${inputClass} text-start`}
            value={phones}
            onChange={(e) => setPhones(e.target.value)}
            placeholder={'+966501234567\n+14155550123'}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            {t('groupPhonesHint')}
          </p>
        </div>
        {error && (
          <div role="alert" className="text-sm font-medium text-destructive">
            <p>{t(error)}</p>
            {missing.length > 0 && (
              <p dir="ltr" className="mt-1 text-start font-normal">
                {missing.join(', ')}
              </p>
            )}
          </div>
        )}
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy ? t('pleaseWait') : t('create')}
        </button>
      </form>
    </Modal>
  )
}

/** Group admins add people from their contacts or by phone number. */
export function AddMembersDialog({
  conversationId,
  memberIds,
  onClose,
}: {
  conversationId: Id<'conversations'>
  memberIds: string[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const addMembers = useMutation(api.conversations.addMembers)
  const [phones, setPhones] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<TKey | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const [done, setDone] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const toggle = (p: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      next.has(p) ? next.delete(p) : next.add(p)
      return next
    })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setMissing([])
    const list = [
      ...new Set([
        ...phones.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean),
        ...picked,
      ]),
    ]
    if (list.length === 0) return setError('errGroupNoMembers')
    setBusy(true)
    try {
      const res = await addMembers({ conversationId, phones: list })
      if (res.status === 'ok') setDone(res.added)
      else if (res.status === 'missing') {
        setError('errGroupMissing')
        setMissing(res.missing)
      } else if (res.status === 'nothing_to_add') setError('errNothingToAdd')
      else if (res.status === 'forbidden') setError('errNotAdmin')
      else setError('errGroupAdd')
    } catch {
      setError('errGeneric')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <Modal title={t('addPeople')} onClose={onClose}>
        <p className="mb-2 text-sm font-medium">{t('peopleAdded')}</p>
        <ul className="mb-3 list-disc ps-5 text-sm" dir="auto">
          {done.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
        <button type="button" onClick={onClose} className={primaryButtonClass}>{t('close')}</button>
      </Modal>
    )
  }

  return (
    <Modal title={t('addPeople')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('addPeopleHint')}</p>
        <ContactPicker selected={picked} onToggle={toggle} excludeUserIds={memberIds} />
        <textarea
          dir="ltr"
          rows={3}
          className={`${inputClass} text-start`}
          value={phones}
          onChange={(e) => setPhones(e.target.value)}
          placeholder={'+966501234567\n+14155550123'}
          aria-label={t('groupPhones')}
        />
        {error && (
          <div role="alert" className="text-sm font-medium text-destructive">
            <p>{t(error)}</p>
            {missing.length > 0 && (
              <p dir="ltr" className="mt-1 text-start font-normal">{missing.join(', ')}</p>
            )}
          </div>
        )}
        <button type="submit" disabled={busy} className={primaryButtonClass}>
          {busy ? t('pleaseWait') : t('addAction')}
        </button>
      </form>
    </Modal>
  )
}
