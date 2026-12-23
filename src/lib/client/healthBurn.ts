// The energy burned each day (active and resting), read from Apple Health on the iPhone app behind
// a switch of its own (Settings → App) and sent to the server, so Stats can show it next to what was
// eaten. The phone is where the numbers live; the server keeps a copy per day (energy_burned).
// Health Connect (Android) has no reader yet: there the switch is not shown.
import { api, invalidate } from './api'
import { addDays, localISO } from './format'
import { callNative, hasPlugin } from './native'
import { isHealthConnect } from './appleHealth'

const ENABLED_KEY = 'on.healthBurn'
const SYNCED_KEY = 'on.healthBurn.synced'
/** the first read goes back this far; later ones from a few days before the last (late watch syncs) */
const FIRST_DAYS = 400
const OVERLAP_DAYS = 3
/** not more often than this: the Health query is cheap, the round trip is not free */
const EVERY_MS = 10 * 60_000

export interface BurnedDay {
  date: string
  active?: number
  basal?: number
}

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export const burnedAvailable = () => hasPlugin('OnHealth') && !isHealthConnect()
export const burnedEnabled = () => burnedAvailable() && store()?.getItem(ENABLED_KEY) === '1'

/** The days a read should cover: everything from the first time, then from just before the last read. */
export function readWindow(today: string, lastSynced: string | null): { from: string; to: string } {
  const from = lastSynced && /^\d{4}-\d{2}-\d{2}$/.test(lastSynced) ? addDays(lastSynced < today ? lastSynced : today, -OVERLAP_DAYS) : addDays(today, -FIRST_DAYS)
  return { from, to: today }
}

/** What the phone read, as the server takes it: every day of the window, a day with no data as nulls. */
export function burnedPayload(from: string, to: string, days: BurnedDay[]) {
  const by = new Map(days.map((d) => [d.date, d]))
  const out: { date: string; active: number | null; basal: number | null }[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = by.get(d)
    out.push({ date: d, active: r?.active ?? null, basal: r?.basal ?? null })
  }
  return out
}

/** Turns it on: the Health dialog, then a first read. */
export async function enableBurned(): Promise<boolean> {
  const r = await callNative<{ asked: boolean }>('OnHealth', 'requestBurnedAccess')
  if (!r.asked) return false
  store()?.setItem(ENABLED_KEY, '1')
  store()?.removeItem(SYNCED_KEY)
  await syncBurned(true)
  return true
}

/** Off on this phone; what the server has stays until the account deletes it. */
export function disableBurned() {
  store()?.removeItem(ENABLED_KEY)
  store()?.removeItem(SYNCED_KEY)
}

let running: Promise<boolean> | null = null
let lastRun = 0

/** Reads the new days from Apple Health and sends them. True when something was sent. Never throws. */
export function syncBurned(force = false): Promise<boolean> {
  if (!burnedEnabled()) return Promise.resolve(false)
  if (running) return running
  if (!force && Date.now() - lastRun < EVERY_MS) return Promise.resolve(false)
  lastRun = Date.now()
  running = (async () => {
    try {
      const today = localISO()
      const { from, to } = readWindow(today, store()?.getItem(SYNCED_KEY) ?? null)
      const r = await callNative<{ days: BurnedDay[] }>('OnHealth', 'readBurned', { from, to })
      const days = burnedPayload(from, to, r.days ?? [])
      for (let i = 0; i < days.length; i += 400) {
        await api('/api/v1/energy-burned', { method: 'PUT', body: { source: 'apple_health', days: days.slice(i, i + 400) } })
      }
      store()?.setItem(SYNCED_KEY, today)
      invalidate('/api/v1/analytics/history')
      return true
    } catch {
      return false
    } finally {
      running = null
    }
  })()
  return running
}
