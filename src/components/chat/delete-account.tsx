import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { useI18n } from '@/lib/i18n'
import { inputClass } from './ui-bits'

/** Settings section: request / cancel account deletion (7-day grace period). */
export function DeleteAccountSection() {
  const { t } = useI18n()
  const status = useQuery(api.accountDeletion.status)
  const request = useMutation(api.accountDeletion.request)
  const cancel = useMutation(api.accountDeletion.cancel)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [erase, setErase] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (status === undefined || status === null) return null

  async function submit() {
    setBusy(true)
    setMsg(null)
    try {
      const r = await request({ confirm: typed, eraseMessages: erase })
      if (r.status === 'ok') setOpen(false)
      else if (r.status === 'staff_account') setMsg(t('deleteAccountStaff'))
      else if (r.status === 'bad_confirmation') setMsg(t('deleteAccountBadConfirm'))
      else setMsg(t('errGeneric'))
    } catch {
      setMsg(t('errGeneric'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-semibold text-destructive">{t('deleteAccount')}</h3>
      {status.scheduledFor ? (
        <>
          <p className="text-sm">
            {t('deleteAccountScheduled')}{' '}
            <b>{new Date(status.scheduledFor).toLocaleString()}</b>
          </p>
          <button
            type="button"
            onClick={() => void cancel({})}
            className="rounded-full border border-border px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            {t('deleteAccountCancel')}
          </button>
        </>
      ) : !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-full border border-destructive px-4 py-2 text-sm font-medium text-destructive hover:bg-accent"
        >
          {t('deleteAccountButton')}
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-muted-foreground">{t('deleteAccountIntro')}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('deleteAccountWhat')}</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={erase} onChange={(e) => setErase(e.target.checked)} />
            {t('deleteAccountErase')}
          </label>
          <label className="block text-sm font-medium" htmlFor="del-confirm">
            {t('deleteAccountTyped')}
          </label>
          <input
            id="del-confirm"
            className={inputClass}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
          />
          {msg && <p role="alert" className="text-sm font-medium text-destructive">{msg}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !typed.trim()}
              onClick={() => void submit()}
              className="rounded-full bg-destructive px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {t('deleteAccountButton')}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full px-4 py-2 text-sm hover:bg-accent">
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
