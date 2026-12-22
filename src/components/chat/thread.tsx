import { Link, useNavigate } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Camera, ChevronLeft, Copy, Download, Edit3, Reply, File as FileIcon, Image as ImageIcon, Paperclip, Phone, Send, Trash2, Video, MoreVertical, Search, X, Share2, Images, FileText, Plus, MapPin, CalendarDays, Contact, BarChart3, Star, VolumeX, Palette, ShieldAlert, Ban, Eraser, Users, Smile } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { LANGUAGES } from '../../../convex/languages'
import { formatMessageTime } from '@/lib/format'
import { shareMediaUrl, shareResultNotice, type ShareResult } from '@/lib/share-media'
import { loadAttachment, peekAttachment } from '@/lib/attachment-cache'
import { useI18n } from '@/lib/i18n'
import { formatBytes } from '@/lib/phone'
import { insertAtSelection } from '@/lib/emoji-insert'
import { Avatar, Modal } from './ui-bits'
import { useCall } from './call-provider'
import { GroupCallBadge } from './group-call-badge'
import { InfoDialog } from './info-dialog'
import { NewGroupDialog } from './dialogs'
import { contactLabel } from './contacts-dialog'
import { VoiceRecorder } from './voice-recorder'
import { ChatBackgroundDialog, ChatSurface, saveChatBackground } from './chat-background'
import { EmojiPanel } from './emoji-panel'

const PAGE = 50

type Msg = NonNullable<FunctionReturnType<typeof api.messages.list>>['messages'][number]
type CallEvent = NonNullable<FunctionReturnType<typeof api.calls.forConversation>>[number]
type View = 'translated' | 'both' | 'original'
const REACTION_EMOJIS = ["❤️","😍","😂","😮","👍","👏","🔥","🥰","😘","😊","😁","🤣","😭","😢","😡","🙏","💯","🎉","✨","💔","🤔","🙄","😴","🤗","😎","🥳","🤩","😇","😅","😋","😜","🤝","👀","💪","👌","✌️","🫶","❤️‍🔥","💖","🌹","☀️","🌙","⭐","☕","🍕","⚽","🏆","🎂","🚀","❤️‍🩹"] as const

export function Thread({ conversationId }: { conversationId: Id<'conversations'> }) {
  const { t, lang } = useI18n()
  const navigate = useNavigate()
  const convo = useQuery(api.conversations.get, { conversationId })
  const [limit, setLimit] = useState(PAGE)
  const data = useQuery(api.messages.list, { conversationId, limit })
  const callEvents = useQuery(api.calls.forConversation, { conversationId })
  const send = useMutation(api.messages.send)
  const markRead = useMutation(api.conversations.markRead)
  const createUpload = useAction(api.appFiles.createUpload)
  const finalize = useAction(api.messages.finalizeAttachment)
  const getAttachmentUrl = useAction(api.messages.getAttachmentUrl)
  const getTranslatedVoiceForShare = useAction(api.voiceTranslation.getAudioForShare)
  const me = useQuery(api.users.me)
  const shareableContacts = useQuery(api.contacts.list)
  const ensureTranslations = useMutation(api.translation.ensureForViewer)
  const requested = useRef(new Set<string>())
  const [infoOpen, setInfoOpen] = useState(false)
  const { startCall, startGroupCall, busy: callBusy } = useCall()
  const deleteMsg = useMutation(api.messages.deleteMessage)
  const editMsg = useMutation(api.messages.editMessage)
  const [editing, setEditing] = useState<{ id: Id<'messages'>; text: string } | null>(null)
  const [replying, setReplying] = useState<{ id: Id<'messages'>; senderName: string; text: string } | null>(null)
  const hideMsg = useMutation(api.messages.hideMessage)
  const reactToMessage = useMutation(api.messages.react)
  const [confirmId, setConfirmId] = useState<Id<'messages'> | null>(null)
  const [messageMenuId, setMessageMenuId] = useState<Id<'messages'> | null>(null)
  const [reactionPickerId, setReactionPickerId] = useState<Id<'messages'> | null>(null)
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [deleteError, setDeleteError] = useState(false)

  useEffect(() => () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current)
  }, [])

  async function removeMessage(
    messageId: Id<'messages'>,
    scope: 'everyone' | 'me',
  ) {
    setConfirmId(null)
    setDeleteError(false)
    try {
      const res =
        scope === 'everyone'
          ? await deleteMsg({ messageId })
          : await hideMsg({ messageId })
      if (!res.ok) setDeleteError(true)
    } catch {
      setDeleteError(true)
    }
  }
  const [text, setText] = useState('')
  const [emojiOpen, setEmojiOpen] = useState(false)
  const messageInputRef = useRef<HTMLTextAreaElement>(null)
  const [backgroundOpen, setBackgroundOpen] = useState(false)
  // Where the caret goes after an emoji is inserted (applied once the new text is rendered).
  const caretRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    const caret = caretRef.current
    if (caret === null) return
    caretRef.current = null
    try {
      messageInputRef.current?.setSelectionRange(caret, caret)
    } catch {
      /* some browsers refuse while the field is not focused */
    }
  }, [text])
  // Inserts at the caret WITHOUT calling focus(): re-focusing made the keyboard close and reopen on every tap.
  function insertEmoji(emoji: string) {
    const field = messageInputRef.current
    const start = field?.selectionStart ?? text.length
    const end = field?.selectionEnd ?? start
    const result = insertAtSelection(text, start, end, emoji, 4000)
    if (result.text === text) return
    caretRef.current = result.caret
    setText(result.text)
  }
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadError, setUploadError] = useState(false)
  const [sendNotice, setSendNotice] = useState<'verifyPhoneRequired' | 'errUnavailable' | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [attachOpen, setAttachOpen] = useState(false)
  const [shareContactOpen, setShareContactOpen] = useState(false)
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [mediaOnly, setMediaOnly] = useState(false)
  const [newGroupOpen, setNewGroupOpen] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptions, setPollOptions] = useState(['', ''])
  const [menuNotice, setMenuNotice] = useState('')
  const updateSettings = useMutation(api.conversations.updateMySettings)
  const clearMessages = useMutation(api.conversations.clearMessages)
  const deleteChat = useMutation(api.conversations.deleteChat)
  const blockUser = useMutation(api.safety.blockUser)
  const reportUser = useMutation(api.safety.reportUser)
  const createPoll = useMutation(api.polls.create)
  const votePoll = useMutation(api.polls.vote)
  const polls = useQuery(api.polls.list, { conversationId })
  const bottomRef = useRef<HTMLDivElement>(null)
  const lastId = data?.messages.at(-1)?._id

  useEffect(() => {
    setLimit(PAGE)
  }, [conversationId])

  // Ask for translations the viewer is missing (older messages, language change).
  useEffect(() => {
    if (!data || !me?.language) return
    const missing = data.messages
      .filter(
        (m) =>
          !m.mine &&
          m.text &&
          !m.translation &&
          m.sourceLang !== me.language &&
          !requested.current.has(`${m._id}:${me.language}`),
      )
      .map((m) => m._id)
    if (missing.length === 0) return
    for (const id of missing) requested.current.add(`${id}:${me.language}`)
    void ensureTranslations({ conversationId, messageIds: missing })
  }, [data, me?.language, conversationId, ensureTranslations])

  function retryTranslation(messageId: Id<'messages'>) {
    void ensureTranslations({
      conversationId,
      messageIds: [messageId],
      retry: true,
    })
  }

  useEffect(() => {
    if (lastId) {
      bottomRef.current?.scrollIntoView({ block: 'end' })
      void markRead({ conversationId })
    }
  }, [lastId, conversationId, markRead])

  async function submit() {
    const value = text.trim()
    if (!value) return
    setSendNotice(null)
    if (editing) {
      const res = await editMsg({ messageId: editing.id, text: value })
      if (res.ok) { setEditing(null); setText('') }
      else setSendNotice('errUnavailable')
      return
    }
    setText('')
    const res = await send({ conversationId, text: value, ...(replying ? { replyToMessageId: replying.id } : {}) })
    if (res.ok) setReplying(null)
    if (!res.ok) {
      setText(value)
      setSendNotice(res.reason === 'unverified' ? 'verifyPhoneRequired' : 'errUnavailable')
    }
  }

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) await uploadFile(file)
  }

  async function uploadFile(originalFile: File) {
    setUploading(true)
    setUploadProgress(0)
    setUploadError(false)
    try {
      let file = originalFile
      // Large photos are resized locally to a chat-friendly 1600px JPEG.
      // GIFs and unsupported formats are left untouched; videos are never transcoded.
      if (file.type.startsWith('image/') && !/image\/(gif|svg\+xml)/i.test(file.type) && typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file)
          const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
          if (scale < 1 || file.size > 900_000) {
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(1, Math.round(bitmap.width * scale))
            canvas.height = Math.max(1, Math.round(bitmap.height * scale))
            const context = canvas.getContext('2d')
            if (context) {
              context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
              const compressed = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78))
              if (compressed && compressed.size < file.size) file = new File([compressed], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
            }
            bitmap.close()
          } else bitmap.close()
        } catch { /* retain the original when this browser cannot decode it */ }
      }
      const grant = await createUpload({ filename: file.name, contentType: file.type || 'application/octet-stream', fileSize: file.size })
      if (file.size > grant.maxBytes) throw new Error('File exceeds the upload limit')
      await new Promise<void>((resolve, reject) => {
        const request = new XMLHttpRequest()
        request.open(grant.method, grant.uploadUrl)
        for (const [key, value] of Object.entries(grant.headers)) request.setRequestHeader(key, String(value))
        request.upload.onprogress = event => { if (event.lengthComputable) setUploadProgress(Math.min(99, Math.round(event.loaded / event.total * 100))) }
        request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(`Upload failed (${request.status})`))
        request.onerror = () => reject(new Error('Network error during upload'))
        request.onabort = () => reject(new Error('Upload cancelled'))
        request.send(file)
      })
      setUploadProgress(100)
      const res = await finalize({ conversationId, fileId: grant.fileId, fileName: file.name })
      if (!res.ok) throw new Error('Attachment finalization failed')
    } catch {
      setUploadError(true)
    } finally {
      setUploading(false)
      setUploadProgress(0)
    }
  }

  if (convo === null || data === null) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Link to="/" className="text-primary hover:underline">
          {t('back')}
        </Link>
      </div>
    )
  }

  const isGroup = convo?.type === 'group'
  const otherMember = convo?.members?.find((m) => m.userId !== convo.meId)

  async function shareContact(contact: { name: string; phone: string }) {
    const value = lang === 'ar'
      ? `جهة اتصال مشتركة\\nالاسم: ${contact.name || 'غير محدد'}\\nالهاتف: ${contact.phone}`
      : `Shared contact\\nName: ${contact.name || 'Not specified'}\\nPhone: ${contact.phone}`
    setShareContactOpen(false)
    const res = await send({ conversationId, text: value })
    if (!res.ok) setMenuNotice(t('errUnavailable'))
  }

  async function pickPhoneContactForChat() {
    type PickedContact = { name?: string | string[]; tel?: string | string[] | Array<{ value?: string }> }
    const nativeWindow = window as Window & {
      WaytelgrmNative?: { pickContact: (callbackId: string) => void }
      __waytelgrmContactsCallbacks?: Record<string, (name: string, phone: string) => void>
    }
    const browserPicker = (navigator as Navigator & {
      contacts?: { select: (properties: string[], options: { multiple: boolean }) => Promise<PickedContact[]> }
    }).contacts
    const sendPicked = (name: string, phone: string) => {
      if (!phone.trim()) { setMenuNotice(lang === 'ar' ? 'جهة الاتصال المحددة لا تحتوي على رقم هاتف.' : 'The selected contact has no phone number.'); return }
      void shareContact({ name: name.trim(), phone: phone.trim() })
    }
    if (nativeWindow.WaytelgrmNative?.pickContact) {
      const callbackId = `share-contact-${Date.now()}`
      const callbacks = nativeWindow.__waytelgrmContactsCallbacks ?? (nativeWindow.__waytelgrmContactsCallbacks = {})
      callbacks[callbackId] = (name, phone) => { delete callbacks[callbackId]; sendPicked(name, phone) }
      nativeWindow.WaytelgrmNative.pickContact(callbackId)
      return
    }
    if (browserPicker?.select) {
      try {
        const person = (await browserPicker.select(['name', 'tel'], { multiple: false }))?.[0]
        if (!person) return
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
        sendPicked(firstText(person.name), firstText(person.tel))
      } catch (error) {
        if (error instanceof Error && error.name !== 'AbortError') setMenuNotice(lang === 'ar' ? 'تعذّر فتح دفتر عناوين الهاتف.' : 'Could not open the phone address book.')
      }
      return
    }
    setMenuNotice(lang === 'ar' ? 'اختيار دفتر الهاتف غير مدعوم في هذا المتصفح. يمكنك اختيار جهة محفوظة داخل واي تلغرم أدناه.' : 'This browser does not support phone contact picking. You can choose a saved WAYTELGRM contact below.')
  }

  async function shareLocation() {
    if (!navigator.geolocation) { setMenuNotice(lang === 'ar' ? 'مشاركة الموقع غير مدعومة على هذا الجهاز' : 'Location is not supported on this device'); return }
    setMenuNotice(lang === 'ar' ? 'بانتظار إذن الموقع…' : 'Waiting for location permission…')
    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords
      const url = `https://maps.google.com/?q=${latitude},${longitude}`
      const value = lang === 'ar' ? `موقعي: ${url}` : `My location: ${url}`
      const res = await send({ conversationId, text: value })
      setMenuNotice(res.ok ? '' : t('errUnavailable'))
    }, () => setMenuNotice(lang === 'ar' ? 'لم نتمكن من تحديد الموقع. تحقق من إذن الموقع.' : 'Could not get location. Check location permission.'), { enableHighAccuracy: true, timeout: 12000 })
  }

  async function shareEvent() {
    const title = window.prompt(lang === 'ar' ? 'اسم المناسبة أو الحدث' : 'Event title')
    if (!title?.trim()) return
    const date = window.prompt(lang === 'ar' ? 'التاريخ والوقت (اختياري)' : 'Date and time (optional)') ?? ''
    const details = window.prompt(lang === 'ar' ? 'تفاصيل إضافية (اختياري)' : 'Additional details (optional)') ?? ''
    const value = lang === 'ar' ? `📅 مناسبة: ${title.trim()}\\nالموعد: ${date || 'غير محدد'}\\n${details}` : `📅 Event: ${title.trim()}\\nWhen: ${date || 'Not specified'}\\n${details}`
    const res = await send({ conversationId, text: value })
    if (!res.ok) setMenuNotice(t('errUnavailable'))
  }

  async function shareTextOutsideApp(title: string, value: string) {
    try {
      if (navigator.share) {
        await navigator.share({ title, text: value })
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
        setMenuNotice(lang === 'ar' ? 'تم نسخ المحتوى. يمكنك لصقه ومشاركته.' : 'Content copied. You can paste and share it.')
      } else {
        setMenuNotice(lang === 'ar' ? 'المشاركة غير مدعومة على هذا الجهاز.' : 'Sharing is not supported on this device.')
      }
    } catch (error) {
      if (error instanceof Error && error.name !== 'AbortError') {
        try {
          await navigator.clipboard.writeText(value)
          setMenuNotice(lang === 'ar' ? 'تم نسخ المحتوى. يمكنك لصقه ومشاركته.' : 'Content copied. You can paste and share it.')
        } catch {
          setMenuNotice(lang === 'ar' ? 'تعذرت مشاركة المحتوى.' : 'Could not share content.')
        }
      }
    }
  }

  const shareNotice = (result: ShareResult) => shareResultNotice(result, lang)

  async function shareMessage(message: Msg) {
    if (message.kind === 'text') {
      await shareTextOutsideApp(lang === 'ar' ? 'رسالة من WAYTELGRM' : 'WAYTELGRM message', `${message.senderName || ''}\n${message.text || ''}`)
      return
    }
    try {
      const isAudioMessage = (message.fileType || '').startsWith('audio/') || /\.(webm|m4a|ogg|mp4|wav|mp3)$/i.test(message.fileName || '')
      if (isAudioMessage) {
        // Same URL the in-chat translated-audio player uses.
        const translated = await getTranslatedVoiceForShare({ messageId: message._id })
        if (translated?.url) {
          const result = await shareMediaUrl({
            url: translated.url,
            fileName: `WAYTELGRM-translation.${translated.url.split('?')[0].match(/\.([A-Za-z0-9]+)$/)?.[1] ?? 'wav'}`,
            title: lang === 'ar' ? 'صوت الترجمة - WAYTELGRM' : 'Translated voice - WAYTELGRM',
            text: lang === 'ar' ? 'صوت الترجمة من WAYTELGRM' : 'WAYTELGRM translated voice',
            linkFallback: true,
          })
          setMenuNotice(shareNotice(result))
          return
        }
      }
      const attachment = await getAttachmentUrl({ messageId: message._id })
      if (!attachment?.url) throw new Error('Attachment unavailable')
      const result = await shareMediaUrl({
        url: attachment.url,
        fileName: message.fileName || 'attachment',
        mimeType: message.fileType,
        title: message.fileName || 'WAYTELGRM',
        text: 'WAYTELGRM',
      })
      setMenuNotice(shareNotice(result))
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setMenuNotice(lang === 'ar' ? 'تعذرت مشاركة الملف. حاول مرة أخرى.' : 'Could not share the file. Please try again.')
    }
  }

  async function shareConversation() {
    if (!data?.messages?.length) {
      setMenuNotice(lang === 'ar' ? 'لا توجد رسائل لمشاركتها.' : 'There are no messages to share.')
      return
    }
    const transcript = [...data.messages].reverse().map(message => {
      const time = new Date(message._creationTime).toLocaleString(lang === 'ar' ? 'ar' : 'en')
      const body = message.deleted
        ? (lang === 'ar' ? '[رسالة محذوفة]' : '[Deleted message]')
        : message.text?.trim() || (message.fileName ? `[${message.fileName}]` : `[${message.kind}]`)
      return `[${time}] ${message.senderName || (message.mine ? (lang === 'ar' ? 'أنا' : 'Me') : (lang === 'ar' ? 'مشارك' : 'Participant'))}: ${body}`
    }).join('\n')
    const title = lang === 'ar' ? `محادثة WAYTELGRM: ${convo?.title ?? ''}` : `WAYTELGRM chat: ${convo?.title ?? ''}`
    const note = lang === 'ar' ? '\n\n— تمت المشاركة من WAYTELGRM' : '\n\n— Shared from WAYTELGRM'
    setChatMenuOpen(false)
    await shareTextOutsideApp(title, `${title}\n\n${transcript}${note}`)
  }

  async function submitPoll() {
    const result = await createPoll({ conversationId, question: pollQuestion, options: pollOptions })
    if (result.ok) { setPollOpen(false); setPollQuestion(''); setPollOptions(['', '']) }
    else setMenuNotice(lang === 'ar' ? 'تحقق من السؤال وخيارين على الأقل (حتى 10 خيارات)' : 'Enter a question and 2–10 options')
  }

  return (
    <ChatSurface theme={convo?.mySettings.chatTheme} className="flex h-full min-h-0 flex-col bg-chat-bg">
      <header className="safe-top border-b border-border bg-card text-foreground shadow-sm">
        <div className="flex items-center gap-2 px-2 py-2.5 text-foreground sm:px-4">
          <Link
            to="/"
            aria-label={t('back')}
            className="rounded-full p-2 text-foreground hover:bg-accent md:hidden"
          >
            <ChevronLeft className="size-6 rtl:rotate-180" />
          </Link>
          {convo ? (
            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              className="flex min-w-0 flex-1 items-center gap-2 text-start"
            >
              <Avatar
                name={convo.title}
                group={isGroup}
                size={40}
                src={
                  isGroup
                    ? convo.avatarUrl
                    : convo.members?.find((m) => m.userId !== convo.meId)?.avatarUrl
                }
              />
              <div className="min-w-0 flex-1">
                <h2 className="truncate font-semibold text-emerald-950 dark:text-foreground" dir="auto">
                  {convo.title}
                </h2>
                <p className="truncate text-xs text-muted-foreground">
                  {isGroup
                    ? `${convo.members.length} ${t('memberCount')} · ${convo.members.filter((m) => m.isOnline).length} متصل`
                    : convo.members?.find((m) => m.userId !== convo.meId)?.isOnline
                      ? <span className="inline-flex items-center gap-1.5 text-emerald-600"><span className="size-2 rounded-full bg-emerald-500" />متصل الآن</span>
                      : (convo.members?.find((m) => m.userId !== convo.meId)?.phone ?? '')}
                </p>
              </div>
            </button>
          ) : (
            <div className="h-10 flex-1 animate-pulse rounded bg-muted" />
          )}
          {convo && (
            <div className="flex shrink-0 items-center">
              <button
                type="button"
                aria-label={t(isGroup ? 'callGroupVoice' : 'callVoice')}
                title={t(isGroup ? 'callGroupVoice' : 'callVoice')}
                disabled={callBusy}
                onClick={() => void (isGroup ? startGroupCall(conversationId, 'audio') : startCall(conversationId, 'audio'))}
                className="rounded-full p-2.5 text-foreground hover:bg-accent disabled:opacity-40"
              >
                <Phone className="size-5" />
              </button>
              <button
                type="button"
                aria-label={t(isGroup ? 'callGroupVideo' : 'callVideo')}
                title={t(isGroup ? 'callGroupVideo' : 'callVideo')}
                disabled={callBusy}
                onClick={() => void (isGroup ? startGroupCall(conversationId, 'video') : startCall(conversationId, 'video'))}
                className="rounded-full p-2.5 text-foreground hover:bg-accent disabled:opacity-40"
              >
                <Video className="size-5" />
              </button>
              <div className="relative">
                <button type="button" aria-label={lang === 'ar' ? 'المزيد' : 'More'} title={lang === 'ar' ? 'المزيد' : 'More'} onClick={() => setChatMenuOpen((v) => !v)} className="rounded-full p-2.5 text-foreground hover:bg-accent"><MoreVertical className="size-5" /></button>
                {chatMenuOpen && <>
                  <button type="button" aria-label="Close menu" className="fixed inset-0 z-20 cursor-default" onClick={() => setChatMenuOpen(false)} />
                  <div role="menu" className="absolute end-0 top-11 z-30 w-64 overflow-hidden rounded-xl border border-border bg-card py-1 text-foreground shadow-xl">
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setSearchOpen(true); setMediaOnly(false); setChatMenuOpen(false) }}><Search className="size-4" />{lang === 'ar' ? 'بحث' : 'Search'}</button>
                    <button role="menuitem" type="button" disabled={!data?.messages?.length} className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent disabled:opacity-40" onClick={() => void shareConversation()}><Share2 className="size-4" />{lang === 'ar' ? 'مشاركة المحادثة' : 'Share conversation'}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setMediaOnly((v) => !v); setSearchOpen(false); setChatMenuOpen(false) }}><Images className="size-4" />{lang === 'ar' ? (mediaOnly ? 'عرض كل الرسائل' : 'وسائط ومستندات') : (mediaOnly ? 'All messages' : 'Media & documents')}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setNewGroupOpen(true); setChatMenuOpen(false) }}><Users className="size-4" />{lang==='ar'?'مجموعة جديدة':'New group'}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setInfoOpen(true); setChatMenuOpen(false) }}><Avatar name="" size={18} />{lang === 'ar' ? (isGroup ? 'معلومات المجموعة' : 'عرض جهة الاتصال') : (isGroup ? 'Group info' : 'View contact')}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);await updateSettings({conversationId,favorite:!convo.mySettings.favorite})}}><Star className="size-4" />{lang==='ar'?(convo.mySettings.favorite?'إزالة من القائمة':'إضافة إلى القائمة'):(convo.mySettings.favorite?'Remove from list':'Add to list')}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);await updateSettings({conversationId,mutedUntil:convo.mySettings.mutedUntil && convo.mySettings.mutedUntil>Date.now()?null:Date.now()+8*60*60*1000})}}><VolumeX className="size-4" />{lang==='ar'?(convo.mySettings.mutedUntil && convo.mySettings.mutedUntil>Date.now()?'إلغاء كتم الإشعارات':'كتم الإشعارات 8 ساعات'):(convo.mySettings.mutedUntil && convo.mySettings.mutedUntil>Date.now()?'Unmute notifications':'Mute notifications for 8 hours')}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);const choice=window.prompt(lang==='ar'?'الرسائل ذاتية الاختفاء: 0 إيقاف، 1 يوم، 7 أيام، 90 يوماً':'Disappearing messages: 0 off, 1 day, 7 days, 90 days','0');const ms=choice==='1'?86400000:choice==='7'?604800000:choice==='90'?7776000000:choice==='0'?0:null;if(ms!==null)await updateSettings({conversationId,disappearingAfterMs:ms})}}><Eraser className="size-4" />{lang==='ar'?'الرسائل ذاتية الاختفاء':'Disappearing messages'}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setChatMenuOpen(false); setBackgroundOpen(true) }}><Palette className="size-4" />{lang==='ar'?'خلفية المحادثة':'Chat background'}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);if(!window.confirm(lang==='ar'?'مسح كل الرسائل من جهازك فقط؟':'Clear messages on your device only?'))return;await clearMessages({conversationId});setMenuNotice(lang==='ar'?'تم مسح سجل المحادثة من عندك':'Chat history cleared on your device')}}><Trash2 className="size-4" />{lang==='ar'?'مسح محتوى الدردشة':'Clear chat'}</button>
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm text-destructive hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);if(!window.confirm(lang==='ar'?'حذف المحادثة من قائمتك فقط؟ ستبقى نسخة الطرف الآخر محفوظة.':'Delete this chat from your list only? The other person keeps their copy.'))return;const result=await deleteChat({conversationId});if(result.status==='ok')await navigate({to:'/'});else setMenuNotice(lang==='ar'?'تعذر حذف المحادثة':'Could not delete chat')}}><Trash2 className="size-4" />{lang==='ar'?'حذف المحادثة من عندي':'Delete chat for me'}</button>
                    {!isGroup && otherMember && <>
                      <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);const category=window.prompt(lang==='ar'?'سبب الإبلاغ: spam أو harassment أو scam أو inappropriate أو impersonation أو other':'Report reason: spam, harassment, scam, inappropriate, impersonation, other','spam');if(!category)return;const allowed=['spam','harassment','scam','inappropriate','impersonation','other'] as const;if(!allowed.includes(category as typeof allowed[number])){setMenuNotice(lang==='ar'?'سبب الإبلاغ غير صالح':'Invalid report reason');return}const details=window.prompt(lang==='ar'?'تفاصيل إضافية (اختياري)':'Additional details (optional)')??'';const res=await reportUser({reportedId:otherMember.userId,category:category as typeof allowed[number],details});setMenuNotice(res.ok?(lang==='ar'?'تم إرسال البلاغ':'Report submitted'):(lang==='ar'?'تعذر إرسال البلاغ أو أن الميزة معطلة':'Could not submit report or feature disabled'))}}><ShieldAlert className="size-4" />{lang==='ar'?'إبلاغ':'Report'}</button>
                      <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm text-destructive hover:bg-accent" onClick={async()=>{setChatMenuOpen(false);if(!window.confirm(lang==='ar'?'هل تريد حظر جهة الاتصال؟':'Block this contact?'))return;const res=await blockUser({userId:otherMember.userId});setMenuNotice(res.ok?(lang==='ar'?'تم الحظر':'Blocked'):(lang==='ar'?'تعذر الحظر أو أن الميزة معطلة':'Could not block or feature disabled'))}}><Ban className="size-4" />{lang==='ar'?'حظر':'Block'}</button>
                    </>}
                    <button role="menuitem" type="button" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={()=>{setChatMenuOpen(false);setMenuNotice(lang==='ar'?'لإضافة اختصار: افتح قائمة المتصفح ثم اختر إضافة إلى الشاشة الرئيسية':'To add a shortcut: open your browser menu and choose Add to Home screen')}}><Plus className="size-4" />{lang==='ar'?'إضافة اختصار':'Add shortcut'}</button>
                  </div>
                </>}
              </div>
            </div>
          )}
        </div>
      </header>
      {isGroup && <GroupCallBadge conversationId={conversationId} />}
      {newGroupOpen && <NewGroupDialog onClose={() => setNewGroupOpen(false)} />}
      {shareContactOpen && <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md max-h-[80vh] overflow-hidden rounded-2xl bg-card p-4 shadow-xl"><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{lang === 'ar' ? 'اختر جهة اتصال لإرسالها' : 'Choose a contact to share'}</h3><button type="button" onClick={() => setShareContactOpen(false)} aria-label="Close"><X className="size-5" /></button></div><button type="button" onClick={() => void pickPhoneContactForChat()} className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl border border-primary/40 px-3 py-2.5 text-sm font-medium text-primary hover:bg-primary/10"><Contact className="size-4" />{lang === 'ar' ? 'اختيار من جهات اتصال الهاتف' : 'Choose from phone contacts'}</button>{shareableContacts == null ? <p className="py-6 text-center text-sm text-muted-foreground">{t('loading')}</p> : shareableContacts.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">{lang === 'ar' ? 'لا توجد جهات اتصال محفوظة. أضف جهات اتصال أولاً من قسم جهات الاتصال.' : 'No saved contacts yet. Add contacts from the Contacts section first.'}</p> : <ul className="max-h-[60vh] space-y-1 overflow-y-auto">{shareableContacts.map(contact => <li key={contact.userId}><button type="button" onClick={() => void shareContact({ name: contactLabel(contact), phone: contact.phone })} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-start hover:bg-accent"><Avatar name={contactLabel(contact)} src={contact.avatarUrl} size={40} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold" dir="auto">{contactLabel(contact)}</span><span className="block text-xs text-muted-foreground" dir="ltr">{contact.phone}</span></span><Contact className="size-4 text-muted-foreground" /></button></li>)}</ul>}<div className="mt-3 flex justify-end"><button type="button" onClick={() => setShareContactOpen(false)} className="rounded-lg px-3 py-2 text-sm">{t('cancel')}</button></div></div></div>}
      {pollOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md rounded-2xl bg-card p-4 shadow-xl"><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{lang === 'ar' ? 'إنشاء استطلاع رأي' : 'Create a poll'}</h3><button type="button" onClick={() => setPollOpen(false)} aria-label="Close"><X className="size-5" /></button></div><input value={pollQuestion} onChange={e => setPollQuestion(e.target.value)} maxLength={240} placeholder={lang === 'ar' ? 'السؤال' : 'Question'} className="mb-3 w-full rounded-lg border border-input bg-background px-3 py-2" />{pollOptions.map((option,i)=><input key={i} value={option} onChange={e=>setPollOptions(old=>old.map((v,j)=>j===i?e.target.value:v))} maxLength={100} placeholder={`${lang==='ar'?'الخيار':'Option'} ${i+1}`} className="mb-2 w-full rounded-lg border border-input bg-background px-3 py-2" />)}{pollOptions.length<10 && <button type="button" className="mb-3 text-sm text-primary" onClick={()=>setPollOptions(old=>[...old,''])}>{lang==='ar'?'إضافة خيار':'Add option'}</button>}<div className="flex justify-end gap-2"><button type="button" onClick={()=>setPollOpen(false)} className="rounded-lg px-3 py-2 text-sm">{t('cancel')}</button><button type="button" onClick={()=>void submitPoll()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">{lang==='ar'?'إنشاء':'Create'}</button></div></div></div>}
      {infoOpen && convo && (
        <InfoDialog convo={convo} onClose={() => setInfoOpen(false)} />
      )}

      {searchOpen && <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-2"><Search className="size-4 text-muted-foreground" /><input autoFocus value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder={lang === 'ar' ? 'ابحث في هذه المحادثة' : 'Search this chat'} className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" /><button type="button" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchText('') }} className="rounded-full p-1 hover:bg-accent"><X className="size-4" /></button></div>}
      {menuNotice && <div role="status" className="border-b border-border bg-muted px-3 py-2 text-center text-xs">{menuNotice}<button type="button" className="ms-2 underline" onClick={() => setMenuNotice('')}>{t('close')}</button></div>}
      {mediaOnly && <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2 text-sm"><span>{lang === 'ar' ? 'الوسائط والمستندات' : 'Media & documents'}</span><button type="button" onClick={() => setMediaOnly(false)} className="font-medium text-primary">{lang === 'ar' ? 'إظهار الكل' : 'Show all'}</button></div>}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
        {polls && polls.length>0 && <div className="mb-4 space-y-3">{polls.map(poll=><div key={poll._id} className="max-w-[90%] rounded-xl border border-border bg-card p-3 shadow-sm"><p className="mb-2 text-sm font-semibold">{poll.question}</p>{poll.options.map((option,i)=><button key={i} type="button" disabled={poll.closed} onClick={()=>void votePoll({pollId:poll._id,optionIndex:i})} className={`mb-1 flex w-full items-center justify-between rounded-lg border px-3 py-2 text-start text-sm ${poll.myVote===i?'border-primary bg-primary/10':'border-border hover:bg-accent'}`}><span>{option}</span><span className="text-xs text-muted-foreground">{poll.counts[i]}</span></button>)}<p className="mt-1 text-[11px] text-muted-foreground">{poll.closed?(lang==='ar'?'مغلق':'Closed'):(lang==='ar'?'يمكنك تغيير تصويتك':'You can change your vote')}</p></div>)}</div>}

        {data?.hasMore && (
          <div className="mb-3 text-center">
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              className="rounded-full bg-card px-4 py-1.5 text-sm font-medium text-primary shadow-sm hover:bg-accent"
            >
              {t('loadOlder')}
            </button>
          </div>
        )}
        {data === undefined ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t('loading')}
          </p>
        ) : data.messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t('emptyThread')}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {data.messages.filter((m) => (!mediaOnly || m.kind !== 'text') && (!searchText.trim() || `${m.text} ${m.fileName} ${m.senderName}`.toLocaleLowerCase().includes(searchText.trim().toLocaleLowerCase()))).map((m, i, visibleMessages) => {
              const prev = visibleMessages[i - 1]
              const showName = isGroup && !m.mine && prev?.senderId !== m.senderId
              const previousTime = prev?._creationTime ?? Number.NEGATIVE_INFINITY
              const callsAtThisPoint = (callEvents ?? []).filter(call => call.startedAt > previousTime && call.startedAt <= m._creationTime).sort((a, b) => a.startedAt - b.startedAt)
              return (
                <Fragment key={m._id}>
                {callsAtThisPoint.map(call => <CallEventCard key={call._id} call={call} lang={lang} />)}
                <div
                  key={m._id}
                  className={`max-w-[82%] sm:max-w-[70%] ${
                    m.mine ? 'ml-auto' : 'mr-auto'
                  }`}
                >
                  <div
                    onTouchStart={() => {
                      if (m.deleted) return
                      if (longPressTimer.current) clearTimeout(longPressTimer.current)
                      longPressTimer.current = setTimeout(() => {
                        setMessageMenuId(m._id)
                        setConfirmId(null)
                      }, 520)
                    }}
                    onTouchEnd={() => {
                      if (longPressTimer.current) clearTimeout(longPressTimer.current)
                      longPressTimer.current = null
                    }}
                    onTouchMove={() => {
                      if (longPressTimer.current) clearTimeout(longPressTimer.current)
                      longPressTimer.current = null
                    }}
                    onTouchCancel={() => {
                      if (longPressTimer.current) clearTimeout(longPressTimer.current)
                      longPressTimer.current = null
                    }}
                    className={`message-bubble rounded-2xl px-3 py-2 shadow-sm ${
                      m.mine
                        ? 'message-bubble-out bg-bubble-out text-bubble-out-foreground'
                        : 'message-bubble-in bg-bubble-in text-bubble-in-foreground'
                    }`}
                  >
                    {showName && (
                      <div className="mb-0.5 flex items-center gap-1.5">
                        <Avatar
                          name={m.senderName}
                          src={m.senderAvatarUrl}
                          size={20}
                        />
                        <p className="text-xs font-semibold text-primary" dir="auto">
                          {m.senderName}
                        </p>
                      </div>
                    )}
                    {m.deleted && (
                      <p className="text-sm italic opacity-75" dir="auto">
                        {t('messageDeleted')}
                      </p>
                    )}
                    {!m.deleted && m.replyTo && (
                      <div className="mb-2 rounded-lg border-s-2 border-primary/70 bg-black/5 px-2.5 py-1.5 text-xs dark:bg-white/5">
                        <p className="font-semibold" dir="auto">{m.replyTo.senderName || (lang === 'ar' ? 'رسالة' : 'Message')}</p>
                        <p className="mt-0.5 line-clamp-2 opacity-80" dir="auto">{m.replyTo.text || (lang === 'ar' ? 'مرفق' : 'Attachment')}</p>
                      </div>
                    )}
                    {!m.deleted && m.kind !== 'text' && (
                      <Attachment
                        messageId={m._id}
                        kind={m.kind}
                        fileName={m.fileName}
                        fileType={m.fileType}
                        fileSize={m.fileSize}
                        mine={m.mine}
                        onDeleteForMe={() => void removeMessage(m._id, 'me')}
                        onDeleteForEveryone={() => void removeMessage(m._id, 'everyone')}
                      />
                    )}
                    {!m.deleted && m.text && (
                      <MessageText
                        m={m}
                        view={me?.translationView ?? 'translated'}
                        viewerLang={me?.language ?? ''}
                        onRetry={retryTranslation}
                      />
                    )}
                    {!m.deleted && <div className="relative mt-2 flex flex-wrap items-center gap-1" aria-label={lang === 'ar' ? 'التفاعلات على الرسالة' : 'Message reactions'}>
                      <button type="button" aria-label={lang === 'ar' ? 'إضافة تفاعل' : 'Add reaction'} title={lang === 'ar' ? 'إضافة تفاعل' : 'Add reaction'} aria-expanded={reactionPickerId === m._id} onClick={() => setReactionPickerId(reactionPickerId === m._id ? null : m._id)} className="inline-flex size-7 items-center justify-center rounded-full border border-border/70 bg-background/70 text-muted-foreground hover:bg-accent" ><Smile className="size-4" /></button>
                      {(m.reactionCounts ?? []).filter(item => item.count > 0).map(item => <button key={item.emoji} type="button" aria-label={`${lang === 'ar' ? 'تفاعل' : 'React'} ${item.emoji} (${item.count})`} aria-pressed={m.myReaction === item.emoji} onClick={async () => { try { const result = await reactToMessage({ messageId: m._id, emoji: item.emoji as typeof REACTION_EMOJIS[number] }); if (!result?.ok) throw new Error('REACTION_NOT_SAVED'); } catch { alert(lang === 'ar' ? 'تعذر تحديث التفاعل. حاول مجدداً.' : 'Could not update reaction. Try again.'); } }} className={`inline-flex min-h-7 items-center justify-center gap-1 rounded-full border px-2 ${m.myReaction === item.emoji ? 'border-primary bg-primary/15 ring-1 ring-primary/30' : 'border-border/70 bg-background/70 hover:bg-accent'}`}><span className="text-base leading-none">{item.emoji}</span>{item.count > 1 && <span className="text-[10px] font-semibold tabular-nums">{item.count}</span>}</button>)}
                      {reactionPickerId === m._id && <EmojiPanel emojis={REACTION_EMOJIS} maxHeight="max-h-48" className="absolute bottom-full start-0 z-50 mb-2" itemLabel={(emoji) => `${lang === 'ar' ? 'تفاعل' : 'React'} ${emoji}`} onPick={async (emoji) => { setReactionPickerId(null); try { const result = await reactToMessage({ messageId: m._id, emoji }); if (!result?.ok) throw new Error('REACTION_NOT_SAVED'); } catch { alert(lang === 'ar' ? 'تعذر تحديث التفاعل. حاول مجدداً.' : 'Could not update reaction. Try again.'); } }} />}
                    </div>}
                    <div
                      className={`mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-[11px] leading-none ${
                        m.mine ? 'text-bubble-out-foreground/75' : 'text-muted-foreground'
                      }`}
                    >
                      {!m.deleted && (
                        <div className="relative basis-full">
                          <button type="button" aria-label={lang === 'ar' ? 'خيارات الرسالة' : 'Message options'} title={lang === 'ar' ? 'خيارات الرسالة' : 'Message options'} onClick={() => { setMessageMenuId(messageMenuId === m._id ? null : m._id); setConfirmId(null) }} onContextMenu={(e) => { e.preventDefault(); setMessageMenuId(m._id) }} className="-m-1.5 rounded p-1.5 opacity-70 hover:bg-black/10 hover:opacity-100">
                            <MoreVertical className="size-3.5" />
                          </button>
                          {messageMenuId === m._id && (
                            <>
                              <button type="button" aria-label="Close message options" className="fixed inset-0 z-30 cursor-default" onClick={() => { setMessageMenuId(null); setConfirmId(null) }} />
                              <div role="menu" className="relative z-40 mt-2 w-full max-w-64 overflow-hidden rounded-xl border border-border bg-card py-1 text-foreground shadow-xl">
                                {!editing && m.kind === 'text' && <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs hover:bg-accent" onClick={() => { setReplying({ id: m._id, senderName: m.senderName, text: m.text }); setMessageMenuId(null) }}><Reply className="size-3.5" />{lang === 'ar' ? 'رد' : 'Reply'}</button>}
                                {m.text && <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs hover:bg-accent" onClick={() => { void navigator.clipboard?.writeText(m.text); setMessageMenuId(null) }}><Copy className="size-3.5" />{lang === 'ar' ? 'نسخ' : 'Copy'}</button>}
                                {(m.text || m.fileName) && <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs hover:bg-accent" onClick={() => { setMessageMenuId(null); void shareMessage(m) }}><Share2 className="size-3.5" />{lang === 'ar' ? 'مشاركة' : 'Share'}</button>}
                                {m.mine && m.kind === 'text' && !editing && Date.now() - m._creationTime <= 15 * 60 * 1000 && <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs hover:bg-accent" onClick={() => { setEditing({ id: m._id, text: m.text }); setText(m.text); setMessageMenuId(null) }}><Edit3 className="size-3.5" />{lang === 'ar' ? 'تعديل' : 'Edit'}</button>}
                                {confirmId !== m._id ? <button role="menuitem" type="button" className="flex w-full items-center gap-2 px-3 py-2 text-start text-xs text-destructive hover:bg-accent" onClick={() => setConfirmId(m._id)}><Trash2 className="size-3.5" />{lang === 'ar' ? 'حذف' : 'Delete'}</button> : (
                                  <div className="border-t border-border px-3 py-2">
                                    <p className="mb-2 text-xs font-medium">{m.mine ? t('deleteAsk') : t('deleteForMeAsk')}</p>
                                    {m.mine && <button type="button" className="mb-2 block w-full text-start text-xs font-semibold" onClick={() => void removeMessage(m._id, 'everyone')}>{t('deleteForEveryone')}</button>}
                                    <button type="button" className="mb-2 block w-full text-start text-xs font-semibold" onClick={() => void removeMessage(m._id, 'me')}>{m.mine ? t('deleteForMe') : t('deleteConfirm')}</button>
                                    <button type="button" className="block w-full text-start text-xs opacity-70" onClick={() => setConfirmId(null)}>{t('cancel')}</button>
                                  </div>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                      {m.edited && <span className="italic">{lang === 'ar' ? 'معدّلة' : 'edited'}</span>}
                      <span>{formatMessageTime(m._creationTime, lang)}</span>
                      {m.mine && !m.deleted && <span aria-label={m.recipientCount > 0 && m.readByCount === m.recipientCount ? (lang === 'ar' ? 'تمت القراءة' : 'Read') : (lang === 'ar' ? 'تم الإرسال' : 'Sent')} title={m.recipientCount > 0 && m.readByCount === m.recipientCount ? (lang === 'ar' ? 'تمت القراءة' : 'Read') : (lang === 'ar' ? 'تم الإرسال' : 'Sent')} className={`font-semibold tracking-[-0.18em] ${m.recipientCount > 0 && m.readByCount === m.recipientCount ? 'text-sky-600' : 'text-muted-foreground/70'}`}>✓✓</span>}
                    </div>
                  </div>
                </div>
                {i === visibleMessages.length - 1 && (callEvents ?? []).filter(call => call.startedAt > m._creationTime).sort((a, b) => a.startedAt - b.startedAt).map(call => <CallEventCard key={call._id} call={call} lang={lang} />)}
                </Fragment>
              )
            })}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {sendNotice && (
        <p role="alert" className="px-4 pb-1 text-sm font-medium text-destructive">{t(sendNotice)}</p>
      )}
      {(uploading || uploadError || deleteError) && (
        <p
          role="status"
          className={`px-4 py-1.5 text-center text-xs ${
            uploadError || deleteError
              ? 'font-medium text-destructive'
              : 'text-muted-foreground'
          }`}
        >
          {deleteError
            ? t('deleteFailed')
            : uploadError
              ? t('uploadFailed')
              : `${t('uploading')} ${uploadProgress}%`}
        </p>
      )}

      <div className="safe-bottom relative border-t border-border bg-card px-2 py-2 sm:px-4">
        {editing && <div className="mb-2 flex items-center justify-between rounded-lg bg-muted px-3 py-1.5 text-xs"><span>{lang === 'ar' ? 'تعديل الرسالة' : 'Editing message'}</span><button type="button" onClick={() => { setEditing(null); setText('') }} className="font-semibold underline">{t('cancel')}</button></div>}
        {replying && !editing && <div className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-xs"><div className="min-w-0 border-s-2 border-primary ps-2"><p className="font-semibold">{lang === 'ar' ? `رد على ${replying.senderName || 'رسالة'}` : `Replying to ${replying.senderName || 'message'}`}</p><p className="truncate opacity-75" dir="auto">{replying.text}</p></div><button type="button" onClick={() => setReplying(null)} className="shrink-0 font-semibold underline">{t('cancel')}</button></div>}
        <div className="flex items-end gap-2">
          {/* Photos & videos open the gallery directly; "file" opens the file manager. */}
          <input ref={galleryRef} type="file" accept="image/*,video/*" className="hidden" onChange={onPickFile} />
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPickFile} />
          <input ref={fileRef} type="file" className="hidden" onChange={onPickFile} />
          <div className="relative">
            <button
              type="button"
              onClick={() => setAttachOpen((o) => !o)}
              disabled={uploading}
              aria-label={lang === 'ar' ? 'الوسائط والمستندات' : 'Media and documents'}
              aria-expanded={attachOpen}
              title={lang === 'ar' ? 'الوسائط والمستندات' : 'Media and documents'}
              className="rounded-full p-2.5 text-muted-foreground hover:bg-accent disabled:opacity-50"
            >
              <Plus className="size-5" />
            </button>
            {attachOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setAttachOpen(false)} aria-hidden />
                <div role="menu" aria-label={lang === 'ar' ? 'إرسال وسائط أو مستندات' : 'Send media or documents'} className="absolute bottom-full start-0 z-20 mb-2 w-64 overflow-hidden rounded-xl border border-border bg-card py-2 shadow-xl">
                  <p className="px-4 pb-2 text-xs font-semibold text-muted-foreground">{lang === 'ar' ? 'الوسائط والمستندات' : 'Media & documents'}</p>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); galleryRef.current?.click() }}>
                    <Images className="size-5 text-muted-foreground" aria-hidden />
                    <span className="flex flex-col"><span className="font-medium">{lang === 'ar' ? 'الصور ومقاطع الفيديو' : 'Photos and videos'}</span><span className="text-xs text-muted-foreground">{lang === 'ar' ? 'اختيار من الاستديو' : 'Choose from gallery'}</span></span>
                  </button>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); fileRef.current?.click() }}>
                    <FileText className="size-5 text-muted-foreground" aria-hidden />
                    <span className="flex flex-col"><span className="font-medium">{lang === 'ar' ? 'المستندات والملفات' : 'Documents and files'}</span><span className="text-xs text-muted-foreground">{lang === 'ar' ? 'PDF وWord وملفات أخرى' : 'PDF, Word and other files'}</span></span>
                  </button>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); setShareContactOpen(true) }}><Contact className="size-5 text-muted-foreground" />{lang==='ar'?'جهة اتصال':'Contact'}</button>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); void shareLocation() }}><MapPin className="size-5 text-muted-foreground" />{lang==='ar'?'الموقع':'Location'}</button>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); void shareEvent() }}><CalendarDays className="size-5 text-muted-foreground" />{lang==='ar'?'مناسبة':'Event'}</button>
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); setPollOpen(true) }}><BarChart3 className="size-5 text-muted-foreground" />{lang==='ar'?'استطلاع رأي':'Poll'}</button>
                  <div className="my-1 border-t border-border" />
                  <button type="button" role="menuitem" className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm hover:bg-accent" onClick={() => { setAttachOpen(false); cameraRef.current?.click() }}>
                    <Camera className="size-5 text-muted-foreground" aria-hidden />
                    <span className="flex flex-col"><span className="font-medium">{lang === 'ar' ? 'الكاميرا' : 'Camera'}</span><span className="text-xs text-muted-foreground">{lang === 'ar' ? 'التقاط صورة أو فيديو الآن' : 'Capture a photo or video now'}</span></span>
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="relative flex min-w-0 flex-1 items-end gap-1">
          {emojiOpen && <EmojiPanel role="dialog" label={lang === 'ar' ? 'اختيار إيموجي' : 'Choose emoji'} emojis={REACTION_EMOJIS} className="absolute bottom-full start-0 z-30 mb-2" itemLabel={(emoji) => `${lang === 'ar' ? 'إدراج' : 'Insert'} ${emoji}`} onPick={insertEmoji} />}
          <button type="button" aria-label={lang === 'ar' ? 'إضافة إيموجي' : 'Add emoji'} aria-expanded={emojiOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => setEmojiOpen(value => !value)} className="mb-1 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><Smile className="size-6" /></button>
          <textarea
            ref={messageInputRef}
            dir="auto"
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void submit()
              }
            }}
            placeholder={t('typeMessage')}
            maxLength={4000}
            className="max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-input bg-background px-4 py-2.5 text-base placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/30"
          />
          </div>
          {text.trim() ? (
            <button
              type="button"
              onClick={() => void submit()}
              aria-label={editing ? (lang === 'ar' ? 'حفظ التعديل' : 'Save edit') : t('send')}
              className="rounded-full bg-primary p-2.5 text-primary-foreground hover:opacity-90"
            >
              <Send className="size-5 rtl:-scale-x-100" />
            </button>
          ) : (
            <VoiceRecorder onSend={uploadFile} disabled={uploading} />
          )}
        </div>
      </div>
      {backgroundOpen && <ChatBackgroundDialog current={convo?.mySettings.chatTheme} onClose={() => setBackgroundOpen(false)} onSave={(theme) => saveChatBackground(updateSettings, conversationId, theme)} />}
    </ChatSurface>
  )
}

function CallEventCard({ call, lang }: { call: CallEvent; lang: string }) {
  const missed = call.status === 'missed'
  const declined = call.status === 'declined'
  const seconds = Math.floor(call.durationMs / 1000)
  const duration = seconds >= 3600
    ? [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
    : [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
  const ar = lang === 'ar'
  return (
    <div className="mx-auto my-2 flex w-full max-w-[90%] items-center gap-3 rounded-xl border border-border bg-card/90 px-3 py-2.5 shadow-sm" aria-label={ar ? 'حدث مكالمة' : 'Call event'}>
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${missed ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}`}>
        {call.mode === 'video' ? <Video className="size-4" /> : <Phone className="size-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">
          {ar ? (missed ? 'مكالمة فائتة' : declined ? 'مكالمة مرفوضة' : call.direction === 'outgoing' ? 'مكالمة صادرة' : 'مكالمة واردة') : (missed ? 'Missed call' : declined ? 'Declined call' : call.direction === 'outgoing' ? 'Outgoing call' : 'Incoming call')}
        </span>
        <span className="block text-xs text-muted-foreground">
          {call.mode === 'video' ? (ar ? 'فيديو' : 'Video') : (ar ? 'صوتية' : 'Audio')}{call.durationMs > 0 ? ` · ${duration}` : ''}
        </span>
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground" dir="auto">
        {new Date(call.startedAt).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })}
      </span>
    </div>
  )
}

function MessageText({
  m,
  view,
  viewerLang,
  onRetry,
}: {
  m: Msg
  view: View
  viewerLang: string
  onRetry: (id: Id<'messages'>) => void
}) {
  const { t } = useI18n()
  const [flip, setFlip] = useState(false)
  const [openUrl, setOpenUrl] = useState<string | null>(null)
  const tr = m.translation
  const hasTranslation =
    !m.mine && tr?.status === 'done' && !!tr.text && tr.text.trim() !== m.text.trim()
  const pending =
    !m.mine &&
    !!viewerLang &&
    m.sourceLang !== viewerLang &&
    (tr === null || tr.status === 'pending')
  const failed = !m.mine && tr?.status === 'failed'
  const sourceName = LANGUAGES.find((l) => l.code === m.sourceLang)?.native ?? ''

  const showTranslated = hasTranslation && (view !== 'original') !== flip
  const main = showTranslated && tr ? tr.text : m.text
  const linkClass =
    'mt-1 block text-start text-xs underline underline-offset-2 opacity-80 hover:opacity-100'
  const renderLinkedText = (value: string) => {
    const urlPattern = /https?:\/\/[^\s<]+/gi
    const parts: React.ReactNode[] = []
    let lastIndex = 0
    for (const match of value.matchAll(urlPattern)) {
      const raw = match[0]
      const trailing = raw.match(/[),.!?؛،]+$/)?.[0] ?? ''
      const href = trailing ? raw.slice(0, -trailing.length) : raw
      const index = match.index ?? 0
      if (index > lastIndex) parts.push(value.slice(lastIndex, index))
      if (href) parts.push(
        <a key={index} href={href} onClick={(event) => { event.preventDefault(); setOpenUrl(href) }} className="font-medium text-primary underline decoration-primary/60 underline-offset-2 break-all" dir="ltr">
          {href}
        </a>,
      )
      if (trailing) parts.push(trailing)
      lastIndex = index + raw.length
    }
    if (lastIndex < value.length) parts.push(value.slice(lastIndex))
    return parts.length ? parts : value
  }

  return (
    <div>
      <p
        dir="auto"
        className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]"
      >
        {renderLinkedText(main)}
      </p>
      {openUrl && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-background" role="dialog" aria-modal="true" aria-label={viewerLang === 'ar' ? 'فتح الرابط' : 'Open link'}>
          <div className="flex items-center gap-2 border-b border-border p-3">
            <button type="button" onClick={() => setOpenUrl(null)} className="rounded-full p-2 hover:bg-accent" aria-label={viewerLang === 'ar' ? 'إغلاق' : 'Close'}><X className="size-5" /></button>
            <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" dir="ltr">{openUrl}</p>
            <a href={openUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-lg border border-border px-3 py-2 text-xs font-medium">{viewerLang === 'ar' ? 'فتح بالمتصفح' : 'Open in browser'}</a>
          </div>
          <iframe title={openUrl} src={openUrl} className="min-h-0 flex-1 bg-white" referrerPolicy="no-referrer" sandbox="allow-forms allow-scripts allow-popups allow-popups-to-escape-sandbox" />
          <p className="border-t border-border px-3 py-2 text-center text-[11px] text-muted-foreground">{viewerLang === 'ar' ? 'إذا لم تظهر الصفحة، استخدم «فتح بالمتصفح».' : 'If the page does not load, use “Open in browser”.'}</p>
        </div>
      )}
      {hasTranslation && view === 'both' && (
        <div className="mt-1.5 border-t border-current/20 pt-1.5 opacity-80">
          <p className="mb-0.5 text-[11px] font-medium">
            {t('original')}
            {sourceName ? ` · ${sourceName}` : ''}
          </p>
          <p
            dir="auto"
            className="text-sm break-words whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {renderLinkedText(m.text)}
          </p>
        </div>
      )}
      {hasTranslation && view !== 'both' && (
        <button type="button" onClick={() => setFlip((f) => !f)} className={linkClass}>
          {showTranslated
            ? `${t('translatedFrom')}${sourceName ? ` ${sourceName}` : ''} · ${t('showOriginal')}`
            : t('showTranslation')}
        </button>
      )}
      {pending && (
        <p className="mt-1 text-xs italic opacity-70" role="status">
          {t('translating')}
        </p>
      )}
      {failed && (
        <button type="button" onClick={() => onRetry(m._id)} className={linkClass}>
          {t('translationFailed')} · {t('retry')}
        </button>
      )}
    </div>
  )
}

function Attachment({
  messageId,
  kind,
  fileName,
  fileType,
  fileSize,
  mine,
  onDeleteForMe,
  onDeleteForEveryone,
}: {
  messageId: Id<'messages'>
  kind: 'image' | 'file' | 'text'
  fileName: string
  fileType: string
  fileSize: number
  mine: boolean
  onDeleteForMe: () => void
  onDeleteForEveryone: () => void
}) {
  const { t, lang } = useI18n()
  const getUrl = useAction(api.messages.getAttachmentUrl)
  const isVoiceFile = fileType.startsWith('audio/') || /^voice-\d+\.(webm|m4a|ogg|mp4|wav)$/i.test(fileName)
  const voiceData = useQuery(api.voiceTranslation.getForMessage, isVoiceFile ? { messageId } : 'skip')
  const translateVoice = useAction(api.voiceTranslation.translate)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const voiceAttempted = useRef(false)
  const translatedAudioRef = useRef<HTMLAudioElement | null>(null)
  const [voiceSpeed, setVoiceSpeed] = useState(1)
  const [url, setUrl] = useState<string | null>(() => peekAttachment(messageId))
  const [failed, setFailed] = useState(false)
  const [mediaMenuOpen, setMediaMenuOpen] = useState(false)
  const [deleteChoicesOpen, setDeleteChoicesOpen] = useState(false)
  const [nearViewport, setNearViewport] = useState(() => !!peekAttachment(messageId))
  const attachmentRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const node = attachmentRef.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') {
      setNearViewport(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true)
          observer.disconnect()
        }
      },
      { rootMargin: '320px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [messageId])

  useEffect(() => {
    if (!nearViewport) return
    let cancelled = false
    const persist =
      kind === 'image' ||
      fileType.startsWith('audio/') ||
      /^voice-\d+\.(webm|m4a|ogg|mp4|wav)$/i.test(fileName)
    loadAttachment(
      messageId,
      async () => {
        const res = await getUrl({ messageId })
        return res ? { url: res.url, expiresAt: res.expiresAt } : null
      },
      persist,
    )
      .then((resolved) => {
        if (cancelled) return
        if (resolved) setUrl(resolved)
        else setFailed(true)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
  }, [messageId, kind, fileName, getUrl, nearViewport])

  useEffect(() => {
    if (translatedAudioRef.current) translatedAudioRef.current.playbackRate = voiceSpeed
  }, [voiceSpeed, voiceData?.translatedAudioUrl])

  useEffect(() => {
    if (!isVoiceFile || !nearViewport || !voiceData || voiceData.translatedAudioUrl || voiceBusy || voiceAttempted.current) return
    voiceAttempted.current = true
    setVoiceBusy(true)
    void translateVoice({ messageId })
      .then(result => { if (!result?.ok) throw new Error(result?.reason || 'VOICE_TRANSLATION_FAILED') })
      .catch(error => setVoiceError(error instanceof Error ? error.message : (lang === 'ar' ? 'تعذرت ترجمة الرسالة الصوتية' : 'Voice translation failed')))
      .finally(() => setVoiceBusy(false))
  }, [isVoiceFile, nearViewport, voiceData, voiceBusy, translateVoice, messageId, lang])

  async function saveAttachment() {
    if (!url) return
    const response = await fetch(url)
    if (!response.ok) throw new Error('Download failed')
    const blob = await response.blob()
    const objectUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = fileName || 'attachment'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(objectUrl)
    setMediaMenuOpen(false)
  }

  async function shareAttachment() {
    if (!url) return
    const result = await shareMediaUrl({ url, fileName: fileName || 'attachment', mimeType: fileType, title: fileName || 'WAYTELGRM' })
    // Only devices with no working share sheet (desktop) fall back to saving the file.
    if (result === 'unsupported' || result === 'failed') await saveAttachment()
  }

  const [voiceShareNote, setVoiceShareNote] = useState('')
  async function shareTranslatedVoice() {
    const audioUrl = voiceData?.translatedAudioUrl
    if (!audioUrl) return
    setVoiceShareNote('')
    const result = await shareMediaUrl({
      url: audioUrl,
      fileName: `WAYTELGRM-translation.${audioUrl.split('?')[0].match(/\.([A-Za-z0-9]+)$/)?.[1] ?? 'wav'}`,
      title: lang === 'ar' ? 'صوت الترجمة - WAYTELGRM' : 'Translated voice - WAYTELGRM',
      text: lang === 'ar' ? 'صوت الترجمة من WAYTELGRM' : 'WAYTELGRM translated voice',
      linkFallback: true,
    })
    setVoiceShareNote(shareResultNotice(result, lang))
  }

  const isAudio =
    kind === 'file' &&
    (fileType.startsWith('audio/') || /^voice-\d+\.(webm|m4a|ogg|mp4|wav)$/i.test(fileName))
  if (isAudio) {
    if (failed) return <p ref={attachmentRef as React.RefObject<HTMLParagraphElement>} className="text-sm">{t('attachmentFailed')}</p>
    if (!url) {
      return <div ref={attachmentRef as React.RefObject<HTMLDivElement>} className="h-10 w-56 max-w-full animate-pulse rounded-full bg-muted" />
    }
    return (
      <div className="flex max-w-full flex-col gap-2">
        <audio
          ref={attachmentRef as React.RefObject<HTMLAudioElement>}
          src={url}
          controls
          preload="metadata"
          className="h-10 w-56 max-w-full"
        />
        {voiceData?.transcript && (
          <div className="max-w-72 rounded-xl border border-border/70 bg-background/70 p-2 text-xs">
            <p className="mb-1 font-semibold text-muted-foreground">{lang === 'ar' ? 'النص الأصلي للصوت' : 'Voice transcript'}</p>
            <p dir="auto" className="whitespace-pre-wrap break-words">{voiceData.transcript}</p>
            {voiceData.translatedText && <><div className="my-2 border-t border-border/70" /><p className="mb-1 font-semibold text-primary">{lang === 'ar' ? 'النص المترجم' : 'Translated text'}</p><p dir="auto" className="whitespace-pre-wrap break-words">{voiceData.translatedText}</p></>}
            {voiceData.translatedAudioUrl && <><div className="my-2 border-t border-border/70" /><p className="mb-1 font-semibold text-primary">{lang === 'ar' ? 'اسمع الترجمة بالصوت' : 'Listen to translated audio'}</p><audio ref={translatedAudioRef} src={voiceData.translatedAudioUrl} controls preload="none" className="h-10 w-56 max-w-full" /><button type="button" onClick={() => void shareTranslatedVoice()} className="mt-1 inline-flex items-center rounded-lg border border-primary px-3 py-1.5 text-xs font-semibold text-primary">{lang === 'ar' ? 'مشاركة صوت الترجمة' : 'Share translated voice'}</button>{voiceShareNote && <p role="status" className="mt-1 text-[11px] text-muted-foreground">{voiceShareNote}</p>}<label className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">{lang === 'ar' ? 'سرعة الصوت' : 'Playback speed'}<select value={voiceSpeed} onChange={event => setVoiceSpeed(Number(event.target.value))} className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"><option value={0.75}>0.75×</option><option value={1}>1×</option><option value={1.25}>1.25×</option><option value={1.5}>1.5×</option><option value={2}>2×</option></select></label></>}
          </div>
        )}
        <button type="button" disabled={voiceBusy} onClick={async () => {
          setVoiceBusy(true); setVoiceError(null)
          try { const result = await translateVoice({ messageId }); if (!result?.ok) throw new Error(result?.reason || 'VOICE_TRANSLATION_FAILED') }
          catch (error) { setVoiceError(error instanceof Error ? error.message : (lang === 'ar' ? 'تعذرت ترجمة الرسالة الصوتية' : 'Voice translation failed')) }
          finally { setVoiceBusy(false) }
        }} className="self-start rounded-full border border-primary/40 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50">
          {voiceBusy ? (lang === 'ar' ? 'جارٍ التفريغ والترجمة…' : 'Transcribing and translating…') : voiceData?.translatedText && !voiceData?.translatedAudioUrl ? (lang === 'ar' ? 'إنشاء الصوت المترجم' : 'Generate translated audio') : voiceData?.translatedAudioUrl ? (lang === 'ar' ? 'إعادة إنشاء الصوت المترجم' : 'Regenerate translated audio') : (lang === 'ar' ? 'ترجمة الرسالة الصوتية صوتاً وكتابةً' : 'Translate voice to text and speech')}
        </button>
        {voiceError && <p role="alert" className="max-w-72 text-xs text-destructive">{voiceError}</p>}
      </div>
    )
  }

  if (kind === 'file' && fileType.startsWith('video/')) {
    if (failed) return <p ref={attachmentRef as React.RefObject<HTMLParagraphElement>} className="text-sm">{t('attachmentFailed')}</p>
    if (!url) return <div ref={attachmentRef as React.RefObject<HTMLDivElement>} className="mb-1 h-40 w-56 max-w-full animate-pulse rounded-xl bg-muted" />
    return (
      <video
        ref={attachmentRef as React.RefObject<HTMLVideoElement>}
        src={url}
        controls
        playsInline
        preload="metadata"
        onPlay={(event) => {
          const activeVideo = event.currentTarget
          document.querySelectorAll('video').forEach((video) => {
            if (video !== activeVideo && !video.paused) video.pause()
          })
        }}
        className="mb-1 max-h-72 w-full rounded-xl bg-black"
      />
    )
  }

  if (kind === 'image') {
    if (failed) return <p ref={attachmentRef as React.RefObject<HTMLParagraphElement>} className="text-sm">{t('attachmentFailed')}</p>
    if (!url) {
      return <div ref={attachmentRef as React.RefObject<HTMLDivElement>} className="mb-1 h-40 w-56 max-w-full animate-pulse rounded-xl bg-muted" />
    }
    return (
      <div className="relative mb-1">
        <button type="button" className="block w-full" onClick={() => setMediaMenuOpen((open) => !open)} aria-label={lang === 'ar' ? 'خيارات الصورة' : 'Photo options'}>
          <img ref={attachmentRef as React.RefObject<HTMLImageElement>} src={url} alt={fileName} loading="lazy" className="max-h-72 w-full rounded-xl object-cover" />
        </button>
        <button type="button" aria-label={lang === 'ar' ? 'مشاركة' : 'Share'} onClick={() => void shareAttachment()} className="absolute end-2 top-2 rounded-full bg-black/65 p-2 text-white shadow"><Share2 className="size-4" /></button>
        {mediaMenuOpen && <div role="menu" className="absolute bottom-3 start-2 z-20 min-w-48 rounded-xl border border-border bg-card p-1 text-foreground shadow-xl"><button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent" onClick={() => void saveAttachment()}><Download className="size-4" />{t('download')}</button>{!deleteChoicesOpen ? <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-destructive hover:bg-accent" onClick={() => setDeleteChoicesOpen(true)}><Trash2 className="size-4" />{lang === 'ar' ? 'حذف الصورة' : 'Delete photo'}</button> : <div className="border-t border-border px-2 py-2"><p className="mb-2 text-xs font-medium">{lang === 'ar' ? 'حذف الصورة من أين؟' : 'Where should this photo be deleted?'}</p>{mine && <button type="button" role="menuitem" className="mb-2 block w-full text-start text-xs font-semibold text-destructive" onClick={() => { setMediaMenuOpen(false); onDeleteForEveryone() }}>{t('deleteForEveryone')}</button>}<button type="button" role="menuitem" className="mb-2 block w-full text-start text-xs font-semibold" onClick={() => { setMediaMenuOpen(false); onDeleteForMe() }}>{t('deleteForMe')}</button><button type="button" role="menuitem" className="block w-full text-start text-xs opacity-70" onClick={() => setDeleteChoicesOpen(false)}>{t('cancel')}</button></div>}<button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-accent" onClick={() => { setMediaMenuOpen(false); setDeleteChoicesOpen(false) }}>{lang === 'ar' ? 'إغلاق' : 'Close'}</button></div>}
      </div>
    )
  }

  return (
    <a
      ref={attachmentRef as React.RefObject<HTMLAnchorElement>}
      href={url ?? undefined}
      target="_blank"
      rel="noreferrer"
      download={fileName}
      aria-disabled={!url}
      className={`mb-1 flex items-center gap-3 rounded-xl px-2.5 py-2 ${
        mine ? 'bg-bubble-out-foreground/15' : 'bg-muted'
      }`}
    >
      <FileIcon className="size-6 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" dir="auto">
          {fileName}
        </p>
        <p className="text-xs opacity-75">
          {failed ? t('attachmentFailed') : url ? formatBytes(fileSize) : t('attachmentLoading')}
        </p>
      </div>
      {url && <Download className="size-4 shrink-0" aria-label={t('download')} />}
    </a>
  )
}
