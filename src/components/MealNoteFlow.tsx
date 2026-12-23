'use client'
// A meal with a note: from the meal's "+" the note stays in sight on the way (NoteStrip). However food gets
// into that meal, once the person is done they are asked whether the note can go.
import { usePathname, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from './AppProvider'
import { defaultMeal } from './AddSheet'
import { putMealNote, restoreMealNote } from './MealNote'
import Icon from './Icon'
import { Sheet, toast } from './ui'
import { api, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { LOGGED, UNLOGGED, type Logged } from '@/lib/client/logged'
import { LoggingAtContext, MealNoteContext } from '@/lib/client/mealNoteContext'
import { PENDING } from '@/lib/client/outbox'
import type { Day } from '@/lib/client/types'

/** The screens one passes through from a meal's "+" to logged food. */
const FLOW = ['/add', '/scan', '/photo', '/contribute']

type Done = { date: string; meal: string; name: string; note: string; ids: string[] }

export function MealNoteFlow({ children }: { children: ReactNode }) {
  const { t, user } = useApp()
  const pathname = usePathname()
  const sp = useSearchParams()
  const inFlow = FLOW.includes(pathname.replace(/\/$/, ''))
  // which meal is being logged; a screen on the way that does not say keeps the last one
  const [at, setAt] = useState<{ date: string; meal: string } | null>(null)
  const named = inFlow && (pathname.startsWith('/add') || (sp.has('date') && sp.has('meal')))
  const urlDate = named ? (sp.get('date') ?? localISO()) : at?.date
  const urlMeal = named ? (sp.get('meal') ?? defaultMeal(user.settings.mealSlots)) : at?.meal
  if (named && urlDate && urlMeal && (at?.date !== urlDate || at.meal !== urlMeal)) setAt({ date: urlDate, meal: urlMeal })
  if (!inFlow && at) setAt(null)
  // a meal or day picked on the screen itself (the food's sheet, the photo) goes before the address
  const [claims, setClaims] = useState<{ date: string; meal: string }[]>([])
  const claim = useCallback((date: string, meal: string) => {
    const mine = { date, meal }
    setClaims((c) => [...c, mine])
    return () => setClaims((c) => c.filter((x) => x !== mine))
  }, [])
  const picked = claims.at(-1)
  const date = picked?.date ?? urlDate
  const meal = picked?.meal ?? urlMeal

  // a food sheet opened elsewhere (Foods, the tab bar's Add) says where it logs too
  const active = inFlow || !!picked
  const day = useApi<Day>(active && date ? `/api/v1/diary/${date}` : null)
  const note = active && day.data?.date === date ? (day.data?.meals.find((m) => m.id === meal)?.note ?? null) : null

  // what has been logged and not yet asked about, by day and meal
  const added = useRef(new Map<string, { date: string; meal: string; ids: Set<string> }>())
  const [waiting, setWaiting] = useState(0)
  const [done, setDone] = useState<Done[]>([])
  // additions taken back, also while their meal is being looked up
  const cancelled = useRef(new Set<string>())
  useEffect(() => {
    const onLogged = (e: Event) => {
      for (const x of (e as CustomEvent<Logged[]>).detail) {
        const key = `${x.date} ${x.meal}`
        const at = added.current.get(key) ?? { date: x.date, meal: x.meal, ids: new Set<string>() }
        if (x.id) at.ids.add(x.id)
        added.current.set(key, at)
      }
      setWaiting((n) => n + 1)
    }
    // an addition taken back (Undo) asks nothing, also when the question is already up
    const onUnlogged = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      cancelled.current.add(id)
      for (const [key, x] of added.current) if (x.ids.delete(id) && !x.ids.size) added.current.delete(key)
      setDone((q) => q.flatMap((x) => (!x.ids.includes(id) ? [x] : x.ids.length > 1 ? [{ ...x, ids: x.ids.filter((y) => y !== id) }] : [])))
    }
    window.addEventListener(LOGGED, onLogged)
    window.addEventListener(UNLOGGED, onUnlogged)
    return () => {
      window.removeEventListener(LOGGED, onLogged)
      window.removeEventListener(UNLOGGED, onUnlogged)
    }
  }, [])
  // ask once the person is done: off the screens where food is looked for, and with no sheet open
  const looking = inFlow || pathname.startsWith('/foods')
  useEffect(() => {
    if (looking || !waiting) return
    const timer = window.setInterval(() => {
      if (document.querySelector('.sheet[role=dialog]')) return
      window.clearInterval(timer)
      const batch = [...added.current.values()]
      added.current = new Map()
      for (const x of batch) {
        // no answer (offline, signed out): the note simply stays
        api<Day>(`/api/v1/diary/${x.date}`)
          .then((now) => {
            const m = now.meals.find((y) => y.id === x.meal)
            // an addition taken back with Undo asks nothing
            const ids = [...x.ids].filter((id) => !cancelled.current.has(id))
            if (!m?.note || (x.ids.size && !ids.length)) return
            // an id from the offline queue is not the server's: then any entry in the meal counts
            const known = ids.length > 0 && !ids.some((id) => id.startsWith(PENDING))
            if (!(known ? m.entries.some((e) => ids.includes(e.id)) : m.entries.length)) return
            const found = { date: x.date, meal: m.id, name: m.name, note: m.note, ids }
            setDone((q) => [...q.filter((y) => y.date !== found.date || y.meal !== found.meal), found])
          })
          .catch(() => {})
      }
    }, 400)
    return () => window.clearInterval(timer)
  }, [looking, waiting])

  const ask = looking ? null : (done[0] ?? null)
  // an answer belongs to the question it was given to, whatever the queue holds by then
  const same = (x: Done) => (y: Done) => y.date === x.date && y.meal === x.meal
  const drop = (x: Done) => setDone((q) => q.filter((y) => !same(x)(y)))
  const [removing, setRemoving] = useState(false)
  async function remove(x: Done) {
    setRemoving(true)
    try {
      // changed meanwhile (another device or tab): ask again, about the note as it is now
      const now = await api<Day>(`/api/v1/diary/${x.date}`).catch(() => null)
      const note = now?.meals.find((m) => m.id === x.meal)?.note
      if (now && note && note !== x.note) return setDone((q) => q.map((y) => (same(x)(y) ? { ...y, note } : y)))
      drop(x)
      if (await putMealNote(x.date, x.meal, '', t)) toast(t('common.deleted'), false, { label: t('common.undo'), run: () => void restoreMealNote(x.date, x.meal, x.note, t) })
    } finally {
      setRemoving(false)
    }
  }
  return (
    <LoggingAtContext.Provider value={claim}>
    <MealNoteContext.Provider value={note}>
      {children}
      <Sheet open={!!ask} onClose={() => ask && drop(ask)} title={ask?.name}>
        {/* the class moves the "Logged …" toast out of the way (globals.css) */}
        <p className="note-ask mb-2">{t('mealNote.logged')}</p>
        <p className="card muted whitespace-pre-line mb-3">{ask?.note}</p>
        <div className="flex gap-2">
          <button className="btn flex-1" disabled={removing} onClick={() => ask && drop(ask)}>{t('mealNote.keep')}</button>
          <button className="btn danger flex-1" disabled={removing} onClick={() => ask && void remove(ask)}><Icon name="trash" /> {t('common.delete')}</button>
        </div>
      </Sheet>
    </MealNoteContext.Provider>
    </LoggingAtContext.Provider>
  )
}
