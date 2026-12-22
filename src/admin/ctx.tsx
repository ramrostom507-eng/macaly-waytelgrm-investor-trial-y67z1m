import { useMutation } from 'convex/react'
import {
  createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode,
} from 'react'
import { api } from '../../convex/_generated/api'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

export const ERR: Record<string, string> = {
  FORBIDDEN: 'ليست لديك صلاحية لهذا الإجراء',
  UNAUTHENTICATED: 'سجّل الدخول إلى التطبيق أولاً',
  SESSION_REQUIRED: 'انتهت الجلسة الإدارية، سجّل الدخول من جديد',
  REAUTH_REQUIRED: 'يلزم إعادة التحقق بالمصادقة الثنائية',
  FEATURE_DISABLED: 'هذه الميزة معطّلة حالياً',
  RANK_TOO_LOW: 'رتبتك لا تسمح بهذا الإجراء',
  OWNER_PROTECTED: 'حساب المالك محمي من هذا الإجراء',
  PRIMARY_OWNER_ONLY: 'هذا الإجراء للمالك الرئيسي فقط',
  OWNER_ONLY: 'هذا الإجراء للمالكين فقط',
  OWNER_ONLY_FLAG: 'هذا المفتاح يغيّره المالك فقط',
  TARGET_PROTECTED: 'لا يمكن تنفيذ الإجراء على رتبة مساوية أو أعلى',
  SELF_CHANGE: 'لا يمكنك تنفيذ هذا على حسابك',
  REASON_REQUIRED: 'السبب مطلوب (10 أحرف على الأقل)',
  NOT_FOUND: 'العنصر غير موجود',
  NOT_STAFF: 'المستخدم ليس من الإدارة',
  TARGET_NOT_ACTIVE: 'حساب المستخدم غير نشط',
  BAD_DURATION: 'مدة الإيقاف غير صالحة',
  INVALID_CODE: 'الرمز غير صحيح (إن كنت استخدمته للتو فانتظر الرمز التالي)',
  LOCKED: 'تم قفل الدخول مؤقتاً بسبب محاولات فاشلة',
  NOT_PENDING: 'الطلب لم يعد معلّقاً',
  NOT_OPEN: 'البلاغ مغلق مسبقاً',
  TOO_EARLY: 'لم تنتهِ فترة الانتظار بعد',
  BACKUP_LIMIT: 'بلغ عدد المالكين الاحتياطيين الحد الأقصى',
  CLAIM_INVALID: 'الطلب لم يعد صالحاً',
  NOT_BACKUP_OWNER: 'المستخدم ليس مالكاً احتياطياً',
  SERVER_NOT_CONFIGURED: 'إعدادات التشفير غير مكتملة على الخادم',
  DENIED: 'تم رفض الطلب',
}
export const errText = (code?: string) => (code && ERR[code]) || 'تعذّر تنفيذ الطلب'

type Ctx = {
  token: string
  session: any
  can: (perm: string) => boolean
  isOwner: boolean
  isPrimary: boolean
  /** Runs a backend call; transparently handles re-verification and expiry. */
  call: (fn: () => Promise<any>) => Promise<any>
  askReason: (title: string, description?: string) => Promise<string | null>
  notify: (text: string, kind?: 'ok' | 'err') => void
  endSession: () => void
}
const C = createContext<Ctx | null>(null)
export const useAdmin = () => {
  const v = useContext(C)
  if (!v) throw new Error('AdminProvider missing')
  return v
}

export function CodeField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Input
      dir="ltr"
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      autoFocus={autoFocus}
      placeholder="000000"
      className="text-center text-lg tracking-[0.4em]"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
    />
  )
}

export function AdminProvider({
  token, session, onEnd, children,
}: { token: string; session: any; onEnd: () => void; children: ReactNode }) {
  const reauth = useMutation(api.adminAuth.reauth)
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null)
  const timer = useRef<any>(null)

  const [reauthOpen, setReauthOpen] = useState(false)
  const [code, setCode] = useState('')
  const [reauthErr, setReauthErr] = useState('')
  const reauthResolve = useRef<((ok: boolean) => void) | null>(null)

  const [reasonOpen, setReasonOpen] = useState<{ title: string; description?: string } | null>(null)
  const [reason, setReason] = useState('')
  const reasonResolve = useRef<((r: string | null) => void) | null>(null)

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), 6000)
  }, [])

  const askReauth = () =>
    new Promise<boolean>((resolve) => {
      reauthResolve.current = resolve
      setCode('')
      setReauthErr('')
      setReauthOpen(true)
    })

  const askReason = useCallback(
    (title: string, description?: string) =>
      new Promise<string | null>((resolve) => {
        reasonResolve.current = resolve
        setReason('')
        setReasonOpen({ title, description })
      }),
    [],
  )

  const call = useCallback(
    async (fn: () => Promise<any>) => {
      let r = await fn()
      if (r?.error === 'REAUTH_REQUIRED') {
        const ok = await askReauth()
        if (!ok) return r
        r = await fn()
      }
      if (r?.error === 'SESSION_REQUIRED') {
        notify(errText('SESSION_REQUIRED'), 'err')
        onEnd()
      }
      return r
    },
    [notify, onEnd],
  )

  const perms: string[] = session?.permissions ?? []
  const value = useMemo<Ctx>(
    () => ({
      token,
      session,
      can: (p) => perms.includes(p), // purely a display hint: the server re-checks every call
      isOwner: !!session?.ownerTier,
      isPrimary: session?.ownerTier === 'primary',
      call,
      askReason,
      notify,
      endSession: onEnd,
    }),
    [token, session, call, askReason, notify, onEnd], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const submitReauth = async () => {
    const r = await reauth({ adminToken: token, code })
    if (r.ok) {
      setReauthOpen(false)
      reauthResolve.current?.(true)
    } else {
      setReauthErr(errText((r as any).error))
      setCode('')
    }
  }

  return (
    <C.Provider value={value}>
      {toast && (
        <div
          role="status"
          className={`fixed top-3 left-1/2 z-[100] -translate-x-1/2 rounded-lg px-4 py-2 text-sm shadow-lg ${
            toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-destructive text-white'
          }`}
        >
          {toast.text}
        </div>
      )}
      {children}

      <Dialog
        open={reauthOpen}
        onOpenChange={(o) => {
          if (!o) {
            setReauthOpen(false)
            reauthResolve.current?.(false)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>إعادة التحقق من الهوية</DialogTitle>
            <DialogDescription>
              هذا إجراء حسّاس. أدخل الرمز الحالي من تطبيق المصادقة.
            </DialogDescription>
          </DialogHeader>
          <CodeField value={code} onChange={setCode} autoFocus />
          {reauthErr && <p className="text-sm text-destructive">{reauthErr}</p>}
          <DialogFooter>
            <Button disabled={code.length !== 6} onClick={submitReauth}>تحقق</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!reasonOpen}
        onOpenChange={(o) => {
          if (!o) {
            setReasonOpen(null)
            reasonResolve.current?.(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{reasonOpen?.title}</DialogTitle>
            <DialogDescription>
              {reasonOpen?.description ?? 'اكتب سبباً واضحاً (10 أحرف على الأقل). يُسجَّل في سجل التدقيق.'}
            </DialogDescription>
          </DialogHeader>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} autoFocus />
          <DialogFooter>
            <Button
              disabled={reason.trim().length < 10}
              onClick={() => {
                setReasonOpen(null)
                reasonResolve.current?.(reason.trim())
              }}
            >
              تأكيد
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </C.Provider>
  )
}
