// openGym on the same phone, no server (modules/integration/phoneLink.ts, docs/integration-opengym.md).
// Only in the on-phone app: both apps hand each other a small JSON file through the SisterLink plugin.
// This side publishes its last 90 days (summary.v1) and imports openGym's state, when the app goes to
// the background, when it comes back, and when the switch is turned on.
import { api, invalidate } from './api'
import { callNative, hasPlugin } from './native'

const KEY = 'on-phone-link'

export interface LinkStatus {
  supported: boolean
  installed: boolean
  trusted: boolean
  sharing: boolean
}

export const phoneLinkAvailable = () => hasPlugin('SisterLink')

export function phoneLinkOn(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export async function phoneLinkStatus(): Promise<LinkStatus> {
  return callNative<LinkStatus>('SisterLink', 'status')
}

/** This app's file for openGym. */
export async function publishToOpenGym(): Promise<void> {
  const envelope = await api<unknown>('/api/v1/integration/opengym/phone/summary')
  await callNative('SisterLink', 'publish', { json: JSON.stringify(envelope) })
}

/** openGym's file, imported like a server sync. False when openGym has nothing to hand over (yet). */
export async function pullFromOpenGym(): Promise<boolean> {
  const r = await callNative<{ json: string | null }>('SisterLink', 'read')
  if (!r.json) return false
  let body: unknown
  try {
    body = JSON.parse(r.json)
  } catch {
    return false
  }
  await api('/api/v1/integration/opengym/phone', { method: 'POST', body })
  invalidate('/api/v1/body-weights', '/api/v1/integration/', '/api/v1/analytics/', '/api/v1/me/progress')
  return true
}

export async function enablePhoneLink(): Promise<boolean> {
  localStorage.setItem(KEY, '1')
  await publishToOpenGym()
  return pullFromOpenGym()
}

/** Off: this app's file goes, and so do the link and what came from openGym. */
export async function disablePhoneLink(): Promise<void> {
  localStorage.removeItem(KEY)
  await callNative('SisterLink', 'clear').catch(() => {})
  await api('/api/v1/integration/opengym/phone', { method: 'DELETE' })
  invalidate('/api/v1/body-weights', '/api/v1/integration/', '/api/v1/analytics/', '/api/v1/me/progress')
}

let installed = false
let busy = false
/** While the switch is on: publish when the app goes to the background, pull and publish when it comes back. */
export function installPhoneLinkSync(): void {
  if (installed || typeof document === 'undefined' || !phoneLinkAvailable()) return
  installed = true
  const run = async (pull: boolean) => {
    if (busy || !phoneLinkOn()) return
    busy = true
    try {
      if (pull) await pullFromOpenGym()
      await publishToOpenGym()
    } catch {
      // the next turn tries again; nothing here may disturb the page
    } finally {
      busy = false
    }
  }
  document.addEventListener('visibilitychange', () => void run(document.visibilityState === 'visible'))
  void run(true)
}
