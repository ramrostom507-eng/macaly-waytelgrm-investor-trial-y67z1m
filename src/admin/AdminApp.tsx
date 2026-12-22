import { useConvexAuth, useMutation, useQuery } from 'convex/react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { api } from '../../convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AdminProvider, CodeField, errText, useAdmin } from './ctx'
import { exitAdminToApp } from './exit'
import { replaceTabHash } from './tab-history'
import { AuditPage } from './pages/Audit'
import { AppControlPage } from './pages/AppControl'
import { FlagsPage } from './pages/Flags'
import { OverviewPage } from './pages/Overview'
import { PushPage } from './pages/Push'
import { ReportsPage } from './pages/Reports'
import { SecurityPage } from './pages/Security'
import { SmsPage } from './pages/Sms'
import { StaffPage } from './pages/Staff'
import { TranslationPage } from './pages/Translation'
import { UsersPage } from './pages/Users'

const KEY = 'wtg_admin_tok' // sessionStorage only: gone when the tab closes
const ROLE_AR: Record<string, string> = {
  super_admin: 'مدير أعلى', admin: 'مدير', moderator: 'مشرف',
  support: 'دعم', finance: 'مالية', analyst: 'محلل',
}
export const roleName = (r: string) => ROLE_AR[r] ?? r

function Shell({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>{title ?? 'لوحة إدارة واي تلغرم'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </div>
  )
}

function lockedMsg(until?: number) {
  if (!until) return errText('LOCKED')
  const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000))
  return `${errText('LOCKED')} — حاول بعد ${mins} دقيقة`
}

function Enroll({ onDone }: { onDone: (token: string) => void }) {
  const begin = useMutation(api.adminAuth.beginEnrollment)
  const confirm = useMutation(api.adminAuth.confirmEnrollment)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [done, setDone] = useState<{ token: string; codes: string[] } | null>(null)
  const [saved, setSaved] = useState(false)

  if (done) {
    return (
      <>
        <p className="text-sm">
          احفظ رموز الاسترداد هذه في مكان آمن. كل رمز يعمل <b>مرة واحدة</b> ولن تظهر مجدداً.
        </p>
        <div dir="ltr" className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 font-mono text-sm">
          {done.codes.map((c) => <span key={c}>{c}</span>)}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          حفظت الرموز في مكان آمن
        </label>
        <Button className="w-full" disabled={!saved} onClick={() => onDone(done.token)}>دخول اللوحة</Button>
      </>
    )
  }

  if (!setup) {
    return (
      <>
        <p className="text-sm text-muted-foreground">
          المصادقة الثنائية إلزامية لكل أعضاء الإدارة. ستحتاج تطبيق مصادقة (Google Authenticator أو ما يماثله).
        </p>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <Button
          className="w-full"
          onClick={async () => {
            const r: any = await begin({})
            if (r.ok) setSetup({ secret: r.secret, uri: r.otpauthUri })
            else setErr(errText(r.error))
          }}
        >
          بدء الإعداد
        </Button>
      </>
    )
  }

  return (
    <>
      <p className="text-sm">أضف هذا المفتاح يدوياً في تطبيق المصادقة (نوع: زمني، 6 أرقام):</p>
      <div dir="ltr" className="select-all break-all rounded-md bg-muted p-3 font-mono text-sm">{setup.secret}</div>
      <a href={setup.uri} className="text-xs text-primary underline">فتح في تطبيق المصادقة (otpauth)</a>
      <p className="text-sm">ثم أدخل الرمز الذي يظهر لتأكيد الإعداد:</p>
      <CodeField value={code} onChange={setCode} />
      {err && <p className="text-sm text-destructive">{err}</p>}
      <Button
        className="w-full"
        disabled={code.length !== 6}
        onClick={async () => {
          const r: any = await confirm({ code })
          if (r.ok && r.token) setDone({ token: r.token, codes: r.recoveryCodes })
          else {
            setErr(r.error === 'LOCKED' ? lockedMsg(r.until) : errText(r.error))
            setCode('')
          }
        }}
      >
        تأكيد
      </Button>
    </>
  )
}

function OwnerRecovery({ onBack }: { onBack: () => void }) {
  const start = useMutation(api.adminAuth.startOwnerReset)
  const complete = useMutation(api.adminAuth.completeOwnerReset)
  const [msg, setMsg] = useState('')
  return (
    <>
      <p className="text-sm text-muted-foreground">استعادة المالك تعتمد على رقم الهاتف الموثّق برسالة SMS والمسجّل على حسابك. بعد بدء الطلب توجد مهلة أمان 24 ساعة يستطيع خلالها مالك آخر إلغاءه.</p>
      <Button className="w-full" onClick={async () => {
        const r: any = await start({})
        setMsg(r.ok ? `بدأت فترة الانتظار حتى ${new Date(r.notBefore).toLocaleString('ar')}` : errText(r.error))
      }}>بدء الاستعادة عبر رقم الهاتف الموثّق</Button>
      <Button variant="outline" className="w-full" onClick={async () => {
        const r: any = await complete({})
        setMsg(r.ok ? 'تم مسح المصادقة القديمة. سجّل الدخول وأعد الإعداد.' : r.error === 'TOO_EARLY' ? `${errText('TOO_EARLY')} (حتى ${new Date(r.notBefore).toLocaleString('ar')})` : errText(r.error))
      }}>إكمال الاستعادة بعد انتهاء الانتظار</Button>
      {msg && <p className="text-sm">{msg}</p>}
      <Button variant="link" onClick={onBack}>رجوع</Button>
    </>
  )
}

function TotpLogin({ onDone, lockedUntil }: { onDone: (t: string) => void; lockedUntil: number | null }) {
  const login = useMutation(api.adminAuth.login)
  const loginRec = useMutation(api.adminAuth.loginWithRecovery)
  const [mode, setMode] = useState<'totp' | 'recovery' | 'owner'>('totp')
  const [code, setCode] = useState('')
  const [rec, setRec] = useState('')
  const [err, setErr] = useState(lockedUntil ? lockedMsg(lockedUntil) : '')
  const fail = (r: any) => {
    setErr(r.error === 'LOCKED' ? lockedMsg(r.until) : r.error === 'INVALID_CODE' ? `${errText('INVALID_CODE')} — متبقٍ ${r.remaining} محاولات` : errText(r.error))
    setCode('')
  }
  if (mode === 'owner') return <OwnerRecovery onBack={() => setMode('totp')} />
  return (
    <>
      {mode === 'totp' ? (
        <>
          <p className="text-sm text-muted-foreground">أدخل الرمز الحالي من تطبيق المصادقة.</p>
          <CodeField value={code} onChange={setCode} autoFocus />
          <Button className="w-full" disabled={code.length !== 6} onClick={async () => {
            const r: any = await login({ code })
            r.ok ? onDone(r.token) : fail(r)
          }}>دخول</Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">أدخل رمز استرداد (يُستهلك عند الاستخدام).</p>
          <Input dir="ltr" placeholder="xxxxx-xxxxx" value={rec} onChange={(e) => setRec(e.target.value)} />
          <Button className="w-full" disabled={rec.length < 10} onClick={async () => {
            const r: any = await loginRec({ recoveryCode: rec })
            r.ok ? onDone(r.token) : fail(r)
          }}>دخول برمز الاسترداد</Button>
        </>
      )}
      {err && <p className="text-sm text-destructive">{err}</p>}
      <div className="flex justify-between">
        <Button variant="link" size="sm" onClick={() => setMode(mode === 'totp' ? 'recovery' : 'totp')}>
          {mode === 'totp' ? 'استخدم رمز استرداد' : 'استخدم تطبيق المصادقة'}
        </Button>
        <Button variant="link" size="sm" onClick={() => setMode('owner')}>فقدت المصادقة؟</Button>
      </div>
    </>
  )
}

const TABS: { id: string; label: string; perm: string; node: React.ReactNode }[] = [
  { id: 'overview', label: 'نظرة عامة', perm: 'stats.view', node: <OverviewPage /> },
  { id: 'app-control', label: 'حالة التطبيق', perm: 'settings.manage', node: <AppControlPage /> },
  { id: 'users', label: 'المستخدمون', perm: 'users.view', node: <UsersPage /> },
  { id: 'reports', label: 'البلاغات', perm: 'reports.view', node: <ReportsPage /> },
  { id: 'staff', label: 'الإدارة والمالكون', perm: 'staff.view', node: <StaffPage /> },
  { id: 'sms', label: 'رسائل SMS', perm: 'sms.manage', node: <SmsPage /> },
  { id: 'push', label: 'الإشعارات', perm: 'settings.manage', node: <PushPage /> },
  { id: 'translation', label: 'الترجمة', perm: 'settings.manage', node: <TranslationPage /> },
  { id: 'flags', label: 'الميزات', perm: 'settings.manage', node: <FlagsPage /> },
  { id: 'audit', label: 'سجل التدقيق', perm: 'audit.view', node: <AuditPage /> },
  { id: 'security', label: 'حسابي الأمني', perm: 'self.security', node: <SecurityPage /> },
]

function Panel() {
  const { session, can, endSession, token } = useAdmin()
  const logout = useMutation(api.adminAuth.logout)
  const navigate = useNavigate()
  const [exiting, setExiting] = useState(false)
  const exitAdmin = async () => {
    if (exiting) return
    setExiting(true)
    await exitAdminToApp({
      logoutAdmin: () => logout({ adminToken: token }),
      goHome: () => navigate({ to: '/', replace: true }),
      endSession,
      hardHome: () => location.replace('/'),
    })
  }
  const tabs = TABS.filter((t) => can(t.perm))
  const [tab, setTab] = useState(() => (typeof location !== 'undefined' && location.hash.slice(1)) || tabs[0]?.id || 'security')
  useEffect(() => { void replaceTabHash((o) => navigate(o), tab) }, [tab])
  const current = tabs.find((t) => t.id === tab) ? tab : tabs[0]?.id
  return (
    <div className="mx-auto max-w-5xl p-3 pb-16">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-bold">لوحة الإدارة</h1>
          <Badge>{roleName(session.role)}</Badge>
          {session.ownerTier && <Badge variant="secondary">{session.ownerTier === 'primary' ? 'المالك الرئيسي' : 'مالك احتياطي'}</Badge>}
        </div>
        <Button variant="outline" size="sm" disabled={exiting} onClick={() => void exitAdmin()}>الخروج من الإدارة</Button>
      </header>
      <Tabs value={current} onValueChange={setTab}>
        <div className="overflow-x-auto">
          <TabsList>
            {tabs.map((t) => <TabsTrigger key={t.id} value={t.id}>{t.label}</TabsTrigger>)}
          </TabsList>
        </div>
        {tabs.map((t) => <TabsContent key={t.id} value={t.id}>{t.node}</TabsContent>)}
      </Tabs>
    </div>
  )
}

export default function AdminApp() {
  const { isLoading, isAuthenticated } = useConvexAuth()
  const [token, setToken] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const claimOwner = useMutation(api.owners.claimOwnership)
  const loginAdminSession = useMutation(api.adminAuth.loginAdminSession)
  const [claimMessage, setClaimMessage] = useState('')
  const [bootstrapCode, setBootstrapCode] = useState('')
  const [claimBusy, setClaimBusy] = useState(false)
  useEffect(() => {
    try { setToken(sessionStorage.getItem(KEY)) } catch { /* storage may be blocked */ }
    setReady(true)
  }, [])
  const save = useCallback((t: string | null) => {
    setToken(t)
    try { t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY) } catch { /* ignore */ }
  }, [])

  const status = useQuery(api.adminAuth.status, isAuthenticated ? {} : 'skip')
  const session = useQuery(api.adminAuth.session, token ? { adminToken: token } : 'skip')
  useEffect(() => { if (token && session === null) save(null) }, [token, session, save])
  if (!ready || isLoading) return null
  if (!isAuthenticated) {
    return (
      <Shell>
        <p className="text-sm">سجّل الدخول أولاً بحسابك العادي في التطبيق، ثم عد إلى هذه الصفحة.</p>
        <Button className="w-full" onClick={() => { location.href = '/' }}>فتح التطبيق</Button>
      </Shell>
    )
  }
  if (status === undefined) return null
  if (!status || !status.available) {
    return (
      <Shell>
        <CardDescription>تفعيل المالك الرئيسي يتم مرة واحدة برمز خاص، من دون إرسال رسائل SMS. أدخل رمز التفعيل الذي استلمته بشكل خاص.</CardDescription>
        <Input dir="ltr" autoComplete="off" type="password" placeholder="رمز التفعيل لمرة واحدة" value={bootstrapCode} onChange={(e) => setBootstrapCode(e.target.value)} />
        <Button className="w-full" disabled={bootstrapCode.trim().length < 20 || claimBusy} onClick={async () => {
          setClaimBusy(true)
          try {
            const r: any = await claimOwner({ bootstrapCode: bootstrapCode.trim() })
            if (r.ok && (r.status === 'registered' || r.status === 'already')) {
              setClaimMessage('تم تفعيل حساب المالك الرئيسي. حدّث الصفحة للدخول إلى إعداد الإدارة.')
              setBootstrapCode('')
            } else if (r.ok && r.status === 'pending') {
              setClaimMessage('تم إرسال طلب المالك الاحتياطي للموافقة من المالك الرئيسي.')
              setBootstrapCode('')
            } else {
              const messages: Record<string, string> = {
                INVALID_BOOTSTRAP_CODE: 'رمز التفعيل غير صحيح.',
                BOOTSTRAP_NOT_CONFIGURED: 'رمز التفعيل غير مضبوط على الخادم؛ لم يتم إجراء أي تغيير.',
                NOT_ELIGIBLE: 'رقم الهاتف المسجّل في هذا الحساب ليس رقم المالك الرئيسي.',
                PHONE_MISSING: 'لا يوجد رقم هاتف مرتبط بحسابك.',
                PRIMARY_EXISTS: 'تم تسجيل المالك الرئيسي مسبقاً.',
              }
              setClaimMessage(messages[r.error] || errText(r.error))
            }
          } catch {
            setClaimMessage('تعذّر تنفيذ الطلب. جرّب مجدداً.')
          } finally { setClaimBusy(false) }
        }}>{claimBusy ? 'جارٍ التفعيل…' : 'تفعيل حساب المالك'}</Button>
        {claimMessage && <p className="text-sm">{claimMessage}</p>}
      </Shell>
    )
  }
  if (token && session) {
    return (
      <AdminProvider token={token} session={session} onEnd={() => save(null)}>
        <Panel />
      </AdminProvider>
    )
  }
  if (token && session === undefined) return null
  return (
    <Shell title="لوحة إدارة واي تلغرم">
      <p className="text-sm text-muted-foreground">تم إلغاء المصادقة الثنائية. للدخول، يكفي تسجيل الدخول إلى حسابك المسجّل ضمن الإدارة.</p>
      <Button className="w-full" onClick={async () => {
        try {
          const r: any = await loginAdminSession({})
          r?.ok ? save(r.token) : setClaimMessage(errText(r?.error))
        } catch {
          setClaimMessage('تعذّر تسجيل الدخول. حاول مجدداً.')
        }
      }}>الدخول إلى لوحة الإدارة</Button>
      {claimMessage && <p className="text-sm text-destructive">{claimMessage}</p>}
    </Shell>
  )
}
