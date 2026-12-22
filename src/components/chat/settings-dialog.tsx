import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { LANGUAGES } from '../../../convex/languages'
import { useI18n } from '@/lib/i18n'
import { DeleteAccountSection } from './delete-account'
import { NotificationsSetting } from './notifications-setting'
import { Modal, inputClass, primaryButtonClass } from './ui-bits'

type View = 'translated' | 'both' | 'original'

/** Best first guess for a new user: the device language, else the UI language. */
function guessLanguage(uiLang: string): string {
  const nav =
    typeof navigator !== 'undefined' ? navigator.language : uiLang
  const exact = LANGUAGES.find((l) => l.code.toLowerCase() === nav.toLowerCase())
  if (exact) return exact.code
  const base = nav.split('-')[0].toLowerCase()
  return LANGUAGES.find((l) => l.code.toLowerCase() === base)?.code ?? uiLang
}

export function SettingsDialog({
  required = false,
  onClose,
}: {
  /** First-run: the person must pick a language before continuing. */
  required?: boolean
  onClose: () => void
}) {
  const { t, lang: uiLang } = useI18n()
  const me = useQuery(api.users.me)
  const update = useMutation(api.users.updateSettings)
  const [language, setLanguage] = useState<string>(
    me?.language || guessLanguage(uiLang),
  )
  const [view, setView] = useState<View>(me?.translationView ?? 'translated')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  async function save() {
    setBusy(true)
    setError(false)
    try {
      const res = await update({ language, translationView: view })
      if (res.ok) onClose()
      else setError(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const views: Array<{ id: View; label: string }> = [
    { id: 'translated', label: t('viewTranslated') },
    { id: 'both', label: t('viewBoth') },
    { id: 'original', label: t('viewOriginal') },
  ]

  return (
    <Modal
      title={required ? t('chooseLanguageTitle') : t('settings')}
      onClose={required ? () => undefined : onClose}
      hideClose={required}
    >
      <div className="space-y-5">
        {required && (
          <p className="text-sm leading-relaxed text-muted-foreground">
            {t('chooseLanguageIntro')}
          </p>
        )}
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="st-lang">
            {t('yourLanguage')}
          </label>
          <select
            id="st-lang"
            className={inputClass}
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.native} — {l.english}
              </option>
            ))}
          </select>
          {!required && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t('yourLanguageHint')}
            </p>
          )}
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">
            {t('translationDisplay')}
          </legend>
          <div className="space-y-2">
            {views.map((v) => (
              <label
                key={v.id}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm ${
                  view === v.id
                    ? 'border-primary bg-accent'
                    : 'border-border bg-background'
                }`}
              >
                <input
                  type="radio"
                  name="translationView"
                  className="accent-primary"
                  checked={view === v.id}
                  onChange={() => setView(v.id)}
                />
                {v.label}
              </label>
            ))}
          </div>
        </fieldset>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {t('translationNote')}
        </p>
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {t('errGeneric')}
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy}
          className={primaryButtonClass}
        >
          {busy ? t('pleaseWait') : t('save')}
        </button>
        {!required && (
          <>
            <NotificationsSetting />
            <nav className="flex gap-4 text-xs text-muted-foreground">
              <a href="/privacy" target="_blank" rel="noreferrer" className="underline">{t('privacyPolicy')}</a>
              <a href="/terms" target="_blank" rel="noreferrer" className="underline">{t('termsOfUse')}</a>
            </nav>
            <DeleteAccountSection />
          </>
        )}
      </div>
    </Modal>
  )
}
