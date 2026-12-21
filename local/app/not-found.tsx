'use client'
import { useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useT } from '@/i18n/client'
import { browserLocale } from '@/i18n/locales'

// The 404 page of the on-phone build: no request headers to read, so the phone's language. The export
// is built in English, so the phone's language only comes after hydration (like PublicShell), and useT
// re-renders once that language's pack has loaded.
export default function NotFound() {
  const locale = useSyncExternalStore(() => () => {}, browserLocale, () => 'en')
  const t = useT(locale)
  return (
    <main className="app">
      <div className="empty" style={{ marginTop: '28vh' }}>
        <h1 className="block text-label font-semibold mb-1" style={{ fontSize: '1.375rem' }}>{t('notFound.title')}</h1>
        <div className="small">{t('notFound.text')}</div>
        <div style={{ marginTop: 16 }}>
          <Link href="/" className="btn primary sm">{t('notFound.cta')}</Link>
        </div>
      </div>
    </main>
  )
}
