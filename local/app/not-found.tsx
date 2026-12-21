'use client'
import Link from 'next/link'
import { useDeviceLocale, useT } from '@/i18n/client'

// The 404 page of the on-phone build: no request headers to read, so the language last used in the
// app, else the phone's. The export is built in English, so that language comes after hydration, and
// useT re-renders once its pack has loaded.
export default function NotFound() {
  const t = useT(useDeviceLocale())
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
