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
        const offer = () => toast(t('recipe.notSaved'), false, { label: t('recipe.keepEditing'), run: () => resumeDraft(d, router.push), ms: 10_000, waits: true })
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

/** Which form came first: an older one never clears away what a newer one offers. */
let tick = 0
/**
 * What a sheet offers back. `id` is the thing it is about (an entry, a plan), null for something new; `born`
 * is the form it was typed in. The message waits while a sheet is open, see Toaster.
 */
interface Offer { id: string | null; owner: unknown; born: number; value?: unknown; toast: number }
let offers: Offer[] = []
const drop = (which: (o: Offer) => boolean) => {
  const out = offers.filter(which)
  offers = offers.filter((o) => !out.includes(o))
  out.forEach((o) => dismissToast(o.toast))
}
/** Deleted, or saved some other way: nothing is left to go back to. `born`: only what is no newer than that form. */
export const forgetDrafts = (id: string, born = Infinity) => drop((o) => o.id === id && o.born <= born)

/** One message per thing: a newer form about the same replaces the older, never the other way round. */
export function offerBack(o: Omit<Offer, 'toast'>, text: string, label: string, run: () => void) {
  if (o.id !== null) {
    const same = offers.filter((x) => x.id === o.id && x.owner === o.owner)
    if (same.some((x) => x.born > o.born)) return
    drop((x) => same.includes(x))
  }
  const mine: Offer = { ...o, toast: 0 }
  mine.toast = toast(text, false, { label, ms: 10_000, waits: true, run: () => {
    offers = offers.filter((x) => x !== mine)
    run()
  } })
  offers.push(mine)
}
export const formBorn = () => ++tick
/** "Rice · Not saved yet": with more than one thing open it has to say which. */
export const unsavedText = (name: string | undefined, text: string) => {
  const n = name?.trim().replace(/\s+/g, ' ')
  return n ? `${n.length > 28 ? n.slice(0, 27).trimEnd() + '…' : n} · ${text}` : text
}

interface Sheeted<D> { id: string | null; name?: string; value: D; job: Job<D> }
/** `late`: closed while its save was still on the way; what to offer if that save fails */
interface Job<D> { born: number; saving: D | true | null; late: ((d?: D) => void) | null }

/**
 * The same for a sheet: closed beside it, by a swipe or Android's back button, what was typed is offered back.
 * The form inside hands over what would be lost (`useKeep`) and starts with `start`; `again` belongs into
 * its key. The offer goes away once that very thing was saved or deleted, and with the page.
 */
export function useSheetDraft<D>(reopen?: () => void) {
  const { t } = useApp()
  const live = useRef<Sheeted<D> | null>(null)
  const here = useRef(false)
  const [owner] = useState(() => ({}))
  const [start, setStart] = useState<D | null>(null)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      drop((o) => o.owner === owner)
    }
  }, [owner])
  const keep = useCallback((d: Sheeted<D> | null) => void (live.current = d), [])
  const gone = useCallback((job: Job<D>) => {
    // the next form may have moved in already
    if (live.current?.job === job) live.current = null
    setStart(null)
  }, [])
  /** saved: what an older form had left over about the same is out of date, or was typed once more */
  const saved = useCallback((id: string | null, job: Job<D>) => {
    const text = JSON.stringify(job.saving)
    drop((o) => o.owner === owner && o.id === id && o.born < job.born && (id !== null || JSON.stringify(o.value) === text))
  }, [owner])
  function offer() {
    const d = live.current
    live.current = null
    if (!d || !reopen) return
    const show = (value: D = d.value) => {
      if (!here.current) return
      offerBack({ id: d.id, owner, born: d.job.born, value }, unsavedText(d.name, t('recipe.notSaved')), t('recipe.keepEditing'), () => {
        setStart(value)
        setAgain((n) => n + 1)
        reopen()
      })
    }
    if (d.job.saving) d.job.late = show
    else show()
  }
  return { start, again, keep, gone, saved, offer }
}
export type SheetDraft<D> = ReturnType<typeof useSheetDraft<D>>

/** In the form inside: `value` is what would be lost right now, null when nothing would; `id` null for something new. */
export function useKeep<D>(id: string | null, name: string | undefined, value: D | null, { keep, gone, saved }: SheetDraft<D>) {
  const job = useRef<Job<D>>({ born: 0, saving: null, late: null })
  const now = useRef(value)
  const here = useRef(false)
  useEffect(() => {
    now.current = value
    keep(value === null ? null : { id, name, value, job: job.current })
  })
  useEffect(() => {
    here.current = true
    const mine = job.current
    mine.born ||= formBorn()
    return () => {
      here.current = false
      // a moment later: the development build takes every form out and in again once
      window.setTimeout(() => {
        if (!here.current) gone(mine)
      })
    }
  }, [gone])
  const end = () => void Object.assign(job.current, { saving: null, late: null })
  return {
    /** the form is still the one on screen: a save that took long must not close the next one */
    here: () => here.current,
    start: () => void (job.current.saving = now.current ?? true),
    saved: () => {
      saved(id, job.current)
      end()
    },
    /** `left`: what is still not saved, when a part of it was */
    failed: (left?: D) => {
      const { late } = job.current
      end()
      late?.(left)
    },
  }
}
