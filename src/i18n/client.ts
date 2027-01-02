'use client'
// The client side of ./index: a translator that re-renders once its language has arrived.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { hasLocale, loadLocale, onLocaleLoaded, translator, type T } from './index'
import { deviceLocale } from './locales'

/** Whether `locale` is loaded; starts loading it. English (and unknown ids) are always ready. */
export function useLocaleReady(locale: string): boolean {
  const ready = useSyncExternalStore(onLocaleLoaded, () => hasLocale(locale), () => locale === 'en')
  useEffect(() => {
    void loadLocale(locale)
  }, [locale])
  return ready
}

const noSubscribe = () => () => {}

/**
 * deviceLocale() after hydration: English while the server-made (or exported) HTML hydrates, so the
 * two agree, then the language this device last used. For screens before the account is there.
 */
export function useDeviceLocale(): string {
  return useSyncExternalStore(noSubscribe, deviceLocale, () => 'en')
}

/** The translator for `locale`: English until the language has loaded, then the language. */
export function useT(locale: string): T {
  const ready = useLocaleReady(locale)
  return useMemo(() => translator(ready ? locale : 'en'), [locale, ready])
}
