import type { T } from '@/i18n'
import { api, invalidate } from '@/lib/client/api'
import type { Entry } from '@/lib/client/types'
import { errorText, toast } from './ui'

/** What logging or copying answers: the new entries, or that it waits in the queue of this device. */
export type Logged = { entry?: { id: string }; entries?: { id: string }[]; queued?: boolean }

/** Food went into the diary or out of it: the day, the lists, and the last portion the search shows. */
export const foodChanged = () => invalidate('/api/v1/diary/', '/api/v1/foods/recent', '/api/v1/foods/frequent', '/api/v1/foods?', '/api/v1/favourites', '/api/v1/analytics/')

/** After anything that puts food into the diary: a tap by accident goes away again with one tap on Undo. */
export function undoToast(answers: Logged[], text: string, t: T) {
  const ids = answers.flatMap((r) => [...(r.entry ? [r.entry] : []), ...(r.entries ?? [])]).map((e) => e.id)
  const undo = async () => {
    try {
      await Promise.all(ids.map((id) => api(`/api/v1/diary/entries/${encodeURIComponent(id)}`, { method: 'DELETE' })))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      foodChanged()
    }
  }
  toast(text, false, ids.length ? { label: t('common.undo'), run: () => void undo() } : undefined)
}

/** Undo a delete: the same food, amount, meal and day again (from the entry's own snapshot). */
export async function logAgain(e: Entry) {
  const s = e.snapshot
  await api('/api/v1/diary/entries', {
    hint: { name: e.name, nutrients: e.nutrients },
    body: {
      date: e.date,
      mealSlot: e.mealSlot,
      amount: e.amount,
      unit: e.unit,
      sourceKind: 'copy',
      estimated: e.estimated,
      note: e.note,
      ...(e.recipeId ? { recipeId: e.recipeId } : e.foodId ? { foodId: e.foodId } : { snapshot: { name: e.name, brand: e.brand, source: s.source, basisUnit: s.basisUnit, nutrients: s.nutrients, servings: s.servings, defaultServingId: s.defaultServingId, license: s.license, attribution: s.attribution } }),
    },
  })
  foodChanged()
}

/** A logged recipe becomes its ingredients. Undo puts it back where it was, in one step on the server. */
export async function splitRecipe(e: Entry, t: T) {
  const { entries } = await api<{ entries: { id: string }[] }>(`/api/v1/diary/entries/${e.id}/split`, { method: 'POST' })
  foodChanged()
  const undo = async () => {
    try {
      const { recipeId, date, mealSlot, position, amount, unit, estimated, note, savedMealId, createdAt } = e
      await api('/api/v1/diary/entries/unsplit', { body: { remove: entries.map((x) => x.id), recipeId, date, mealSlot, position, amount, unit, estimated, note, savedMealId, createdAt } })
    } catch (err) {
      toast(errorText(err, t), true)
    } finally {
      foodChanged()
    }
  }
  toast(t('recipe.splitDone', { name: e.name }), false, { label: t('common.undo'), run: () => void undo() })
}
