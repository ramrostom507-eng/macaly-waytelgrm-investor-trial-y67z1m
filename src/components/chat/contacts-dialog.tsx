import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { MessageCircle, Pencil, Trash2, MoreVertical, Share2, ShieldBan, Flag, CheckSquare, Smartphone, UserPlus } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n, type TKey } from '@/lib/i18n'
import { normalizePhone } from '@/lib/phone'
import { PhoneField, phoneFromValue, usePhoneValue } from './phone-field'
import { Avatar, Modal, inputClass, primaryButtonClass } from './ui-bits'

export const contactLabel = (c: { alias: string; name: string; phone: string }) =>
  c.alias || c.name || c.phone

/** Pick people BY NAME from saved contacts and people you already chat with. */
export function ContactPicker({
  selected, onToggle, excludeUserIds = [],
}: {
  selected: Set<string>; onToggle: (phone: string) => void; excludeUserIds?: string[]
}) {
  const { t } = useI18n()
  const contacts = useQuery(api.contacts.list)
  const rows = (contacts ?? []).filter((c) => !excludeUserIds.includes(c.userId))
  if (contacts === undefined) return <p className="text-sm text-muted-foreground">{t('loading')}</p>
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{t('noContacts')}</p>
  return (
    <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
      {rows.map((c) => (
        <li key={c.userId}>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-accent">
            <input type="checkbox" checked={selected.has(c.phone)} onChange={() => onToggle(c.phone)} className="size-4" />
            <Avatar name={contactLabel(c)} src={c.avatarUrl} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium" dir="auto">{contactLabel(c)}</span>
              <span className="block truncate text-xs text-muted-foreground" dir="ltr">{c.phone}</span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

export function ContactsDialog({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const contacts = useQuery(api.contacts.list)
  const unregistered = useQuery(api.contacts.listUnregistered)
  const blocks = useQuery(api.safety.myBlocks)
  const add = useMutation(api.contacts.add)
  const remove = useMutation(api.contacts.remove)
  const removeUnregistered = useMutation(api.contacts.removeUnregistered)
  const setAlias = useMutation(api.contacts.setAlias)
  const startDirect = useMutation(api.conversations.startDirect)
  const deleteChat = useMutation(api.conversations.deleteChat)
  const blockUser = useMutation(api.safety.blockUser)
  const unblockUser = useMutation(api.safety.unblockUser)
  const reportUser = useMutation(api.safety.reportUser)

  const [phoneValue, setPhoneValue] = usePhoneValue()
  const [alias, setAliasText] = useState('')
  const [error, setError] = useState<TKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ id: Id<'users'>; text: string } | null>(null)
  const [menu, setMenu] = useState<NonNullable<typeof contacts>[number] | null>(null)
  const [reporting, setReporting] = useState<NonNullable<typeof contacts>[number] | null>(null)
  const [reportCategory, setReportCategory] = useState<'spam' | 'harassment' | 'scam' | 'inappropriate' | 'impersonation' | 'other'>('spam')
  const [reportDetails, setReportDetails] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [notice, setNotice] = useState('')

  const ar = lang === 'ar'
  const msg = (arText: string, enText: string) => ar ? arText : enText

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(null)
    const composed = phoneFromValue(phoneValue)
    const phone = composed ? normalizePhone(composed) : null
    if (!phone) return setError('errInvalidPhone')
    setBusy(true)
    try {
      const res = await add({ phone, alias })
      if (res.status === 'ok' || res.status === 'pending') {
        setAliasText(''); setPhoneValue({ ...phoneValue, typed: '' })
        if (res.status === 'pending') setNotice(msg('تم حفظ الرقم. سيظهر كجهة اتصال بانتظار انضمامه إلى واي تلغرم.', 'Number saved. This contact is waiting to join WAYTELGRM.'))
      }
      else if (res.status === 'self') setError('errSelf')
      else setError('errInvalidPhone')
    } catch { setError('errGeneric') } finally { setBusy(false) }
  }

  async function pickFromPhone() {
    const nativeWindow = window as Window & {
      WaytelgrmNative?: { pickContact: (callbackId: string) => void }
      __waytelgrmContactsCallbacks?: Record<string, (name: string, phone: string) => void>
    }
    const picker = (navigator as Navigator & { contacts?: { select: (properties: string[], options: { multiple: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>> } }).contacts
    if (!picker?.select && nativeWindow.WaytelgrmNative?.pickContact) {
      const callbackId = `contact-${Date.now()}`
      const callbacks = nativeWindow.__waytelgrmContactsCallbacks ?? (nativeWindow.__waytelgrmContactsCallbacks = {})
      callbacks[callbackId] = (contactName, rawPhone) => {
        delete callbacks[callbackId]
        if (!rawPhone.trim()) {
          setNotice(msg('لم يتم اختيار جهة اتصال برقم هاتف.', 'No phone contact was selected.'))
          return
        }
        const normalized = normalizePhone(rawPhone)
        setAliasText(contactName)
        setPhoneValue({ iso: null, typed: normalized || rawPhone })
        setNotice(normalized
          ? msg('تمت تعبئة الاسم والرقم. اضغط «إضافة جهة اتصال» للحفظ.', 'Name and number filled in. Tap “Add contact” to save.')
          : msg('تم جلب الرقم. اختر الدولة أو أدخل الرقم مع رمز الدولة.', 'Contact received. Choose a country or enter the country code.'))
      }
      nativeWindow.WaytelgrmNative.pickContact(callbackId)
      return
    }
    if (!picker?.select) {
      setNotice(msg('اختيار جهات الاتصال غير مدعوم في هذا المتصفح. يمكنك إدخال الرقم يدوياً.', 'Contact picking is not supported here. You can enter the number manually.'))
      return
    }
    try {
      const picked = await picker.select(['name', 'tel'], { multiple: false })
      const person = picked?.[0] as unknown as {
        name?: string | string[]
        tel?: string | string[] | Array<{ value?: string }>
        phone?: string | string[]
        phoneNumbers?: Array<string | { value?: string }>
      } | undefined
      if (!person) {
        setNotice(msg('لم يتم اختيار جهة اتصال.', 'No contact was selected.'))
        return
      }
      const firstText = (value: unknown): string => {
        if (typeof value === 'string') return value.trim()
        if (Array.isArray(value)) {
          const first = value[0]
          if (typeof first === 'string') return first.trim()
          if (first && typeof first === 'object' && 'value' in first) {
            const nested = (first as { value?: unknown }).value
            return typeof nested === 'string' ? nested.trim() : ''
          }
        }
        return ''
      }
      const rawPhone = firstText(person.tel) || firstText(person.phone) || firstText(person.phoneNumbers)
      const contactName = firstText(person.name)
      if (!rawPhone) {
        setNotice(msg('تم اختيار جهة الاتصال لكن المتصفح لم يُرجع رقم الهاتف. جرّب اختيار جهة أخرى أو أدخل الرقم يدوياً.', 'The contact was selected, but the browser did not provide its phone number. Try another contact or enter it manually.'))
        return
      }
      const normalized = normalizePhone(rawPhone)
      if (!normalized) {
        setNotice(msg('تم جلب الرقم لكن تعذّر اعتماده. اختر الدولة أو أدخل الرقم مع رمز الدولة.', 'The phone number was received but could not be validated. Choose the country or enter it with the country code.'))
        setPhoneValue({ iso: null, typed: rawPhone })
        if (contactName) setAliasText(contactName)
        return
      }
      setAliasText(contactName)
      setPhoneValue({ iso: null, typed: normalized })
      setNotice(msg('تمت تعبئة الاسم والرقم. اضغط «إضافة جهة اتصال» للحفظ.', 'Name and number filled in. Tap “Add contact” to save.'))
    } catch (e) { if (e instanceof Error && e.name !== 'AbortError') setNotice(msg('تعذّر فتح جهات الاتصال', 'Could not open contacts')) }
  }

  async function inviteUnregistered(c: NonNullable<typeof unregistered>[number]) {
    const text = msg('انضم إليّ على واي تلغرم للتواصل والترجمة التلقائية: ' + c.phone, 'Join me on WAYTELGRM for messaging with automatic translation: ' + c.phone)
    try {
      if (navigator.share) await navigator.share({ title: 'WAYTELGRM', text })
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); setNotice(msg('تم نسخ نص الدعوة', 'Invitation text copied')) }
      else setNotice(msg('المشاركة غير مدعومة على هذا الجهاز', 'Sharing is not supported on this device'))
    } catch (e) { if (e instanceof Error && e.name !== 'AbortError') setNotice(msg('تعذّرت المشاركة', 'Could not share invitation')) }
  }

  async function chat(phone: string) {
    const res = await startDirect({ phone })
    if (res.status === 'ok') {
      onClose()
      await navigate({ to: '/c/$conversationId', params: { conversationId: res.conversationId } })
    } else setNotice(msg('تعذّر فتح المحادثة', 'Could not open chat'))
  }

  async function shareContact(c: NonNullable<typeof contacts>[number]) {
    const text = `${contactLabel(c)}\n${c.phone}`
    try {
      if (navigator.share) await navigator.share({ title: contactLabel(c), text })
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); setNotice(msg('تم نسخ بيانات جهة الاتصال', 'Contact details copied')) }
      else setNotice(msg('المشاركة غير مدعومة على هذا الجهاز', 'Sharing is not supported on this device'))
    } catch (e) {
      if (e instanceof Error && e.name !== 'AbortError') setNotice(msg('تعذّرت المشاركة', 'Could not share contact'))
    }
    setMenu(null)
  }

  async function removeContact(c: NonNullable<typeof contacts>[number]) {
    await remove({ contactUserId: c.userId })
    setMenu(null)
  }

  async function hideChat(c: NonNullable<typeof contacts>[number]) {
    if (!c.conversationId) { setNotice(msg('لا توجد محادثة سابقة لهذا الشخص', 'There is no existing chat with this person')); return }
    const result = await deleteChat({ conversationId: c.conversationId })
    if (result.status === 'ok') setNotice(msg('حُذفت المحادثة من قائمتك فقط', 'Chat removed from your list only'))
    setMenu(null)
  }

  async function toggleBlock(c: NonNullable<typeof contacts>[number]) {
    const isBlocked = (blocks ?? []).includes(c.userId)
    const result = isBlocked ? await unblockUser({ userId: c.userId }) : await blockUser({ userId: c.userId })
    if (result.ok) setNotice(isBlocked ? msg('تم إلغاء الحظر', 'User unblocked') : msg('تم حظر المستخدم', 'User blocked'))
    else setNotice(result.error === 'FEATURE_DISABLED' ? msg('ميزة الحظر غير مفعّلة حالياً من الإدارة', 'Blocking is currently disabled by the administrator') : msg('تعذّر تنفيذ الإجراء', 'Action could not be completed'))
    setMenu(null)
  }

  async function submitReport(e: React.FormEvent) {
    e.preventDefault()
    if (!reporting) return
    const result = await reportUser({ reportedId: reporting.userId, category: reportCategory, details: reportDetails })
    if (result.ok) { setNotice(msg('تم إرسال البلاغ للمراجعة', 'Report submitted for review')); setReporting(null); setReportDetails('') }
    else setNotice(result.error === 'FEATURE_DISABLED' ? msg('ميزة الإبلاغ غير مفعّلة حالياً من الإدارة', 'Reporting is currently disabled by the administrator') : msg('تعذّر إرسال البلاغ', 'Could not submit report'))
  }

  const saved = (contacts ?? []).filter((c) => c.saved)
  const others = (contacts ?? []).filter((c) => !c.saved)
  const allRows = contacts ?? []

  async function bulkRemove() {
    const rows = allRows.filter((c) => selected.includes(c.userId) && c.saved)
    for (const c of rows) await remove({ contactUserId: c.userId })
    setSelected([]); setNotice(msg('تم حذف جهات الاتصال المحددة فقط', 'Selected contacts removed'))
  }
  async function bulkDeleteChats() {
    const rows = allRows.filter((c) => selected.includes(c.userId) && c.conversationId)
    for (const c of rows) if (c.conversationId) await deleteChat({ conversationId: c.conversationId })
    setSelected([]); setNotice(msg('تم حذف المحادثات المحددة من قائمتك فقط', 'Selected chats removed from your list only'))
  }

  const Row = ({ c }: { c: NonNullable<typeof contacts>[number] }) => {
    const ed = editing?.id === c.userId ? editing : null
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const isBlocked = (blocks ?? []).includes(c.userId)
    return (
      <li
        className="flex items-center gap-2 rounded-lg px-1 py-2 hover:bg-accent/40"
        onContextMenu={(e) => { e.preventDefault(); setMenu(c) }}
        onTouchStart={() => { longPressTimer.current = setTimeout(() => setMenu(c), 550) }}
        onTouchEnd={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current) }}
        onTouchMove={() => { if (longPressTimer.current) clearTimeout(longPressTimer.current) }}
      >
        {selected.length > 0 && <input aria-label={msg('تحديد جهة الاتصال', 'Select contact')} type="checkbox" checked={selected.includes(c.userId)} onChange={() => setSelected((s) => s.includes(c.userId) ? s.filter((x) => x !== c.userId) : [...s, c.userId])} className="size-4" />}
        <Avatar name={contactLabel(c)} src={c.avatarUrl} size={40} />
        <div className="min-w-0 flex-1">
          {ed ? (
            <form className="flex gap-1" onSubmit={async (e) => { e.preventDefault(); await setAlias({ contactUserId: c.userId, alias: ed.text }); setEditing(null) }}>
              <input autoFocus className={`${inputClass} py-1 text-sm`} value={ed.text} onChange={(e) => setEditing({ id: c.userId, text: e.target.value })} maxLength={60} />
              <button type="submit" className="px-2 text-sm font-medium text-primary">{t('save')}</button>
            </form>
          ) : (
            <>
              <p className="truncate font-medium" dir="auto">{contactLabel(c)}</p>
              <p className="truncate text-xs text-muted-foreground" dir="ltr">{c.phone}{isBlocked ? ` · ${msg('محظور', 'Blocked')}` : ''}</p>
            </>
          )}
        </div>
        <button type="button" aria-label={t('startChat')} title={t('startChat')} onClick={() => void chat(c.phone)} className="rounded-full p-2 hover:bg-accent"><MessageCircle className="size-4" /></button>
        <button type="button" aria-label={msg('خيارات جهة الاتصال', 'Contact options')} title={msg('خيارات جهة الاتصال', 'Contact options')} onClick={() => setMenu(c)} className="rounded-full p-2 hover:bg-accent"><MoreVertical className="size-4" /></button>
      </li>
    )
  }

  return (
    <Modal title={t('contacts')} onClose={onClose}>
      <form onSubmit={submit} className="mb-4 space-y-2">
        <h3 className="text-sm font-semibold">{t('addContact')}</h3>
        <PhoneField id="ct-phone" value={phoneValue} onChange={setPhoneValue} />
        <input className={inputClass} placeholder={t('contactName')} value={alias} onChange={(e) => setAliasText(e.target.value)} maxLength={60} />
        {error && <p role="alert" className="text-sm font-medium text-destructive">{t(error)}</p>}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="submit" disabled={busy} className={`${primaryButtonClass} flex-1`}>{busy ? t('pleaseWait') : t('addContact')}</button>
          <button type="button" onClick={() => void pickFromPhone()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-medium hover:bg-accent"><Smartphone className="size-4" />{msg('اختيار من جهات اتصال الهاتف', 'Choose from phone contacts')}</button>
        </div>
      </form>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => { setSelected(selected.length ? [] : allRows.map((c) => c.userId)) }} className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1.5 text-xs">
          <CheckSquare className="size-4" /> {selected.length ? msg('إلغاء التحديد', 'Clear selection') : msg('تحديد متعدد', 'Select multiple')}
        </button>
        {selected.length > 0 && <div className="flex gap-2">
          <button type="button" onClick={() => void bulkRemove()} className="rounded-lg border border-border px-2 py-1.5 text-xs">{msg('حذف جهات الاتصال', 'Remove contacts')}</button>
          <button type="button" onClick={() => void bulkDeleteChats()} className="rounded-lg border border-border px-2 py-1.5 text-xs">{msg('حذف المحادثات', 'Delete chats')}</button>
        </div>}
      </div>

      {notice && <p role="status" className="mb-2 rounded-lg bg-muted px-3 py-2 text-sm">{notice}<button type="button" onClick={() => setNotice('')} className="ms-2 font-semibold underline">{t('close')}</button></p>}
      <div className="max-h-[40dvh] overflow-y-auto">
        {contacts === undefined && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
        {contacts && contacts.length === 0 && <p className="text-sm text-muted-foreground">{t('noContacts')}</p>}
        {saved.length > 0 && <><h3 className="mb-1 text-xs font-semibold text-muted-foreground">{t('savedContacts')}</h3><ul>{saved.map((c) => <Row key={c.userId} c={c} />)}</ul></>}
        {others.length > 0 && <><h3 className="mt-3 mb-1 text-xs font-semibold text-muted-foreground">{t('otherPeople')}</h3><ul>{others.map((c) => <Row key={c.userId} c={c} />)}</ul></>}
        {(unregistered ?? []).length > 0 && <><h3 className="mt-3 mb-1 text-xs font-semibold text-muted-foreground">{msg('أشخاص لم ينضموا بعد', 'Not on WAYTELGRM yet')}</h3><ul>{unregistered?.map((c) => <li key={c._id} className="flex items-center gap-2 rounded-lg px-1 py-2"><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{c.alias || c.phone}</p><p dir="ltr" className="text-xs text-muted-foreground">{c.phone}</p></div><button type="button" onClick={() => void inviteUnregistered(c)} title={msg('دعوة', 'Invite')} className="rounded-full p-2 hover:bg-accent"><UserPlus className="size-4" /></button><button type="button" onClick={() => void removeUnregistered({ contactId: c._id })} title={msg('حذف', 'Remove')} className="rounded-full p-2 hover:bg-accent"><Trash2 className="size-4" /></button></li>)}</ul></>}
      </div>

      {menu && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-3 sm:items-center" onClick={() => setMenu(null)}>
          <div role="dialog" aria-modal="true" aria-label={msg('خيارات جهة الاتصال', 'Contact actions')} className="w-full max-w-sm space-y-1 rounded-2xl border border-border bg-card p-3 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-3 border-b border-border pb-3"><Avatar name={contactLabel(menu)} src={menu.avatarUrl} /><div className="min-w-0"><p className="truncate font-semibold">{contactLabel(menu)}</p><p className="text-xs text-muted-foreground" dir="ltr">{menu.phone}</p></div></div>
            <button type="button" onClick={() => void chat(menu.phone)} className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-accent">{msg('فتح المحادثة', 'Open chat')}</button>
            {menu.saved && <button type="button" onClick={() => { setEditing({ id: menu.userId, text: menu.alias || menu.name }); setMenu(null) }} className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-accent">{msg('تعديل الاسم المحفوظ', 'Edit saved name')}</button>}
            {menu.saved && <button type="button" onClick={() => void removeContact(menu)} className="w-full rounded-lg px-3 py-2 text-start text-sm text-destructive hover:bg-accent">{msg('حذف من جهات الاتصال فقط', 'Remove from contacts only')}</button>}
            <button type="button" onClick={() => void hideChat(menu)} disabled={!menu.conversationId} className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-accent disabled:opacity-40">{msg('حذف المحادثة من عندي فقط', 'Delete chat for me only')}</button>
            <button type="button" onClick={() => void shareContact(menu)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-accent"><Share2 className="size-4" />{msg('مشاركة جهة الاتصال', 'Share contact')}</button>
            <button type="button" onClick={() => void toggleBlock(menu)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-accent"><ShieldBan className="size-4" />{(blocks ?? []).includes(menu.userId) ? msg('إلغاء الحظر', 'Unblock') : msg('حظر المستخدم', 'Block user')}</button>
            <button type="button" onClick={() => { setReporting(menu); setMenu(null) }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-accent"><Flag className="size-4" />{msg('الإبلاغ عن المستخدم', 'Report user')}</button>
            <button type="button" onClick={() => setMenu(null)} className="w-full rounded-lg px-3 py-2 text-center text-sm font-semibold hover:bg-accent">{t('cancel')}</button>
          </div>
        </div>
      )}

      {reporting && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={submitReport} className="w-full max-w-sm space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xl">
            <h3 className="font-semibold">{msg('الإبلاغ عن', 'Report')} {contactLabel(reporting)}</h3>
            <label className="block space-y-1 text-sm"><span>{msg('سبب البلاغ', 'Reason')}</span>
              <select value={reportCategory} onChange={(e) => setReportCategory(e.target.value as typeof reportCategory)} className={inputClass}>
                <option value="spam">{msg('رسائل مزعجة', 'Spam')}</option><option value="harassment">{msg('مضايقة', 'Harassment')}</option><option value="scam">{msg('احتيال', 'Scam')}</option><option value="inappropriate">{msg('محتوى غير مناسب', 'Inappropriate content')}</option><option value="impersonation">{msg('انتحال شخصية', 'Impersonation')}</option><option value="other">{msg('أخرى', 'Other')}</option>
              </select>
            </label>
            <textarea value={reportDetails} onChange={(e) => setReportDetails(e.target.value)} maxLength={500} rows={3} className={inputClass} placeholder={msg('تفاصيل إضافية (اختياري)', 'Additional details (optional)')} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setReporting(null)} className="rounded-lg px-3 py-2 text-sm">{t('cancel')}</button><button type="submit" className={primaryButtonClass}>{msg('إرسال البلاغ', 'Submit report')}</button></div>
          </form>
        </div>
      )}
    </Modal>
  )
}
