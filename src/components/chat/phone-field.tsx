import { ChevronDown } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  COUNTRIES,
  composePhone,
  countryName,
  detectCountryIso,
  flagEmoji,
  getCountry,
} from '@/lib/countries'
import { useI18n } from '@/lib/i18n'
import { Modal, inputClass } from './ui-bits'

export type PhoneValue = { iso: string | null; typed: string }

/** Final "+<digits>" for a field value, or null when incomplete. */
export function phoneFromValue(value: PhoneValue): string | null {
  const composed = composePhone(value.iso, value.typed)
  if (!composed) return null
  const digits = composed.phone.replace(/\D/g, '')
  return digits.length >= 7 && digits.length <= 15 ? composed.phone : null
}

/** State helper: starts from the detected country (set after mount, SSR-safe). */
export function usePhoneValue(): [PhoneValue, (v: PhoneValue) => void] {
  const [value, setValue] = useState<PhoneValue>({ iso: null, typed: '' })
  useEffect(() => {
    const detected = detectCountryIso()
    if (detected) setValue((v) => (v.iso ? v : { ...v, iso: detected }))
  }, [])
  return [value, setValue]
}

export function PhoneField({
  id,
  value,
  onChange,
  autoFocus,
}: {
  id: string
  value: PhoneValue
  onChange: (v: PhoneValue) => void
  autoFocus?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const country = value.iso ? getCountry(value.iso) : undefined

  return (
    <>
      <div dir="ltr" className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('country')}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-input bg-background px-3 py-3 text-base hover:bg-accent"
        >
          {country ? (
            <>
              <span aria-hidden className="text-xl leading-none">
                {flagEmoji(country.iso)}
              </span>
              <span className="tabular-nums">+{country.dial}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t('country')}</span>
          )}
          <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
        </button>
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          autoFocus={autoFocus}
          className={`${inputClass} min-w-0 flex-1`}
          value={value.typed}
          onChange={(e) => {
            const typed = e.target.value
            const composed = composePhone(value.iso, typed)
            const follow = composed?.detectedIso
            onChange({ iso: follow ?? value.iso, typed })
          }}
          placeholder="50 123 4567"
        />
      </div>
      {open && (
        <CountrySheet
          onClose={() => setOpen(false)}
          onPick={(iso) => {
            onChange({ ...value, iso })
            setOpen(false)
          }}
        />
      )}
    </>
  )
}

function CountrySheet({
  onClose,
  onPick,
}: {
  onClose: () => void
  onPick: (iso: string) => void
}) {
  const { t, lang } = useI18n()
  const [query, setQuery] = useState('')

  const all = useMemo(
    () =>
      COUNTRIES.map((c) => ({ ...c, name: countryName(c.iso, lang) })).sort(
        (a, b) => a.name.localeCompare(b.name, lang),
      ),
    [lang],
  )
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^\+/, '')
    if (!q) return all
    return all.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.iso.toLowerCase() === q ||
        c.dial.startsWith(q),
    )
  }, [all, query])

  return (
    <Modal title={t('country')} onClose={onClose}>
      <input
        autoFocus
        className={`${inputClass} mb-3`}
        placeholder={t('searchCountry')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="max-h-[50dvh] overflow-y-auto">
        {filtered.length === 0 && (
          <li className="py-6 text-center text-sm text-muted-foreground">
            {t('noResults')}
          </li>
        )}
        {filtered.map((c) => (
          <li key={c.iso}>
            <button
              type="button"
              onClick={() => onPick(c.iso)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-start hover:bg-accent"
            >
              <span aria-hidden className="text-2xl leading-none">
                {flagEmoji(c.iso)}
              </span>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span dir="ltr" className="text-sm text-muted-foreground tabular-nums">
                +{c.dial}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
