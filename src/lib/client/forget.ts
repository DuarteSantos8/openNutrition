'use client'
import { dropCache } from './api'

/**
 * Signing in or out: the next person on this phone must not see the last account's days, also not
 * without a connection. Signing out drops the kept screens as well.
 */
export async function forgetAccount(screens = false): Promise<void> {
  dropCache()
  try {
    if (screens) (await navigator.serviceWorker?.getRegistration())?.active?.postMessage({ type: 'forget' })
    for (const k of await caches.keys()) if (k.endsWith('-api')) await caches.delete(k)
  } catch {
    // no worker or no cache API: nothing cached to forget
  }
}
