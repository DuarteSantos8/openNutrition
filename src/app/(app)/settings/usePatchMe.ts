'use client'
// Saves a change to the account (PATCH /api/v1/me). A changed setting shows at once, so the next tap
// builds on it; changes go out one after the other, and what is tapped meanwhile goes in one piece.
import { useApp } from '@/components/AppProvider'
import { errorText, toast } from '@/components/ui'
import { api, ApiError } from '@/lib/client/api'
import { IS_LOCAL } from '@/lib/client/local'
import { apiFetch } from '@/lib/client/transport'
import type { User } from '@/lib/client/types'

type Change = Record<string, unknown> & { settings?: Record<string, unknown> }

/** The way the server puts them together: each setting whole, only fasting keeps what was not sent. */
export function mergeChange(a: Change, b: Change): Change {
  const out: Change = { ...a, ...b }
  if (!a.settings || !b.settings) return out
  out.settings = { ...a.settings, ...b.settings }
  const [was, now] = [a.settings.fasting, b.settings.fasting]
  if (was && now) out.settings.fasting = { ...was, ...now }
  return out
}
const shown = (u: User, c: Change | null): User => (c?.settings ? { ...u, settings: mergeChange({ settings: { ...u.settings } }, { settings: c.settings }).settings as unknown as User['settings'] } : u)

/** A server that does not answer must not hold back every later tap; the database on the phone may take its time. */
const TIMEOUT_MS = IS_LOCAL ? undefined : 15_000
interface Part { change: Change; tell: (ok: boolean) => void }
let waiting: Part[] = []
let running: Promise<void> | null = null
const all = (parts: Part[]): Change | null => parts.reduce<Change | null>((a, p) => (a ? mergeChange(a, p.change) : p.change), null)

/** Everything tapped so far is saved (or was refused). */
export const settingsSaved = () => running ?? Promise.resolve()

// the page goes away while a change waits for the one before it: it still goes out
if (typeof window !== 'undefined' && !IS_LOCAL)
  window.addEventListener('pagehide', () => {
    const change = all(waiting)
    if (change) void apiFetch('/api/v1/me', { method: 'PATCH', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', keepalive: true, body: JSON.stringify(change) }).catch(() => {})
  })

/** Resolves to true once it is saved, to false when it was not (the message is already on screen then). */
export function usePatchMe() {
  const { user, setUser, t } = useApp()
  const send = async (change: Change) => (await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body: change, timeout: TIMEOUT_MS, keepalive: !IS_LOCAL && JSON.stringify(change).length < 15_000 })).user
  /** what the server has: a change that fails goes back to it */
  const run = async (stored: User) => {
    while (waiting.length) {
      let parts = waiting
      waiting = []
      while (parts.length) {
        let now = parts
        parts = []
        let ok = true
        try {
          stored = await send(all(now)!)
        } catch (e) {
          // one of several was refused: the others are fine, so each goes on its own
          if (now.length > 1 && e instanceof ApiError && e.status >= 400 && e.status < 500) {
            parts = now.slice(1)
            now = now.slice(0, 1)
            try {
              stored = await send(now[0].change)
            } catch (e1) {
              ok = false
              toast(errorText(e1, t), true)
            }
          } else {
            ok = false
            toast(errorText(e, t), true)
          }
        }
        setUser(shown(stored, all([...parts, ...waiting])))
        now.forEach((p) => p.tell(ok))
      }
    }
    // right here: whoever was just told may already have the next change
    running = null
  }
  return (change: Change): Promise<boolean> => {
    const answer = new Promise<boolean>((tell) => waiting.push({ change, tell }))
    if (change.settings) setUser(shown(user, change))
    running ??= run(user)
    return answer
  }
}
