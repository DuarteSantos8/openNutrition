'use client'
// A version for the stack the reminders are built from. A write that can change it bumps the
// version, so a stack fetch that started earlier can tell its answer is stale and be dropped.
let revision = 0
const subs = new Set<() => void>()

export const getStackRevision = () => revision

export function subscribeStackRevision(cb: () => void) {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}

/** A write to the stack, or to a supplement it names, makes earlier stack answers stale. */
export function noteStackMutation(method: string, path: string) {
  if (method === 'GET') return
  if (!/^\/api\/v1\/(stack|supplements)(\/|$)/.test(path)) return
  revision++
  subs.forEach((f) => f())
}
