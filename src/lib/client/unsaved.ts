'use client'
// A form left without saving: a message offers it back, and one tap opens the page again with
// everything that was typed. Kept in memory only, until the app is closed.
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useApp } from '@/components/AppProvider'
import { dismissToast, toast } from '@/components/ui'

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

/** One form in a sheet: `id` says what it is about, so an offer for one entry never touches another. */
interface Sheeted<D> { id: string; value: D; job: Job<D> }
/** `late`: closed while its save was still on the way; what to offer if that save fails */
interface Job<D> { saving: boolean; late: ((d?: D) => void) | null }

/**
 * The same for a sheet: closed beside it, by a swipe or the back button, what was typed is offered back.
 * The form inside hands over what would be lost (`useKeep`) and starts with `start`; `again` belongs into
 * its key. The offer goes away once that very thing was saved or deleted, and with the page.
 */
export function useSheetDraft<D>(reopen?: () => void) {
  const { t } = useApp()
  const live = useRef<Sheeted<D> | null>(null)
  const offered = useRef<{ id: string; toast: number } | null>(null)
  const closing = useRef(false)
  const here = useRef(false)
  const [start, setStart] = useState<D | null>(null)
  const [again, setAgain] = useState(0)
  const forget = useCallback((id?: string) => {
    if (!offered.current || (id !== undefined && offered.current.id !== id)) return
    dismissToast(offered.current.toast)
    offered.current = null
  }, [])
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      forget()
    }
  }, [forget])
  const keep = useCallback((d: Sheeted<D> | null) => void (live.current = d), [])
  /** the form is gone: by `offer`, or because its thing was saved, deleted or corrected elsewhere */
  const gone = useCallback((id: string, job: Job<D>) => {
    if (!closing.current) forget(id)
    closing.current = false
    // the next form may have moved in already
    if (live.current?.job === job) live.current = null
    setStart(null)
  }, [forget])
  function offer() {
    const d = live.current
    closing.current = true
    live.current = null
    if (!d || !reopen) return
    const show = (value: D = d.value) => {
      if (!here.current) return
      forget()
      const run = () => {
        offered.current = null
        setStart(value)
        setAgain((n) => n + 1)
        reopen()
      }
      offered.current = { id: d.id, toast: toast(t('recipe.notSaved'), false, { label: t('recipe.keepEditing'), run, ms: 10_000 }) }
    }
    if (d.job.saving) d.job.late = show
    else show()
  }
  return { start, again, keep, gone, forget, offer }
}
export type SheetDraft<D> = ReturnType<typeof useSheetDraft<D>>

/** In the form inside: `value` is what would be lost right now, null when nothing would. */
export function useKeep<D>(id: string, value: D | null, { keep, gone, forget }: SheetDraft<D>) {
  const job = useRef<Job<D>>({ saving: false, late: null })
  const here = useRef(false)
  useEffect(() => keep(value === null ? null : { id, value, job: job.current }))
  useEffect(() => {
    here.current = true
    const mine = job.current
    return () => {
      here.current = false
      // a moment later: the development build takes every form out and in again once
      window.setTimeout(() => {
        if (!here.current) gone(id, mine)
      })
    }
  }, [gone, id])
  return {
    /** the form is still the one on screen: a save that took long must not close the next one */
    here: () => here.current,
    start: () => void (job.current.saving = true),
    saved: () => {
      Object.assign(job.current, { saving: false, late: null })
      forget(id)
    },
    /** `left`: what is still not saved, when a part of it was */
    failed: (left?: D) => {
      const { late } = job.current
      Object.assign(job.current, { saving: false, late: null })
      late?.(left)
    },
  }
}
