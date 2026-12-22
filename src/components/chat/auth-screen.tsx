import { useAuthActions } from '@convex-dev/auth/react'
import { ConvexError } from 'convex/values'
import { MessageCircle } from 'lucide-react'
import { useState } from 'react'
import { useI18n, type TKey } from '@/lib/i18n'
import { normalizePhone } from '@/lib/phone'
import { PhoneField, phoneFromValue, usePhoneValue } from './phone-field'
import { LangButton, inputClass, primaryButtonClass } from './ui-bits'

export function AuthScreen() {
  const { t } = useI18n()
  const { signIn } = useAuthActions()
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signUp')
  const [name, setName] = useState('')
  const [phoneValue, setPhoneValue] = usePhoneValue()
  const [password, setPassword] = useState('')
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
    const normalized = composed ? normalizePhone(composed) : null
    if (!normalized) return setError('errInvalidPhone')
    if (mode === 'signUp' && !name.trim()) return setError('errNameRequired')
    if (password.length < 8) return setError('errWeakPassword')

    setBusy(true)
    try {
      const params: Record<string, string> = {
        flow: mode,
        phone: normalized,
        password,
      }
      if (mode === 'signUp') params.name = name.trim()
      await signIn('password', params)
    } catch (err) {
      if (err instanceof ConvexError && err.data === 'INVALID_PHONE') {
        setError('errInvalidPhone')
      } else if (err instanceof ConvexError && err.data === 'WEAK_PASSWORD') {
        setError('errWeakPassword')
      } else {
        setError(mode === 'signIn' ? 'errInvalidLogin' : 'errAccountExists')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="safe-top safe-bottom flex min-h-dvh flex-col bg-chat-bg">
      <div className="flex justify-end p-4">
        <LangButton />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 pb-10">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex size-16 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg">
            <MessageCircle className="size-8" aria-hidden />
          </div>
          <h1 className="text-2xl font-bold tracking-wide" dir="ltr">
            {t('appName')}
          </h1>
          <p className="mt-1 text-muted-foreground">{t('tagline')}</p>
        </div>

        <form
          onSubmit={submit}
          className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm"
        >
          <h2 className="text-lg font-semibold">
            {mode === 'signIn' ? t('signIn') : t('signUp')}
          </h2>

          {mode === 'signUp' && (
            <div>
              <label className="mb-1.5 block text-sm font-medium" htmlFor="name">
                {t('name')}
              </label>
              <input
                id="name"
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('namePlaceholder')}
                autoComplete="name"
                maxLength={60}
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="phone">
              {t('phone')}
            </label>
            <PhoneField
              id="phone"
              value={phoneValue}
              onChange={setPhoneValue}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t('phoneHint')}</p>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-medium" htmlFor="password">
              {t('password')}
            </label>
            <input
              id="password"
              type="password"
              className={inputClass}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
            />
            {mode === 'signUp' && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('passwordHint')}
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {t(error)}
            </p>
          )}

          <button type="submit" disabled={busy} className={primaryButtonClass}>
            {busy ? t('pleaseWait') : mode === 'signIn' ? t('signIn') : t('signUp')}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'signIn' ? 'signUp' : 'signIn')
              setError(null)
            }}
            className="w-full text-center text-sm font-medium text-primary hover:underline"
          >
            {mode === 'signIn' ? t('noAccount') : t('haveAccount')}
          </button>
        </form>

        <p className="mt-4 text-center text-xs leading-relaxed text-muted-foreground">
          {t('phoneNotVerified')}
        </p>
      </div>
    </main>
  )
}
