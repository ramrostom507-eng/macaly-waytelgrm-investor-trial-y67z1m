import { useAction, useMutation, useQuery } from 'convex/react'
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n, type TKey } from '@/lib/i18n'
import { Modal, inputClass, primaryButtonClass } from './ui-bits'

const ERR: Record<string, TKey> = {
  WRONG_CODE: 'errCodeWrong',
  NO_CODE: 'errCodeExpired',
  EXPIRED: 'errCodeExpired',
  TOO_MANY_ATTEMPTS: 'errCodeAttempts',
  SEND_FAILED: 'errSendFailed',
  TOO_SOON: 'errTooSoon',
  USER_LIMIT: 'errOtpLimit',
  PHONE_LIMIT: 'errOtpLimit',
  COUNTRY_CAP: 'errOtpUnavailable',
  COUNTRY_BLOCKED: 'errOtpUnavailable',
  NO_PROVIDER: 'errOtpUnavailable',
}

/** Shows only when the backend has phone verification enabled and the account is not yet verified. */
export function VerifyPhoneBanner() {
  const { t } = useI18n()
  const status = useQuery(api.otp.status)
  const [open, setOpen] = useState(false)
  if (!status || !status.enabled || status.verified) return null
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mx-3 mt-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-xl border border-primary/30 bg-accent px-3.5 py-3 text-start"
      >
        <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{t('verifyPhone')}</span>
          {status.required && <span className="block text-xs text-muted-foreground">{t('verifyPhoneRequired')}</span>}
        </span>
      </button>
      {open && <VerifyPhoneDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function VerifyPhoneDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const request = useAction(api.otp.requestCode)
  const verify = useMutation(api.otp.verifyCode)
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<TKey | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  async function send() {
    setBusy(true)
    setError(null)
    try {
      const r = await request({})
      if (r.ok) setSent(true)
      else setError(ERR[r.error] ?? 'errGeneric')
    } catch {
      setError('errGeneric')
    } finally {
      setBusy(false)
    }
  }
  async function check(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await verify({ code })
      if (r.ok) setDone(true)
      else setError(ERR[r.error] ?? 'errGeneric')
    } catch {
      setError('errGeneric')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={t('verifyPhone')} onClose={onClose}>
      {done ? (
        <div className="space-y-3 text-center">
          <ShieldCheck className="mx-auto size-10 text-primary" aria-hidden />
          <p className="font-medium">{t('phoneVerified')}</p>
          <button type="button" onClick={onClose} className={primaryButtonClass}>{t('close')}</button>
        </div>
      ) : !sent ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('verifyPhoneHint')}</p>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{t(error)}</p>}
          <button type="button" disabled={busy} onClick={() => void send()} className={primaryButtonClass}>
            {busy ? t('pleaseWait') : t('sendCode')}
          </button>
        </div>
      ) : (
        <form onSubmit={check} className="space-y-3">
          <label className="block text-sm font-medium" htmlFor="otp-code">{t('enterCode')}</label>
          <input
            id="otp-code"
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            autoFocus
            className={`${inputClass} text-center text-lg tracking-[0.4em]`}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          {error && <p role="alert" className="text-sm font-medium text-destructive">{t(error)}</p>}
          <button type="submit" disabled={busy || code.length !== 6} className={primaryButtonClass}>
            {busy ? t('pleaseWait') : t('verifyAction')}
          </button>
          <button type="button" disabled={busy} onClick={() => void send()} className="w-full text-sm text-primary underline">
            {t('sendCode')}
          </button>
        </form>
      )}
    </Modal>
  )
}
