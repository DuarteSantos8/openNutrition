'use client'
// The client side of ./index: a translator that re-renders once its language has arrived.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { hasLocale, loadLocale, lostLocale, onLocaleLoaded, translator, type T } from './index'

/** Whether `locale` is loaded; starts loading it. English (and unknown ids) are always ready. */
export function useLocaleReady(locale: string): boolean {
  const ready = useSyncExternalStore(onLocaleLoaded, () => hasLocale(locale), () => locale === 'en')
  useEffect(() => {
    void loadLocale(locale)
  }, [locale])
  return ready
}

/** Whether `locale` could not be loaded; keeps trying for as long as that is so. */
export function useLocaleLost(locale: string): boolean {
  const lost = useSyncExternalStore(onLocaleLoaded, () => lostLocale(locale), () => false)
  useEffect(() => {
    if (!lost) return
    const again = () => void loadLocale(locale)
    const every = setInterval(again, 10_000)
    window.addEventListener('online', again)
    return () => {
      clearInterval(every)
      window.removeEventListener('online', again)
    }
  }, [locale, lost])
  return lost
}

/** The translator for `locale`: English until the language has loaded, then the language. */
export function useT(locale: string): T {
  const ready = useLocaleReady(locale)
  return useMemo(() => translator(ready ? locale : 'en'), [locale, ready])
}
