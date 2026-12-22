import { useNavigate } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { LogOut, MessageCircle, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useI18n } from '@/lib/i18n'
import { AddMembersDialog } from './dialogs'
import { Avatar, Modal } from './ui-bits'

type Convo = NonNullable<FunctionReturnType<typeof api.conversations.get>>

const dangerBtn =
  'flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-medium text-destructive hover:bg-accent'
const neutralBtn =
  'flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-start text-sm font-medium hover:bg-accent'

export function InfoDialog({
  convo,
  onClose,
}: {
  convo: Convo
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const privateMessageLabel = lang === 'ar' ? 'مراسلة خاصة' : 'Message privately'
  const navigate = useNavigate()
  const createAvatarUpload = useAction(api.appFiles.createAvatarUpload)
  const finalizeGroupAvatar = useAction(api.profile.finalizeGroupAvatar)
  const removeGroupAvatar = useAction(api.profile.removeGroupAvatar)
  const deleteChat = useMutation(api.conversations.deleteChat)
  const leave = useMutation(api.conversations.leave)
  const removeMember = useMutation(api.conversations.removeMember)
  const addContact = useMutation(api.contacts.add)
  const removeContact = useMutation(api.contacts.remove)
  const startDirect = useMutation(api.conversations.startDirect)
  const contacts = useQuery(api.contacts.list)

  const [confirm, setConfirm] = useState<null | 'delete' | 'leave' | { remove: Id<'users'> } | 'contact'>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [messagingUserId, setMessagingUserId] = useState<Id<'users'> | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)

  const me = (convo.members ?? []).find((m) => m.userId === convo.meId)
  const isAdmin = me?.role === 'admin'

  async function messageMember(member: Convo['members'][number]) {
    if (!member.phone || member.userId === convo.meId || messagingUserId) return
    setError(null)
    setMessagingUserId(member.userId)
    try {
      const result = await startDirect({ phone: member.phone })
      if (result.status !== 'ok') {
        const messages: Record<string, string> = {
          unauthenticated: lang === 'ar' ? 'انتهت جلسة الدخول. سجّل الدخول من جديد.' : 'Your session expired. Please sign in again.',
          unverified: lang === 'ar' ? 'يلزم التحقق من رقم هاتف حسابك قبل بدء محادثة.' : 'Verify your phone number before starting a chat.',
          invalid: lang === 'ar' ? 'رقم هاتف العضو غير صالح.' : 'This member has an invalid phone number.',
          not_found: lang === 'ar' ? 'هذا العضو غير متاح لبدء محادثة خاصة.' : 'This member is unavailable for a private chat.',
          self: lang === 'ar' ? 'لا يمكنك مراسلة حسابك الخاص.' : 'You cannot message your own account.',
          unavailable: lang === 'ar' ? 'لا يمكن بدء المحادثة بسبب إعدادات الحظر.' : 'A private chat is unavailable due to blocking settings.',
        }
        setError(messages[result.status] || (lang === 'ar' ? 'تعذر بدء المحادثة. حاول مرة أخرى.' : 'Could not start the chat. Please try again.'))
        return
      }
      onClose()
      await navigate({ to: '/c/$conversationId', params: { conversationId: result.conversationId } })
    } catch {
      setError(lang === 'ar' ? 'حدث خطأ أثناء فتح المحادثة. تحقق من الاتصال وحاول مجدداً.' : 'Something went wrong opening the chat. Check your connection and try again.')
    } finally {
      setMessagingUserId(null)
    }
  }

  async function changeGroupPhoto(file: File) {
    setPhotoBusy(true)
    setError(null)
    let bitmap: ImageBitmap | null = null
    try {
      bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Image processing failed')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Image processing failed')), 'image/jpeg', 0.82))
      if (blob.size > 1_500_000) throw new Error(lang === 'ar' ? 'حجم الصورة كبير جداً' : 'Image is too large')
      const grant = await createAvatarUpload({ fileSize: blob.size })
      const put = await fetch(grant.uploadUrl, { method: grant.method, headers: grant.headers, body: blob })
      if (!put.ok && put.status !== 412) throw new Error('Upload failed')
      const saved = await finalizeGroupAvatar({ conversationId: convo._id, fileId: grant.fileId })
      if (!saved.ok) throw new Error('Not authorized or save failed')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : (lang === 'ar' ? 'تعذر تحديث صورة المجموعة' : 'Could not update group photo'))
    } finally { bitmap?.close(); setPhotoBusy(false) }
  }

  async function run(fn: () => Promise<{ status: string }>, leaveScreen = false) {
    setError(null)
    try {
      const res = await fn()
      if (res.status !== 'ok') return setError(lang === 'ar' ? 'تعذر تنفيذ الإجراء. حاول مرة أخرى.' : 'The action could not be completed. Please try again.')
      setConfirm(null)
      if (leaveScreen) {
        onClose()
        await navigate({ to: '/' })
      }
    } catch {
      setError(lang === 'ar' ? 'حدث خطأ. تحقق من الاتصال وحاول مجدداً.' : 'Something went wrong. Check your connection and try again.')
    }
  }

  const deleteBlock = (
    <div className="mt-3 border-t border-border pt-2">
      {confirm === 'delete' ? (
        <div className="space-y-2 rounded-lg bg-muted p-3">
          <p className="text-sm font-medium">{t('deleteChatAsk')}</p>
          <p className="text-xs text-muted-foreground">{t('deleteChatHint')}</p>
          <div className="flex gap-2">
            <button type="button" className="rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-white" onClick={() => void run(() => deleteChat({ conversationId: convo._id }), true)}>
              {t('deleteConfirm')}
            </button>
            <button type="button" className="rounded-md px-3 py-1.5 text-sm hover:bg-accent" onClick={() => setConfirm(null)}>{t('cancel')}</button>
          </div>
        </div>
      ) : (
        <button type="button" className={dangerBtn} onClick={() => setConfirm('delete')}>
          <Trash2 className="size-4" /> {t('deleteChat')}
        </button>
      )}
      {error && <p role="alert" className="mt-1 px-3 text-sm text-destructive">{error}</p>}
    </div>
  )

  if (convo.type === 'direct') {
    const other = (convo.members ?? []).find((m) => m.userId !== convo.meId)
    const isSaved = !!contacts?.find((c) => c.userId === other?.userId && c.saved)
    return (
      <Modal title={t('contactInfo')} onClose={onClose}>
        <div className="flex flex-col items-center gap-2 text-center">
          <Avatar name={convo.title} src={other?.avatarUrl} size={96} />
          <h3 className="mt-1 text-lg font-semibold" dir="auto">{convo.title}</h3>
          <p dir="ltr" className="text-sm text-muted-foreground">{other?.phone}</p>
          <p dir="auto" className="mt-2 max-w-xs text-sm leading-relaxed whitespace-pre-wrap">
            {other?.bio || <span className="text-muted-foreground">{t('noBio')}</span>}
          </p>
        </div>
        {other && contacts && (
          <div className="mt-3 border-t border-border pt-2">
            {isSaved ? (
              <button type="button" className={neutralBtn} onClick={() => void run(() => removeContact({ contactUserId: other.userId }))}>
                <UserMinus className="size-4" /> {t('removeContact')}
              </button>
            ) : (
              <button type="button" className={neutralBtn} onClick={() => void run(() => addContact({ phone: other.phone }))}>
                <UserPlus className="size-4" /> {t('saveContact')}
              </button>
            )}
          </div>
        )}
        {deleteBlock}
      </Modal>
    )
  }

  return (
    <>
      <Modal title={t('groupInfo')} onClose={onClose}>
        <div className="mb-4 flex flex-col items-center gap-2 text-center">
          <Avatar name={convo.title} src={convo.avatarUrl} group size={80} />
          <h3 className="text-lg font-semibold" dir="auto">{convo.title}</h3>
          {isAdmin && <div className="flex flex-wrap justify-center gap-2">
            <label className="cursor-pointer rounded-lg border border-primary/30 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-accent">{photoBusy ? (lang === 'ar' ? 'جارٍ الحفظ…' : 'Saving…') : (lang === 'ar' ? 'تغيير صورة المجموعة' : 'Change group photo')}<input type="file" accept="image/*" disabled={photoBusy} className="sr-only" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void changeGroupPhoto(file) }} /></label>
            {convo.avatarUrl && <button type="button" disabled={photoBusy} onClick={() => { setPhotoBusy(true); void removeGroupAvatar({ conversationId: convo._id }).then(result => { if (!result.ok) setError(lang === 'ar' ? 'تعذر حذف الصورة' : 'Could not remove photo') }).catch(() => setError(lang === 'ar' ? 'تعذر حذف الصورة' : 'Could not remove photo')).finally(() => setPhotoBusy(false)) }} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-destructive hover:bg-accent">{lang === 'ar' ? 'حذف الصورة' : 'Remove photo'}</button>}
          </div>}
          <p className="text-sm text-muted-foreground">{convo.members.length} {t('memberCount')}</p>
        </div>
        {isAdmin && (
          <button type="button" className={`${neutralBtn} mb-1 text-primary`} onClick={() => setAdding(true)}>
            <UserPlus className="size-4" /> {t('addPeople')}
          </button>
        )}
        <ul className="max-h-[40dvh] space-y-1 overflow-y-auto">
          {convo.members.map((m) => {
            const removing = typeof confirm === 'object' && confirm?.remove === m.userId
            return (
              <li key={m.userId} className="flex items-center gap-3 rounded-lg px-1 py-2">
                <Avatar name={m.name || m.phone} src={m.avatarUrl} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" dir="auto">
                    {m.name || m.phone}
                    {m.userId === convo.meId ? ` (${t('you')})` : ''}
                  </p>
                  <p className="truncate text-xs text-muted-foreground" dir="auto">{m.bio || m.phone}</p>
                </div>
                {m.role === 'admin' && (
                  <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">{t('admin')}</span>
                )}
                {m.userId !== convo.meId && (
                  <button
                    type="button"
                    aria-label={privateMessageLabel}
                    title={privateMessageLabel}
                    disabled={!m.phone || messagingUserId !== null}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-primary/30 px-2.5 py-2 text-xs font-semibold text-primary hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => void messageMember(m)}
                  >
                    <MessageCircle className="size-4" />
                    <span>{messagingUserId === m.userId ? (lang === 'ar' ? 'جارٍ الفتح…' : 'Opening…') : privateMessageLabel}</span>
                  </button>
                )}
                {isAdmin && m.userId !== convo.meId && (
                  removing ? (
                    <button
                      type="button"
                      className="rounded-md bg-destructive px-2 py-1 text-xs font-medium text-white"
                      onClick={() => void run(() => removeMember({ conversationId: convo._id, userId: m.userId }))}
                    >
                      {t('deleteConfirm')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label={t('removeFromGroup')}
                      title={t('removeFromGroup')}
                      className="rounded-full p-2 text-destructive hover:bg-accent"
                      onClick={() => setConfirm({ remove: m.userId })}
                    >
                      <UserMinus className="size-4" />
                    </button>
                  )
                )}
              </li>
            )
          })}
        </ul>
        <div className="mt-3 border-t border-border pt-2">
          {confirm === 'leave' ? (
            <div className="space-y-2 rounded-lg bg-muted p-3">
              <p className="text-sm font-medium">{t('leaveGroupAsk')}</p>
              <div className="flex gap-2">
                <button type="button" className="rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-white" onClick={() => void run(() => leave({ conversationId: convo._id }), true)}>
                  {t('leaveGroup')}
                </button>
                <button type="button" className="rounded-md px-3 py-1.5 text-sm hover:bg-accent" onClick={() => setConfirm(null)}>{t('cancel')}</button>
              </div>
            </div>
          ) : (
            <button type="button" className={dangerBtn} onClick={() => setConfirm('leave')}>
              <LogOut className="size-4" /> {t('leaveGroup')}
            </button>
          )}
        </div>
        {deleteBlock}
      </Modal>
      {adding && (
        <AddMembersDialog
          conversationId={convo._id}
          memberIds={convo.members.map((m) => m.userId)}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  )
}
