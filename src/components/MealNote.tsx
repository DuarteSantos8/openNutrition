'use client'
// What was eaten at one meal, jotted down when there is no time to log it, to be logged properly later.
// A reminder, not an entry: it counts toward nothing.
import { useEffect, useRef, useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { SwipeRow } from './SwipeRow'
import { Sheet, errorText, toast } from './ui'
import { api, invalidate } from '@/lib/client/api'

type T = ReturnType<typeof useApp>['t']

export async function putMealNote(date: string, meal: string, text: string, t: T) {
  try {
    await api(`/api/v1/diary/${date}/note/${meal}`, { method: 'PUT', body: { text } })
    invalidate(`/api/v1/diary/${date}`)
    return true
  } catch (e) {
    toast(errorText(e, t), true)
    return false
  }
}

/** Undo of a removed note: it comes back only where no newer one has been written since. */
export async function restoreMealNote(date: string, meal: string, text: string, t: T) {
  try {
    const day = await api<{ meals: { id: string; note?: string | null }[] }>(`/api/v1/diary/${date}`)
    if (day.meals.find((m) => m.id === meal)?.note) return
  } catch (e) {
    return toast(errorText(e, t), true)
  }
  await putMealNote(date, meal, text, t)
}

/** The note inside its meal's card: tap to change it, swipe it away once the foods are logged. */
export function MealNoteRow({ date, meal, note, onEdit }: { date: string; meal: string; note: string; onEdit: () => void }) {
  const { t } = useApp()
  async function remove() {
    if (await putMealNote(date, meal, '', t)) toast(t('common.deleted'), false, { label: t('common.undo'), run: () => void restoreMealNote(date, meal, note, t) })
  }
  return (
    <SwipeRow onDelete={() => void remove()} deleteLabel={t('common.delete')}>
      <button className="lrow tap meal-again" onClick={onEdit}>
        <span className="lrow-i" style={{ '--tint': 'var(--yellow)' } as React.CSSProperties}><Icon name="note" /></span>
        <span className="lrow-m">
          <span className="lrow-t clamp2 whitespace-pre-line">{note}</span>
          <span className="lrow-s">{t('mealNote.toLog')}</span>
        </span>
        <span className="lrow-c"><Icon name="pencil" /></span>
      </button>
    </SwipeRow>
  )
}

export function MealNoteSheet({ date, meal, onClose }: { date: string; meal: { id: string; name: string; note?: string | null } | null; onClose: () => void }) {
  const { t } = useApp()
  const note = meal?.note ?? ''
  // what has been typed; untouched, the field shows the saved note
  const [typed, setTyped] = useState<string | null>(null)
  const text = typed ?? note
  // one save at a time, or an older one could land after a newer one
  const [saving, setSaving] = useState(false)
  // which note the sheet is on now: a slow save must not close the next one
  const on = useRef('')
  const key = meal ? `${date} ${meal.id}` : ''
  useEffect(() => {
    on.current = key
  }, [key])
  const close = () => {
    setTyped(null)
    onClose()
  }
  async function save(value: string) {
    if (!meal || saving) return
    setSaving(true)
    const ok = await putMealNote(date, meal.id, value, t)
    setSaving(false)
    if (ok && on.current === key) close()
  }
  return (
    <Sheet open={!!meal} onClose={close} title={meal?.name ?? ''}>
      <textarea
        className="field mb-3 w-full"
        rows={4}
        maxLength={1000}
        value={text}
        readOnly={saving}
        onChange={(e) => setTyped(e.target.value)}
        placeholder={t('mealNote.hint')}
        aria-label={t('note.title')}
        autoFocus
      />
      <div className="flex gap-2">
        {note && <button className="btn danger" disabled={saving} onClick={() => void save('')}><Icon name="trash" /> {t('common.delete')}</button>}
        <button className="btn primary flex-1" onClick={() => void save(text)} disabled={saving || text.trim() === note}>{t('common.save')}</button>
      </div>
    </Sheet>
  )
}
