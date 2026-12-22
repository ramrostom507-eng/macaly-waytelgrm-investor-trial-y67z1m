import { useState } from 'react'
import { privacy, terms } from './content'

export function LegalPage({ kind }: { kind: 'privacy' | 'terms' }) {
  const [lang, setLang] = useState<'ar' | 'en'>(
    typeof navigator !== 'undefined' && navigator.language.startsWith('ar') ? 'ar' : 'en',
  )
  const doc = (kind === 'privacy' ? privacy : terms)[lang]
  return (
    <main dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang} className="mx-auto max-w-2xl px-5 py-8 text-foreground">
      <div className="mb-6 flex items-center justify-between">
        <a href="/" className="text-sm text-primary underline">WAYTELGRM</a>
        <button
          type="button"
          onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
          className="rounded-full border border-border px-3 py-1 text-sm hover:bg-accent"
        >
          {lang === 'ar' ? 'English' : 'العربية'}
        </button>
      </div>
      <h1 className="mb-1 text-2xl font-bold">{doc.title}</h1>
      <p className="mb-6 text-sm text-muted-foreground">{doc.updated}</p>
      {doc.sections.map((s) => (
        <section key={s.title} className="mb-5">
          <h2 className="mb-1.5 text-lg font-semibold">{s.title}</h2>
          {s.body.map((p, i) => (
            <p key={i} className="mb-2 text-sm leading-relaxed">{p}</p>
          ))}
        </section>
      ))}
    </main>
  )
}
