'use client'
// A meal with a note: from the meal's "+" the note stays in sight on the way (NoteStrip). However food gets
// into that meal, once the person is done they are asked whether the note can go.
import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from './AppProvider'
import { defaultMeal } from './AddSheet'
import { putMealNote } from './MealNote'
import Icon from './Icon'
import { Sheet, toast } from './ui'
import { api, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { LOGGED, type Logged } from '@/lib/client/logged'
import { MealNoteContext } from '@/lib/client/mealNoteContext'
import type { Day } from '@/lib/client/types'

/** The screens one passes through from a meal's "+" to logged food. */
const FLOW = ['/add', '/scan', '/photo', '/contribute']

type Done = { date: string; meal: string; name: string; note: string }

export function MealNoteFlow({ children }: { children: ReactNode }) {
  const { t, user } = useApp()
  const pathname = usePathname()
  const sp = useSearchParams()
  const inFlow = FLOW.includes(pathname.replace(/\/$/, ''))
  // which meal is being logged; a screen on the way that does not say keeps the last one
  const [at, setAt] = useState<{ date: string; meal: string } | null>(null)
  const named = inFlow && (pathname.startsWith('/add') || (sp.has('date') && sp.has('meal')))
  const date = named ? (sp.get('date') ?? localISO()) : at?.date
  const meal = named ? (sp.get('meal') ?? defaultMeal(user.settings.mealSlots)) : at?.meal
  if (named && date && meal && (at?.date !== date || at.meal !== meal)) setAt({ date, meal })
  if (!inFlow && at) setAt(null)

  const day = useApi<Day>(inFlow && date ? `/api/v1/diary/${date}` : null)
  const note = inFlow && day.data?.date === date ? (day.data?.meals.find((m) => m.id === meal)?.note ?? null) : null

  // what has been logged and not yet asked about, by day and meal
  const added = useRef(new Map<string, { date: string; meal: string; ids: Set<string> }>())
  const [waiting, setWaiting] = useState(0)
  const [done, setDone] = useState<Done[]>([])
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
    window.addEventListener(LOGGED, onLogged)
    return () => window.removeEventListener(LOGGED, onLogged)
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
            if (!m?.note || !(x.ids.size ? m.entries.some((e) => x.ids.has(e.id)) : m.entries.length)) return
            const found = { date: x.date, meal: m.id, name: m.name, note: m.note }
            setDone((q) => [...q.filter((y) => y.date !== found.date || y.meal !== found.meal), found])
          })
          .catch(() => {})
      }
    }, 400)
    return () => window.clearInterval(timer)
  }, [looking, waiting])

  const ask = looking ? null : (done[0] ?? null)
  const next = () => setDone((q) => q.slice(1))
  async function remove(x: Done) {
    next()
    if (await putMealNote(x.date, x.meal, '', t)) toast(t('common.deleted'), false, { label: t('common.undo'), run: () => void putMealNote(x.date, x.meal, x.note, t) })
  }
  return (
    <MealNoteContext.Provider value={note}>
      {children}
      <Sheet open={!!ask} onClose={next} title={ask?.name}>
        {/* the class moves the "Logged …" toast out of the way (globals.css) */}
        <p className="note-ask mb-2">{t('mealNote.logged')}</p>
        <p className="card muted whitespace-pre-line mb-3">{ask?.note}</p>
        <div className="flex gap-2">
          <button className="btn flex-1" onClick={next}>{t('mealNote.keep')}</button>
          <button className="btn danger flex-1" onClick={() => ask && void remove(ask)}><Icon name="trash" /> {t('common.delete')}</button>
        </div>
      </Sheet>
    </MealNoteContext.Provider>
  )
}
