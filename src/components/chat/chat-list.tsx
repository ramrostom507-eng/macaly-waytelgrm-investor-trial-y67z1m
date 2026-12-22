import { useAuthActions } from '@convex-dev/auth/react'
import { Link } from '@tanstack/react-router'
import { useAction, useMutation, useQuery } from 'convex/react'
import {
  Contact,
  PhoneCall,
  LogOut,
  MessageSquarePlus,
  Search,
  Settings as SettingsIcon,
  Users,
  Plus,
  X,
  Eye,
  Trash2,
  Pause,
  Play,
  Volume2,
  VolumeX,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { formatListTime } from '@/lib/format'
import { clearAttachmentCache } from '@/lib/attachment-cache'
import { useI18n } from '@/lib/i18n'
import { ContactsDialog } from './contacts-dialog'
import { VerifyPhoneBanner } from './verify-phone'
import { useMessageNotifications } from '@/lib/notifications'
import { currentEndpoint, usePushRegistration } from '@/lib/push'
import { NewChatDialog, NewGroupDialog } from './dialogs'
import { ProfileDialog } from './profile-dialog'
import { SettingsDialog } from './settings-dialog'
import { CallHistoryDialog } from './call-history-dialog'
import { ConferenceDialog } from './conference-dialog'
import { Avatar, LangButton, inputClass } from './ui-bits'

const STORY_REACTIONS = ["❤️","😍","😂","😮","👍","👏","🔥","🥰","😘","😊","😁","🤣","😭","😢","😡","🙏","💯","🎉","✨","💔","🤔","🙄","😴","🤗","😎","🥳","🤩","😇","😅","😋","😜","🤝","👀","💪","👌","✌️","🫶","❤️‍🔥","💖","🌹","☀️","🌙","⭐","☕","🍕","⚽","🏆","🎂","🚀","❤️‍🩹"] as const

export function ChatList({ activeId }: { activeId?: string }) {
  const { t, lang } = useI18n()
  const { signOut } = useAuthActions()
  const me = useQuery(api.users.me)
  const adminStatus = useQuery(api.adminAuth.status)
  const chats = useQuery(api.conversations.list)
  useMessageNotifications(chats ?? undefined, 'WAYTELGRM', { activeId })
  usePushRegistration()
  const unregisterPush = useMutation(api.push.unregister)
  const deleteChat = useMutation(api.conversations.deleteChat)
  const [chatOptionsId, setChatOptionsId] = useState<string | null>(null)
  const [chatDeleteConfirmId, setChatDeleteConfirmId] = useState<string | null>(null)
  const [chatDeleteErrorId, setChatDeleteErrorId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [chatFilter, setChatFilter] = useState<'all' | 'unread' | 'groups'>('all')
  const [dialog, setDialog] = useState<'chat' | 'group' | 'contacts' | 'calls' | 'conference' | 'settings' | 'profile' | null>(null)
  const stories = useQuery(api.stories.list)
  const createStory = useMutation(api.stories.create)
  const markStoryViewed = useMutation(api.stories.markViewed)
  const reactToStory = useMutation(api.stories.react)
  const removeStory = useAction(api.stories.removeWithCleanup)
  const createStoryUpload = useAction(api.appFiles.createUpload)
  const publishMediaStory = useAction(api.stories.publishMedia)
  const getStoryMediaUrl = useAction(api.stories.getMediaUrl)
  const [storyOpenId, setStoryOpenId] = useState<string | null>(null)
  const [storyMediaUrl, setStoryMediaUrl] = useState<string | null>(null)
  const storyMediaUrlCache = useRef(new Map<string, { url: string; expiresAt: number }>())
  const storyMediaPrefetchInFlight = useRef(new Set<string>())
  const [storyMediaError, setStoryMediaError] = useState(false)
  const [storyMediaReady, setStoryMediaReady] = useState(false)
  const [storyComposerOpen, setStoryComposerOpen] = useState(false)
  const [storyAddMenuOpen, setStoryAddMenuOpen] = useState(false)
  const [storyText, setStoryText] = useState('')
  const [storyEmojiOpen, setStoryEmojiOpen] = useState(false)
  const storyTextRef = useRef<HTMLTextAreaElement>(null)
  const [storyFile, setStoryFile] = useState<File | null>(null)
  const storyPickerRef = useRef<HTMLInputElement>(null)
  const [storyPickerMode, setStoryPickerMode] = useState<'image' | 'video' | 'camera'>('image')
  const [storyPreviewUrl, setStoryPreviewUrl] = useState<string | null>(null)
  const [storyBusy, setStoryBusy] = useState(false)
  const [storyProgress, setStoryProgress] = useState(0)
  const [storyPaused, setStoryPaused] = useState(false)
  const [storyMuted, setStoryMuted] = useState(true)
  const [storyControlsVisible, setStoryControlsVisible] = useState(true)
  const storyTouchStart = useRef<{ x: number; y: number } | null>(null)
  const [storyVisibility, setStoryVisibility] = useState<'all' | 'contacts'>('contacts')

  useEffect(() => {
    if (!storyPreviewUrl) return
    return () => URL.revokeObjectURL(storyPreviewUrl)
  }, [storyPreviewUrl])

  // Keep each author's stories together; within a person, play oldest to newest.
  const safeStories = Array.isArray(stories) ? stories : []
  const storySequence = useMemo(() => {
    const groups = new Map<string, typeof safeStories>()
    for (const story of safeStories) {
      const group = groups.get(story.userId) ?? []
      group.push(story)
      groups.set(story.userId, group)
    }
    return [...groups.values()]
      .map(group => [...group].sort((a, b) => a.createdAt - b.createdAt))
      .sort((a, b) => (b[b.length - 1]?.createdAt ?? 0) - (a[a.length - 1]?.createdAt ?? 0))
      .flat()
  }, [safeStories])

  const activeStoryIndex = storySequence.findIndex(story => story._id === storyOpenId)
  const activeStory = activeStoryIndex >= 0 ? storySequence[activeStoryIndex] : null
  const storyAuthors = useMemo(() => {
    const groups = new Map<string, typeof safeStories>()
    for (const story of safeStories) {
      const group = groups.get(story.userId) ?? []
      group.push(story)
      groups.set(story.userId, group)
    }
    return [...groups.entries()].map(([userId, items]) => {
      const ordered = [...items].sort((a, b) => a.createdAt - b.createdAt)
      return {
        userId,
        latest: ordered[ordered.length - 1],
        firstUnviewed: ordered.find(item => !item.viewed) ?? ordered[0],
        hasUnviewed: ordered.some(item => !item.viewed),
      }
    }).sort((a, b) => (b.latest?.createdAt ?? 0) - (a.latest?.createdAt ?? 0))
  }, [safeStories])

  // Prefetch a few likely-to-be-opened media stories before the user taps.
  useEffect(() => {
    if (!stories) return
    const likelyStories = storyAuthors
      .map(author => author.hasUnviewed ? author.firstUnviewed : author.latest)
      .filter(story => story?.hasMedia)
      .slice(0, 8)
    for (const story of likelyStories) {
      if (storyMediaUrlCache.current.has(story._id) || storyMediaPrefetchInFlight.current.has(story._id)) continue
      storyMediaPrefetchInFlight.current.add(story._id)
      void getStoryMediaUrl({ storyId: story._id as never })
        .then(result => { if (result?.url) storyMediaUrlCache.current.set(story._id, { url: result.url, expiresAt: result.expiresAt ?? Date.now() + 5 * 60_000 }) })
        .catch(() => undefined)
        .finally(() => storyMediaPrefetchInFlight.current.delete(story._id))
    }
  }, [stories, storyAuthors, getStoryMediaUrl])

  async function optimizeStoryImage(file: File): Promise<File> {
    if (!file.type.startsWith('image/') || /image\/(gif|svg\+xml)/i.test(file.type) || typeof createImageBitmap !== 'function') return file
    try {
      const bitmap = await createImageBitmap(file)
      try {
        const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height))
        if (scale === 1 && file.size <= 1_500_000) return file
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) return file
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82))
        if (!blob || blob.size >= file.size) return file
        return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg', lastModified: Date.now() })
      } finally { bitmap.close() }
    } catch { return file }
  }

  function openStory(story: (typeof safeStories)[number]) {
    const cached = storyMediaUrlCache.current.get(story._id)
    const cachedUrl = cached && cached.expiresAt > Date.now() + 10_000 ? cached.url : null
    setStoryMediaError(false)
    setStoryMediaReady(false)
    setStoryMediaUrl(cachedUrl)
    setStoryPaused(false)
    setStoryControlsVisible(true)
    setStoryOpenId(story._id)
  }

  function moveStory(direction: 1 | -1) {
    if (activeStoryIndex < 0) return
    const next = storySequence[activeStoryIndex + direction]
    if (!next) {
      setStoryOpenId(null)
      setStoryMediaUrl(null)
      return
    }
    setStoryMediaUrl(null)
    setStoryMediaReady(false)
    setStoryPaused(false)
    setStoryControlsVisible(true)
    setStoryOpenId(next._id)
  }

  useEffect(() => {
    if (!activeStory) return
    let cancelled = false
    setStoryMuted(true)
    if (!activeStory.mine) {
      void markStoryViewed({ storyId: activeStory._id as never }).catch(() => undefined)
    }
    if (activeStory.hasMedia) {
      setStoryMediaError(false)
      const cached = storyMediaUrlCache.current.get(activeStory._id)
      if (cached && cached.expiresAt > Date.now() + 10_000) {
        setStoryMediaUrl(cached.url)
      } else {
        setStoryMediaUrl(null)
        void getStoryMediaUrl({ storyId: activeStory._id as never })
          .then(result => {
            if (result?.url) storyMediaUrlCache.current.set(activeStory._id, { url: result.url, expiresAt: result.expiresAt ?? Date.now() + 5 * 60_000 })
            if (!cancelled) { setStoryMediaUrl(result?.url ?? null); setStoryMediaError(!result?.url) }
          })
          .catch(() => { if (!cancelled) { setStoryMediaUrl(null); setStoryMediaError(true) } })
      }
    } else {
      setStoryMediaUrl(null)
    }

    // Fetch the next story URL and warm the browser media cache while this
    // story is being viewed, so navigation does not wait for a cold request.
    const nextStory = storySequence[activeStoryIndex + 1]
    if (nextStory?.hasMedia) {
      const nextCached = storyMediaUrlCache.current.get(nextStory._id)
      if (!nextCached || nextCached.expiresAt <= Date.now() + 10_000) {
        void getStoryMediaUrl({ storyId: nextStory._id as never }).then(result => {
          if (!result?.url) return
          storyMediaUrlCache.current.set(nextStory._id, {
            url: result.url,
            expiresAt: result.expiresAt ?? Date.now() + 5 * 60_000,
          })
          if (nextStory.mediaType === 'video') {
            const video = document.createElement('video')
            video.preload = 'metadata'
            video.src = result.url
          } else {
            const image = new Image()
            image.src = result.url
          }
        }).catch(() => undefined)
      }
    }

    return () => {
      cancelled = true
    }
  }, [storyOpenId, storySequence, getStoryMediaUrl, markStoryViewed])

  // Start the image duration only after it is decoded and visible.
  // Videos advance from onEnded and are never cut off early.
  useEffect(() => {
    if (!activeStory || storyPaused || activeStory.mediaType === 'video') return
    if (activeStory.hasMedia && !storyMediaReady) return
    const timer = window.setTimeout(() => moveStory(1), 6500)
    return () => window.clearTimeout(timer)
  }, [storyOpenId, storySequence, storyPaused, storyMediaReady, activeStory?.hasMedia, activeStory?.mediaType])

  const filtered = useMemo(() => {
    if (!chats) return undefined
    const q = query.trim().toLowerCase()
    return chats.filter((c) => {
      const matchesQuery = !q || c.title.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)
      const matchesFilter = chatFilter === 'all' || (chatFilter === 'unread' ? c.unreadCount > 0 : c.type === 'group')
      return matchesQuery && matchesFilter
    })
  }, [chats, query, chatFilter])

  function previewOf(c: NonNullable<typeof chats>[number]): string {
    const prefix = c.lastFromMe ? `${t('you')}: ` : ''
    if (c.lastMessageKind === 'image') return `${prefix}📷 ${t('photo')}`
    if (c.lastMessageKind === 'file') {
      return `${prefix}📎 ${c.lastMessagePreview || t('file')}`
    }
    return c.lastMessagePreview ? `${prefix}${c.lastMessagePreview}` : ''
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <header className="safe-top border-b border-border bg-card text-foreground shadow-sm">
        <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-3">
          <button
            type="button"
            onClick={() => setDialog('profile')}
            aria-label={t('profile')}
            className="flex min-w-0 items-center gap-3 text-start"
          >
            <Avatar name={me?.name || '?'} src={me?.avatarUrl} size={42} />
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-black tracking-tight text-emerald-950" dir="ltr">
                WAYTELGRM
              </h1>
              <p className="truncate text-[11px] font-medium text-muted-foreground">
                {lang === 'ar' ? 'تكلم بلغتك حول العالم' : 'Speak your language worldwide'}
              </p>
            </div>
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setDialog('contacts')}
              aria-label={t('contacts')}
              title={t('contacts')}
              className="rounded-full p-2.5 text-foreground hover:bg-accent"
            >
              <Contact className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => setDialog('calls')}
              aria-label={lang === 'ar' ? 'سجل المكالمات والمكالمات الفائتة' : 'Call history and missed calls'}
              title={lang === 'ar' ? 'سجل المكالمات والمكالمات الفائتة' : 'Call history and missed calls'}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-2 text-sm font-semibold text-foreground hover:bg-accent"
            >
              <PhoneCall className="size-5" />
              <span>{lang === 'ar' ? 'المكالمات' : 'Calls'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDialog('group')}
              aria-label={t('newGroup')}
              title={t('newGroup')}
              className="rounded-full p-2.5 text-foreground hover:bg-accent"
            >
              <Users className="size-5" />
            </button>
            <button
              type="button"
              onClick={() => setDialog('chat')}
              aria-label={t('newChat')}
              title={t('newChat')}
              className="rounded-full bg-primary p-2.5 text-primary-foreground shadow-sm hover:opacity-90"
            >
              <MessageSquarePlus className="size-5" />
            </button>
          </div>
        </div>
        <div className="relative bg-card px-4 pb-3">
          <Search
            className="pointer-events-none absolute start-7 top-1/2 size-4 -translate-y-[60%] text-primary/65"
            aria-hidden
          />
          <input
            className={`${inputClass} ps-9 py-3 text-sm border border-border bg-emerald-50/70 text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary/30`} 
            placeholder={t('searchChats')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2 bg-card px-3 pb-3 text-foreground">
          {([
            ['all', lang === 'ar' ? 'الكل' : 'All'],
            ['unread', lang === 'ar' ? 'غير المقروءة' : 'Unread'],
            ['groups', lang === 'ar' ? 'المجموعات' : 'Groups'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" onClick={() => setChatFilter(value)} aria-pressed={chatFilter === value} className={`min-h-9 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${chatFilter === value ? 'bg-emerald-100 text-emerald-900 shadow-sm' : 'bg-secondary/70 text-muted-foreground hover:bg-accent'}`}>
              {label}
            </button>
          ))}
          <button type="button" onClick={() => setDialog('settings')} aria-label={lang === 'ar' ? 'إعدادات الترجمة الفورية' : 'Instant translation settings'} title={lang === 'ar' ? 'إعدادات الترجمة الفورية' : 'Instant translation settings'} className="ms-auto min-h-9 rounded-full px-2 text-[10px] font-semibold text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">✦ {lang === 'ar' ? 'ترجمة فورية' : 'Instant translate'}</button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-background">
        <section id="waytelgrm-status" className="border-b border-border bg-card px-4 py-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-base font-bold">{lang === 'ar' ? 'الحالة' : 'Status'}</h2>
            <span className="text-[11px] text-muted-foreground">{lang === 'ar' ? 'تختفي بعد 24 ساعة' : 'Disappears after 24 hours'}</span>
          </div>
          <div className="flex gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="flex w-[76px] shrink-0 flex-col items-center gap-1.5 rounded-xl p-1 text-center">
              <div className={`relative rounded-full p-0.5 ${storyAuthors.some(item => item.userId === me?._id) ? 'border-[3px] border-primary' : 'border-2 border-dashed border-primary'}`}>
                <button type="button" onClick={() => { const ownStory = storySequence.find(item => item.userId === me?._id); if (ownStory) openStory(ownStory); else setStoryAddMenuOpen(true) }} aria-label={lang === 'ar' ? 'عرض حالتي' : 'View my status'}>
                  <Avatar name={me?.name || (lang === 'ar' ? 'أنا' : 'You')} src={me?.avatarUrl} size={54} />
                </button>
                <button type="button" onClick={() => setStoryAddMenuOpen(true)} aria-label={lang === 'ar' ? 'إضافة حالة جديدة' : 'Add a new status'} className="absolute -bottom-0.5 -end-0.5 flex size-5 items-center justify-center rounded-full border-2 border-card bg-primary text-white"><Plus className="size-3" /></button>
              </div>
              <span className="w-full truncate text-xs font-medium">{lang === 'ar' ? 'حالتي' : 'My status'}</span>
            </div>
            {storyAuthors.filter(item => item.userId !== me?._id).map(item => {
              const story = item.hasUnviewed ? item.firstUnviewed : item.latest
              return <button key={item.userId} type="button" onClick={() => openStory(story)} className="flex w-[76px] shrink-0 flex-col items-center gap-1.5 rounded-xl p-1 text-center hover:bg-accent/60">
                <span className={`rounded-full border-[3px] p-0.5 ${item.hasUnviewed ? 'border-primary' : 'border-muted-foreground/35'}`}>
                  <Avatar name={story.authorName} src={story.authorAvatar} size={52} />
                </span>
                <span className="w-full truncate text-xs font-medium">{story.authorName}</span>
              </button>
            })}
          </div>
          {storyAuthors.length === 0 && <p className="px-1 pt-1 text-xs text-muted-foreground">{lang === 'ar' ? 'لا توجد تحديثات بعد. أضف أول حالة وشاركها مع جهات اتصالك.' : 'No updates yet. Add your first status and share it with your contacts.'}</p>}
        </section>
        <VerifyPhoneBanner />
        {filtered === undefined ? (
          <div className="space-y-3 p-4" aria-busy>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <div className="size-11 animate-pulse rounded-full bg-muted" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center px-8 py-16 text-center">
            <p className="font-semibold">{t('noChats')}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {t('noChatsHint')}
            </p>
          </div>
        ) : (
          <ul>
            {filtered.map((c) => {
              const active = c.conversationId === activeId
              return (
                <li key={c.conversationId} className="mx-3 my-2 overflow-hidden rounded-2xl border border-emerald-100/80 bg-emerald-50/55 shadow-[0_1px_2px_rgba(16,80,48,0.04)] dark:border-border dark:bg-card">
                  <div className="flex items-center gap-1">
                  <Link
                    to="/c/$conversationId"
                    params={{ conversationId: c.conversationId }}
                    className={`flex min-w-0 flex-1 select-none items-center gap-3 px-3.5 py-3.5 transition-colors hover:bg-accent/60 ${
                      active ? 'bg-accent' : ''
                    }`}
                    onContextMenu={(event) => event.preventDefault()}
                    draggable={false}
                  >
                    <Avatar
                      name={c.title}
                      group={c.type === 'group'}
                      src={c.avatarUrl}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-semibold" dir="auto">
                          {c.title}
                        </span>
                        <span
                          className={`shrink-0 text-xs ${
                            c.unreadCount > 0
                              ? 'font-semibold text-primary'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {formatListTime(c.lastMessageAt, lang)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <span
                          className="truncate text-sm text-muted-foreground"
                          dir="auto"
                        >
                          {previewOf(c)}
                        </span>
                        {c.unreadCount > 0 && (
                          <span className="flex min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold leading-5 text-primary-foreground">
                            {c.unreadCount > 99 ? '99+' : c.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                  <button type="button" aria-label={lang === 'ar' ? `خيارات محادثة ${c.title}` : `Options for ${c.title}`} title={lang === 'ar' ? 'خيارات المحادثة' : 'Chat options'} onClick={() => setChatOptionsId(chatOptionsId === c.conversationId ? null : c.conversationId)} className="me-2 shrink-0 rounded-full p-2 text-muted-foreground hover:bg-accent hover:text-foreground"><MoreVertical className="size-5" /></button>
                  </div>
                  {chatOptionsId === c.conversationId && (
                    <div role="group" aria-label={lang === 'ar' ? `خيارات محادثة ${c.title}` : `Options for ${c.title}`} className="mx-3 mb-3 overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-sm">
                      <div className="px-3 py-2 text-xs font-semibold text-muted-foreground">{lang === 'ar' ? `خيارات محادثة ${c.title}` : `Options for ${c.title}`}</div>
                      {chatDeleteConfirmId !== c.conversationId ? (
                        <button type="button" onClick={() => { setChatDeleteErrorId(null); setChatDeleteConfirmId(c.conversationId) }} className="flex w-full items-center gap-3 px-4 py-3 text-start text-sm font-medium text-destructive hover:bg-accent">
                          <Trash2 className="size-4" />{lang === 'ar' ? 'حذف المحادثة من عندي' : 'Delete chat for me'}
                        </button>
                      ) : (
                        <div className="border-t border-border px-3 py-3">
                          <p className="mb-3 text-sm">{lang === 'ar' ? 'هل تريد حذف المحادثة من قائمتك فقط؟ ستبقى نسخة الطرف الآخر محفوظة.' : 'Delete this chat from your list only? The other person keeps their copy.'}</p>
                          <div className="flex gap-2">
                            <button type="button" onClick={async () => {
                              try {
                                const result = await deleteChat({ conversationId: c.conversationId as never })
                                if (result.status === 'ok') {
                                  setChatOptionsId(null)
                                  setChatDeleteConfirmId(null)
                                  setChatDeleteErrorId(null)
                                } else {
                                  setChatDeleteErrorId(c.conversationId)
                                }
                              } catch {
                                setChatDeleteErrorId(c.conversationId)
                              }
                            }} className="flex-1 rounded-lg bg-destructive px-3 py-2 text-xs font-semibold text-destructive-foreground">
                              {lang === 'ar' ? 'نعم، احذف' : 'Yes, delete'}
                            </button>
                            <button type="button" onClick={() => setChatDeleteConfirmId(null)} className="flex-1 rounded-lg border border-border px-3 py-2 text-xs">
                              {t('cancel')}
                            </button>
                          </div>
                          {chatDeleteErrorId === c.conversationId && <p role="alert" className="mt-2 text-xs text-destructive">{lang === 'ar' ? 'تعذر حذف المحادثة. حاول مرة أخرى.' : 'Could not delete chat. Please try again.'}</p>}
                        </div>
                      )}
                      <button type="button" onClick={() => { setChatOptionsId(null); setChatDeleteConfirmId(null); setChatDeleteErrorId(null) }} className="w-full border-t border-border px-4 py-2 text-start text-xs text-muted-foreground hover:bg-accent">{t('cancel')}</button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <footer className="flex items-center justify-between border-t border-border bg-card px-3 py-1">
        <div className="flex items-center gap-1">
          {adminStatus?.available && (
            <Link
              to="/admin"
              aria-label={lang === 'ar' ? 'لوحة الإدارة' : 'Admin dashboard'}
              title={lang === 'ar' ? 'لوحة الإدارة' : 'Admin dashboard'}
              className="rounded-full px-3 py-2 text-xs font-semibold text-primary hover:bg-accent"
            >
              {lang === 'ar' ? 'الإدارة' : 'Admin'}
            </Link>
          )}
          <LangButton />
          <button
            type="button"
            onClick={() => setDialog('settings')}
            aria-label={t('settings')}
            title={t('settings')}
            className="rounded-full p-2 text-muted-foreground hover:bg-accent"
          >
            <SettingsIcon className="size-5" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            void clearAttachmentCache()
            void (async () => {
              // This browser must stop receiving this person's notifications.
              const endpoint = await currentEndpoint()
              if (endpoint) await unregisterPush({ endpointOrToken: endpoint }).catch(() => undefined)
              await signOut()
            })()
          }}
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent"
        >
          <LogOut className="size-4 rtl:rotate-180" aria-hidden />
          {t('logout')}
        </button>
      </footer>
      <nav aria-label={lang === 'ar' ? 'التنقل الرئيسي' : 'Main navigation'} className="safe-bottom grid grid-cols-4 border-t border-border bg-card px-2 pt-2 pb-1">
        <button type="button" onClick={() => { setChatFilter('all'); setDialog(null) }} className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs font-semibold text-primary"><MessageSquarePlus className="size-5" />{lang === 'ar' ? 'الدردشات' : 'Chats'}</button>
        <button type="button" onClick={() => setDialog('calls')} className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs text-muted-foreground"><PhoneCall className="size-5" />{lang === 'ar' ? 'المكالمات' : 'Calls'}</button>
        <button type="button" onClick={() => { setChatFilter('groups'); setDialog(null) }} className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs text-muted-foreground"><Users className="size-5" />{lang === 'ar' ? 'المجموعات' : 'Groups'}</button>
        <button type="button" onClick={() => setDialog('settings')} className="flex flex-col items-center gap-1 rounded-xl py-1.5 text-xs text-muted-foreground"><SettingsIcon className="size-5" />{lang === 'ar' ? 'الإعدادات' : 'Settings'}</button>
      </nav>

      <input ref={storyPickerRef} type="file" accept={storyPickerMode === 'video' ? 'video/*' : 'image/*'} capture={storyPickerMode === 'camera' ? 'environment' : undefined} className="hidden" onChange={event => { const file = event.target.files?.[0] ?? null; event.target.value = ''; if (!file) return; if (!(file.type.startsWith('image/') || file.type.startsWith('video/'))) { alert(lang === 'ar' ? 'نوع الملف غير مدعوم' : 'Unsupported file type'); return } if (storyPickerMode === 'image' && !file.type.startsWith('image/')) { alert(lang === 'ar' ? 'اختر صورة من فضلك' : 'Please choose an image'); return } if (storyPickerMode === 'video' && !file.type.startsWith('video/')) { alert(lang === 'ar' ? 'اختر فيديو من فضلك' : 'Please choose a video'); return } const limit = file.type.startsWith('image/') ? 12 * 1024 * 1024 : 40 * 1024 * 1024; if (file.size > limit) { alert(lang === 'ar' ? 'حجم الملف كبير جداً' : 'File is too large'); return } setStoryFile(file); setStoryPreviewUrl(URL.createObjectURL(file)); setStoryText(''); setStoryComposerOpen(true) }} />
      {storyAddMenuOpen && <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={() => setStoryAddMenuOpen(false)}><div role="dialog" aria-modal="true" aria-label={lang === 'ar' ? 'إضافة حالة جديدة' : 'Add a status'} className="w-full max-w-sm rounded-2xl bg-card p-4 shadow-2xl" onClick={event => event.stopPropagation()}><div className="mb-3 flex items-center justify-between"><h3 className="font-bold">{lang === 'ar' ? 'إضافة إلى حالتي' : 'Add to my status'}</h3><button type="button" onClick={() => setStoryAddMenuOpen(false)} aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}><X className="size-5" /></button></div><div className="grid grid-cols-2 gap-3"><button type="button" onClick={() => { setStoryPickerMode('image'); setStoryAddMenuOpen(false); requestAnimationFrame(() => storyPickerRef.current?.click()) }} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-background p-3 hover:bg-accent"><Contact className="size-7 text-primary" /><span className="text-sm font-semibold">{lang === 'ar' ? 'صورة من المعرض' : 'Photo from gallery'}</span></button><button type="button" onClick={() => { setStoryPickerMode('video'); setStoryAddMenuOpen(false); requestAnimationFrame(() => storyPickerRef.current?.click()) }} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-background p-3 hover:bg-accent"><Play className="size-7 text-primary" /><span className="text-sm font-semibold">{lang === 'ar' ? 'فيديو من المعرض' : 'Video from gallery'}</span></button><button type="button" onClick={() => { setStoryFile(null); setStoryPreviewUrl(null); setStoryAddMenuOpen(false); setStoryComposerOpen(true); requestAnimationFrame(() => storyTextRef.current?.focus()) }} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-background p-3 hover:bg-accent"><MessageSquarePlus className="size-7 text-primary" /><span className="text-sm font-semibold">{lang === 'ar' ? 'حالة نصية' : 'Text status'}</span></button><button type="button" onClick={() => { setStoryPickerMode('camera'); setStoryAddMenuOpen(false); requestAnimationFrame(() => storyPickerRef.current?.click()) }} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-background p-3 hover:bg-accent"><Contact className="size-7 text-primary" /><span className="text-sm font-semibold">{lang === 'ar' ? 'التقاط صورة أو فيديو' : 'Take photo or video'}</span></button></div></div></div>}
      {storyComposerOpen && <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-card p-4 shadow-xl"><div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{lang === 'ar' ? 'نشر حالة جديدة' : 'Post a new status'}</h3><button type="button" onClick={() => { setStoryComposerOpen(false); setStoryEmojiOpen(false); setStoryFile(null); setStoryPreviewUrl(null) }} aria-label="Close"><X className="size-5" /></button></div><textarea ref={storyTextRef} value={storyText} onChange={e => setStoryText(e.target.value)} maxLength={700} rows={3} placeholder={lang === 'ar' ? 'أضف نصاً للحالة (اختياري مع صورة أو فيديو)' : 'Add text (optional with a photo or video)'} className="mb-2 w-full resize-none rounded-lg border border-input bg-background p-3 text-sm" /><div className="mb-3"><button type="button" aria-expanded={storyEmojiOpen} onClick={() => setStoryEmojiOpen(value => !value)} className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm hover:bg-accent"><span className="text-lg">😀</span>{lang === 'ar' ? 'إضافة إيموجي' : 'Add emoji'}</button>{storyEmojiOpen && <div className="mt-2 grid max-h-36 grid-cols-8 gap-1 overflow-y-auto rounded-xl border border-border bg-background p-2" aria-label={lang === 'ar' ? 'لوحة الرموز التعبيرية' : 'Emoji picker'}>{STORY_REACTIONS.map(emoji => <button key={emoji} type="button" aria-label={`${lang === 'ar' ? 'إضافة' : 'Insert'} ${emoji}`} onClick={() => { const field = storyTextRef.current; const start = field?.selectionStart ?? storyText.length; const end = field?.selectionEnd ?? start; const next = storyText.slice(0, start) + emoji + storyText.slice(end); setStoryText(next.slice(0, 700)); requestAnimationFrame(() => { field?.focus(); const cursor = Math.min(start + emoji.length, 700); field?.setSelectionRange(cursor, cursor) }) }} className="flex size-9 items-center justify-center rounded-lg text-xl hover:bg-accent">{emoji}</button>)}</div>}</div><label className="mb-3 block cursor-pointer rounded-lg border border-dashed border-input p-3 text-center text-sm hover:bg-accent">{lang === 'ar' ? 'اختيار صورة أو فيديو من الهاتف' : 'Choose a photo or video'}<input type="file" accept="image/*,video/*" className="sr-only" onChange={e => { const file = e.target.files?.[0] ?? null; if (!file) return; if (!(file.type.startsWith('image/') || file.type.startsWith('video/'))) { alert(lang === 'ar' ? 'نوع الملف غير مدعوم' : 'Unsupported file type'); return } const limit = file.type.startsWith('image/') ? 12 * 1024 * 1024 : 40 * 1024 * 1024; if (file.size > limit) { alert(lang === 'ar' ? 'حجم الملف كبير جداً' : 'File is too large'); return } setStoryFile(file); setStoryPreviewUrl(URL.createObjectURL(file)) }} /></label>{storyPreviewUrl && storyFile && <div className="mb-3 overflow-hidden rounded-lg bg-black">{storyFile.type.startsWith('video/') ? <video src={storyPreviewUrl} controls playsInline className="max-h-64 w-full" /> : <img src={storyPreviewUrl} alt="Story preview" className="max-h-64 w-full object-contain" />}<button type="button" onClick={() => { setStoryFile(null); setStoryPreviewUrl(null) }} className="w-full bg-card p-2 text-xs text-destructive">{lang === 'ar' ? 'إزالة الوسائط' : 'Remove media'}</button></div>}<label className="mb-2 block text-xs text-muted-foreground">{lang === 'ar' ? 'من يمكنه المشاهدة؟' : 'Who can view?'}</label><select value={storyVisibility} onChange={e => setStoryVisibility(e.target.value as 'all' | 'contacts')} className="mb-4 w-full rounded-lg border border-input bg-background p-2 text-sm"><option value="contacts">{lang === 'ar' ? 'جهات اتصالي (الأشخاص الذين لدي معهم محادثة)' : 'My contacts (people I share a chat with)'}</option><option value="all">{lang === 'ar' ? 'الجميع' : 'Everyone'}</option></select>{storyBusy && <div className="mb-3 rounded-lg bg-muted p-3" role="status" aria-live="polite"><div className="mb-1 flex justify-between text-xs text-muted-foreground"><span>{lang === 'ar' ? 'جارٍ رفع الحالة…' : 'Uploading status…'}</span><span>{storyProgress}%</span></div><div className="h-2 overflow-hidden rounded-full bg-background"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${storyProgress}%` }} /></div></div>}<button type="button" disabled={storyBusy || (!storyText.trim() && !storyFile)} onClick={async () => { setStoryBusy(true); setStoryProgress(0); try { if (storyFile) { const uploadFile = await optimizeStoryImage(storyFile); const mediaType = uploadFile.type.startsWith('video/') ? 'video' : 'image'; const extension = uploadFile.name.split('.').pop()?.toLowerCase(); const inferredType = mediaType === 'image' ? ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' } as Record<string, string>)[extension || ''] || 'image/jpeg' : ({ mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/x-m4v', '3gp': 'video/3gpp' } as Record<string, string>)[extension || ''] || 'video/mp4'; const contentType = uploadFile.type || inferredType; const grant = await createStoryUpload({ filename: uploadFile.name, contentType, fileSize: uploadFile.size }); if (uploadFile.size > grant.maxBytes) throw new Error(lang === 'ar' ? `حجم الملف أكبر من الحد المسموح (${Math.round(grant.maxBytes / 1024 / 1024)} MB)` : `File exceeds the upload limit (${Math.round(grant.maxBytes / 1024 / 1024)} MB)`); await new Promise<void>((resolve, reject) => { const request = new XMLHttpRequest(); request.open(grant.method, grant.uploadUrl); for (const [key, value] of Object.entries(grant.headers)) request.setRequestHeader(key, String(value)); request.upload.onprogress = event => { if (event.lengthComputable) setStoryProgress(Math.min(99, Math.round(event.loaded / event.total * 100))); }; request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(lang === 'ar' ? `رفض مخزن الوسائط الملف (HTTP ${request.status})` : `Media storage rejected the file (HTTP ${request.status})`)); request.onerror = () => reject(new Error(lang === 'ar' ? 'انقطع الاتصال أثناء رفع الوسائط' : 'Network error during media upload')); request.onabort = () => reject(new Error(lang === 'ar' ? 'تم إلغاء رفع الوسائط' : 'Media upload was cancelled')); request.send(uploadFile); }); setStoryProgress(100); try { const published = await publishMediaStory({ fileId: grant.fileId, text: storyText, visibility: storyVisibility, mediaType, mediaName: uploadFile.name }); if (!published?.ok) throw new Error(lang === 'ar' ? 'لم يتم حفظ الحالة بعد رفع الملف.' : 'The upload completed but the status was not saved.'); } catch (publishError) { throw new Error(lang === 'ar' ? `تم رفع الملف لكن تعذر تثبيت الحالة: ${publishError instanceof Error ? publishError.message : 'خطأ غير معروف'}` : `File uploaded but story finalization failed: ${publishError instanceof Error ? publishError.message : 'unknown error'}`); } } else { const created = await createStory({ text: storyText, visibility: storyVisibility }); if (!created?.ok) throw new Error(lang === 'ar' ? 'تعذر نشر الحالة النصية.' : 'Could not publish the text status.'); } setStoryText(''); setStoryEmojiOpen(false); setStoryFile(null); setStoryPreviewUrl(null); setStoryComposerOpen(false) } catch (error) { alert(error instanceof Error ? error.message : (lang === 'ar' ? 'تعذر نشر الحالة' : 'Could not post status')) } finally { setStoryBusy(false); setStoryProgress(0) } }} className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{storyBusy ? (lang === 'ar' ? 'جارٍ النشر...' : 'Publishing...') : (lang === 'ar' ? 'نشر الحالة' : 'Post status')}</button><p className="mt-2 text-[11px] text-muted-foreground">{lang === 'ar' ? 'تختفي الحالة تلقائياً بعد 24 ساعة.' : 'Stories disappear automatically after 24 hours.'}</p></div></div>}
      {storyOpenId && safeStories.length > 0 && (() => { const story = safeStories.find(item => item._id === storyOpenId); if (!story) return null; return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black p-0 sm:p-4"><div onClick={() => setStoryControlsVisible(value => !value)} onTouchStart={event => { const touch = event.changedTouches[0]; storyTouchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null }} onTouchEnd={event => { const start = storyTouchStart.current; storyTouchStart.current = null; const touch = event.changedTouches[0]; if (!start || !touch) return; const dx = touch.clientX - start.x; const dy = touch.clientY - start.y; if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.25) { moveStory(dx < 0 ? 1 : -1); } else if (dy > 110 && Math.abs(dy) > Math.abs(dx) * 1.25) { setStoryOpenId(null); setStoryMediaUrl(null); } }} className="relative flex h-full w-full max-w-md flex-col overflow-hidden bg-card p-4 shadow-xl sm:h-auto sm:max-h-[94vh] sm:rounded-2xl"><div className={`mb-3 flex items-center justify-between gap-2 transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}><div className="flex min-w-0 items-center gap-2"><Avatar name={story.authorName} src={story.authorAvatar} size={36} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{story.authorName}</p><p className="text-[11px] text-muted-foreground">{new Date(story.createdAt).toLocaleString(lang)}</p></div></div><button type="button" onClick={event => { event.stopPropagation(); setStoryOpenId(null) }} aria-label="Close"><X className="size-5" /></button></div><div className={`mb-3 flex gap-1 transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>{storySequence.map((item, index) => <span key={item._id} className="h-1 flex-1 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${index <= activeStoryIndex ? 'bg-primary' : 'bg-transparent'} ${index === activeStoryIndex && activeStory?.mediaType !== 'video' ? 'story-progress-fill' : ''}`} style={{ width: index < activeStoryIndex || (index === activeStoryIndex && activeStory?.mediaType === 'video') ? '100%' : '0%', animationPlayState: storyPaused || (activeStory?.hasMedia && !storyMediaReady) ? 'paused' : 'running' }} /></span>)}</div>{story.hasMedia && storyMediaUrl && <div className="relative mb-3 flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-black">{story.mediaType === 'video' ? <><video src={storyMediaUrl} controls autoPlay muted={storyMuted} playsInline onLoadedData={() => setStoryMediaReady(true)} onError={() => { setStoryMediaUrl(null); setStoryMediaReady(false); setStoryMediaError(true) }} onEnded={() => moveStory(1)} className="max-h-[68vh] w-full" /><button type="button" aria-label={storyMuted ? 'Unmute' : 'Mute'} onClick={event => { event.stopPropagation(); setStoryMuted(value => !value) }} className={`absolute bottom-3 end-3 rounded-full bg-black/60 p-2 text-white transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>{storyMuted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}</button></> : <><img src={storyMediaUrl} alt={story.mediaName || 'Story'} onLoad={() => setStoryMediaReady(true)} onError={() => { setStoryMediaUrl(null); setStoryMediaReady(false); setStoryMediaError(true) }} className="max-h-[68vh] w-full object-contain" /><button type="button" aria-label={storyPaused ? (lang === 'ar' ? 'تشغيل' : 'Play') : (lang === 'ar' ? 'إيقاف مؤقت' : 'Pause')} onClick={event => { event.stopPropagation(); setStoryPaused(value => !value) }} className={`absolute bottom-3 start-3 rounded-full bg-black/60 p-2 text-white transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>{storyPaused ? <Play className="size-5" /> : <Pause className="size-5" />}</button></>}<button type="button" aria-label={lang === 'ar' ? 'السابق' : 'Previous'} disabled={activeStoryIndex <= 0} onClick={event => { event.stopPropagation(); moveStory(-1) }} className={`absolute start-2 top-1/2 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white transition-opacity disabled:opacity-20 ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}><ChevronRight className="size-6 rtl:rotate-180" /></button><button type="button" aria-label={lang === 'ar' ? 'التالي' : 'Next'} onClick={event => { event.stopPropagation(); moveStory(1) }} className={`absolute end-2 top-1/2 -translate-y-1/2 rounded-full bg-black/45 p-2 text-white transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}><ChevronLeft className="size-6 rtl:rotate-180" /></button></div>}{story.hasMedia && !storyMediaUrl && <div className="flex flex-col items-center gap-3 py-6 text-center text-sm text-muted-foreground"><p>{storyMediaError ? (lang === 'ar' ? 'تعذر تحميل الوسائط.' : 'Could not load this media.') : (lang === 'ar' ? 'جارٍ تحميل الوسائط…' : 'Loading media…')}</p>{storyMediaError && <button type="button" onClick={async event => { event.stopPropagation(); setStoryMediaError(false); try { const result = await getStoryMediaUrl({ storyId: story._id as never }); if (!result?.url) throw new Error('No media URL'); setStoryMediaUrl(result.url) } catch { setStoryMediaError(true) } }} className="rounded-full bg-primary px-4 py-2 font-medium text-primary-foreground">{lang === 'ar' ? 'إعادة المحاولة' : 'Try again'}</button>}</div>}{story.text && <p className="min-h-12 whitespace-pre-wrap break-words py-4 text-center text-lg" dir="auto">{story.text}</p>}{story.mine ? (story.reactionCounts.length > 0 && <div className={`mb-3 flex flex-wrap items-center justify-center gap-2 transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`} aria-label={lang === 'ar' ? 'تفاعلات الحالة' : 'Story reactions'}>{story.reactionCounts.map(item => <span key={item.emoji} className="rounded-full border border-border bg-muted px-3 py-1.5 text-sm">{item.emoji} <span className="text-xs font-semibold">{item.count}</span></span>)}</div>) : <div onClick={event => event.stopPropagation()} onTouchStart={event => event.stopPropagation()} onTouchEnd={event => event.stopPropagation()} onTouchMove={event => event.stopPropagation()} className={`mb-3 flex flex-col items-center gap-2 transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}><p className="text-xs text-muted-foreground">{lang === 'ar' ? 'عبّر عن إعجابك بالحالة' : 'React to this story'}</p><div className="flex max-h-40 flex-wrap items-center justify-center gap-2 overflow-y-auto">{STORY_REACTIONS.map(emoji => <button key={emoji} type="button" aria-label={`${lang === 'ar' ? 'تفاعل' : 'React'} ${emoji}`} aria-pressed={story.myReaction === emoji} onClick={async event => { event.stopPropagation(); try { const result = await reactToStory({ storyId: story._id as never, emoji }); if (!result?.ok) alert(lang === 'ar' ? 'لم يُسجّل التفاعل. لا يمكن التفاعل مع حالتك أنت، أو قد لا تكون الحالة متاحة.' : 'Reaction was not saved. You cannot react to your own status, or this status may be unavailable.'); } catch (error) { alert(error instanceof Error ? error.message : (lang === 'ar' ? 'تعذر إرسال التفاعل. تحقق من الاتصال وحاول مجدداً.' : 'Could not send reaction. Check your connection and try again.')); } }} className={`flex size-10 items-center justify-center rounded-full border text-xl transition-transform hover:scale-110 ${story.myReaction === emoji ? 'border-primary bg-primary/15 ring-2 ring-primary/30' : 'border-border bg-muted hover:bg-accent'}`}>{emoji}</button>)}</div>{story.myReaction && <p className="text-[11px] text-primary">{lang === 'ar' ? 'تم تسجيل تفاعلك — اضغط عليه مرة أخرى لإزالته' : 'Reaction saved — tap it again to remove'}</p>}</div>}<div className={`flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground transition-opacity ${storyControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'}`}><button type="button" onClick={event => { event.stopPropagation(); moveStory(-1) }} disabled={activeStoryIndex <= 0} aria-label={lang === 'ar' ? 'الحالة السابقة' : 'Previous status'} className="inline-flex items-center gap-1 rounded-full px-3 py-2 hover:bg-accent disabled:opacity-30"><ChevronRight className="size-4 rtl:rotate-180" />{lang === 'ar' ? 'السابق' : 'Previous'}</button><span className="inline-flex items-center gap-1"><Eye className="size-4" />{story.mine ? (lang === 'ar' ? `${story.viewCount} مشاهدة` : `${story.viewCount} views`) : (lang === 'ar' ? 'تمت المشاهدة' : 'Viewed')}</span>{story.mine && <button type="button" onClick={async event => { event.stopPropagation(); try { const result = await removeStory({ storyId: story._id as never }); if (!result?.ok) throw new Error(lang === 'ar' ? 'لم يتم حذف الحالة.' : 'Status was not deleted.'); setStoryOpenId(null); setStoryMediaUrl(null) } catch (error) { alert(error instanceof Error ? error.message : (lang === 'ar' ? 'تعذر حذف الحالة. حاول مجدداً.' : 'Could not delete status. Please try again.')); } }} className="inline-flex items-center gap-1 text-destructive"><Trash2 className="size-4" />{lang === 'ar' ? 'حذف الحالة' : 'Delete status'}</button>}<button type="button" onClick={event => { event.stopPropagation(); moveStory(1) }} className="inline-flex items-center gap-1 rounded-full px-3 py-2 hover:bg-accent"><ChevronLeft className="size-4 rtl:rotate-180" />{lang === 'ar' ? 'التالي' : 'Next'}</button></div></div></div> })()}
      {dialog === 'chat' && <NewChatDialog onClose={() => setDialog(null)} />}
      {dialog === 'group' && <NewGroupDialog onClose={() => setDialog(null)} />}
      {dialog === 'contacts' && <ContactsDialog onClose={() => setDialog(null)} />}
      {dialog === 'calls' && <CallHistoryDialog onClose={() => setDialog(null)} onConference={() => setDialog('conference')} />}
      {dialog === 'conference' && <ConferenceDialog onClose={() => setDialog(null)} />}
      {dialog === 'settings' && (
        <SettingsDialog onClose={() => setDialog(null)} />
      )}
      {dialog === 'profile' && (
        <ProfileDialog onClose={() => setDialog(null)} />
      )}
    </div>
  )
}
