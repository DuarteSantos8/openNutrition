'use client'
// A form left without saving: a message offers it back, and one tap opens the page again with
// everything that was typed. Kept in memory only, until the app is closed.
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useApp } from '@/components/AppProvider'
import { toast } from '@/components/ui'

interface Draft { path: string; resume: boolean; value: unknown }
let draft: Draft | null = null
/** How often each address was taken up again: the form starts anew with the draft, also when that page is open already. */
const resumed = new Map<string, number>()
const subs = new Set<() => void>()
const onResume = (cb: () => void) => {
  subs.add(cb)
  return () => void subs.delete(cb)
}
const bare = (path: string) => path.replace(/\/(?=\?|$)/, '')

function resumeDraft(d: Draft, push: (path: string) => void) {
  const mine = { ...d, resume: true }
  draft = mine
  resumed.set(d.path, (resumed.get(d.path) ?? 0) + 1)
  subs.forEach((f) => f())
  if (bare(window.location.pathname + window.location.search) !== bare(d.path)) push(d.path)
  // never taken up (the page did not load): it must not turn up in the form some time later
  window.setTimeout(() => {
    if (draft === mine) draft = null
  }, 15_000)
}

/** Part of the form's key, so a form taken up again starts with what `takenUp` hands it. */
export const useResumed = (path: string) => useSyncExternalStore(onResume, () => resumed.get(path) ?? 0, () => 0)

/** What was typed before, when this page was opened with "Keep editing" (for the first render). */
export const takenUp = <T,>(path: string): T | null => (draft?.resume && draft.path === path ? (draft.value as T) : null)

/**
 * `value` is what would be lost right now, null when nothing would. Back, a swipe, the phone's own
 * button, a tab: whatever leads away from it, the message offers it back.
 */
export function useUnsaved<T>(path: string, value: T | null) {
  const { t } = useApp()
  const router = useRouter()
  const leave = useRef<Draft | null>(null)
  const here = useRef(false)
  const done = useRef(false)
  // left while the answer to Save is still on its way: only a save that fails leaves something to go back to
  const saving = useRef(false)
  const late = useRef<(() => void) | null>(null)
  useEffect(() => {
    leave.current = value === null ? null : { path, resume: false, value }
  })
  useEffect(() => {
    here.current = true
    draft = null
    return () => {
      here.current = false
      window.setTimeout(() => {
        const d = leave.current
        if (here.current || done.current || !d) return
        const offer = () => toast(t('recipe.notSaved'), false, { label: t('recipe.keepEditing'), run: () => resumeDraft(d, router.push), ms: 10_000 })
        if (saving.current) late.current = offer
        else offer()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page goes away
  }, [])
  return {
    /** the page is still the one on screen */
    here: () => here.current,
    /** saved or deleted: nothing left to offer */
    done: () => void (done.current = true),
    start: () => void (saving.current = true),
    failed: () => late.current?.(),
    end: () => void (saving.current = false),
  }
}

/**
 * The same for a sheet: closed beside it, by a swipe or the back button, what was typed is offered back.
 * The form hands over what would be lost (`keep`) and starts with `start`; saving closes without `offer`.
 */
export function useSheetDraft<D>(reopen?: () => void) {
  const { t } = useApp()
  const live = useRef<D | null>(null)
  const [start, setStart] = useState<D | null>(null)
  const keep = useCallback((d: D | null) => void (live.current = d), [])
  const drop = useCallback(() => {
    live.current = null
    setStart(null)
  }, [])
  function offer() {
    const d = live.current
    live.current = null
    if (d === null || !reopen) return
    toast(t('recipe.notSaved'), false, { label: t('recipe.keepEditing'), run: () => { setStart(d); reopen() }, ms: 10_000 })
  }
  return { start, keep, drop, offer }
}

/** In the form inside: `value` is what would be lost right now, null when nothing would. */
export function useKeep<D>(value: D | null, { keep, drop }: { keep: (d: D | null) => void; drop: () => void }) {
  useEffect(() => keep(value))
  useEffect(() => drop, [drop])
}
