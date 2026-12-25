'use client'
// Saves a change to the account (PATCH /api/v1/me). A changed setting shows at once, so the next tap
// builds on it; changes go out one after the other, and what is tapped meanwhile goes in one piece.
import { useApp } from '@/components/AppProvider'
import { errorText, toast } from '@/components/ui'
import { api } from '@/lib/client/api'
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

interface Waiting { change: Change; answer: Promise<boolean>; tell: (ok: boolean) => void }
let waiting: Waiting | null = null
let running = false

/** Resolves to true once it is saved, to false when it was not (the message is already on screen then). */
export function usePatchMe() {
  const { user, setUser, t } = useApp()
  return (change: Change): Promise<boolean> => {
    if (waiting) {
      waiting.change = mergeChange(waiting.change, change)
    } else {
      let tell: (ok: boolean) => void = () => {}
      const answer = new Promise<boolean>((r) => (tell = r))
      waiting = { change, answer, tell }
    }
    const { answer } = waiting
    if (change.settings) setUser(shown(user, change))
    if (!running) {
      running = true
      void (async () => {
        // what the server has: a change that fails goes back to it
        let stored = user
        while (waiting) {
          const now: Waiting = waiting
          waiting = null
          let ok = true
          try {
            stored = (await api<{ user: User }>('/api/v1/me', { method: 'PATCH', body: now.change })).user
          } catch (e) {
            ok = false
            toast(errorText(e, t), true)
          }
          setUser(shown(stored, (waiting as Waiting | null)?.change ?? null))
          now.tell(ok)
        }
        running = false
      })()
    }
    return answer
  }
}
