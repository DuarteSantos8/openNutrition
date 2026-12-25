import type { T } from '@/i18n'
import { api, invalidate } from '@/lib/client/api'
import { forgetDrafts } from '@/lib/client/unsaved'
import type { Entry } from '@/lib/client/types'
import { errorText, toast } from './ui'

/** What logging or copying answers: the new entries, or that it waits in the queue of this device. */
export type Logged = { entry?: { id: string; recipeId?: string | null }; entries?: { id: string }[]; queued?: boolean }

/** Food went into the diary or out of it: the day, the lists, and the last portion the search shows. */
export const foodChanged = () => invalidate('/api/v1/diary/', '/api/v1/foods/recent', '/api/v1/foods/frequent', '/api/v1/foods?', '/api/v1/favourites', '/api/v1/recipes', '/api/v1/analytics/')

/** After anything that puts food into the diary: a tap by accident goes away again with one tap on Undo. */
export function undoToast(answers: Logged[], text: string, t: T) {
  const ids = answers.flatMap((r) => [...(r.entry ? [r.entry] : []), ...(r.entries ?? [])]).map((e) => e.id)
  const recipe = answers.some((r) => r.entry?.recipeId)
  const undo = async () => {
    try {
      await Promise.all(ids.map((id) => api(`/api/v1/diary/entries/${encodeURIComponent(id)}`, { method: 'DELETE' })))
      ids.forEach((id) => forgetDrafts(id))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      foodChanged()
      if (recipe) invalidate('/api/v1/recipes')
    }
  }
  toast(text, false, ids.length ? { label: t('common.undo'), run: () => void undo() } : undefined)
}

/** Undo a delete: the entry comes back as it was, in its place and with its time, numbers and plan (`was`; an older server reads the rest). */
export function againBody(e: Entry) {
  const s = e.snapshot
  // for an older server only, which is stricter about lengths than an import was
  const rest = { name: e.name.slice(0, 200), brand: e.brand?.slice(0, 120), source: s.source, basisUnit: s.basisUnit, nutrients: s.nutrients, servings: s.servings.slice(0, 20).map((x) => ({ ...x, label: x.label.slice(0, 80) })), defaultServingId: s.defaultServingId, license: s.license, attribution: s.attribution }
  return {
    date: e.date,
    mealSlot: e.mealSlot,
    amount: e.amount,
    unit: e.unit,
    // no longer part of an import: undoing that one leaves it alone
    sourceKind: e.sourceKind === 'import' ? 'copy' : e.sourceKind,
    aiAnalysisId: e.aiAnalysisId,
    estimated: e.estimated,
    note: e.note?.slice(0, 500),
    was: { position: e.position, createdAt: e.createdAt, savedMealId: e.savedMealId, name: e.name, brand: e.brand, note: e.note, nutrients: e.nutrients, nutrientFlags: e.nutrientFlags, equivalentQuantity: e.equivalentQuantity, equivalentUnit: e.equivalentUnit, snapshot: s },
    ...(e.recipeId ? { recipeId: e.recipeId } : e.foodId ? { foodId: e.foodId } : { snapshot: rest }),
  }
}
export async function logAgain(e: Entry) {
  await api('/api/v1/diary/entries', { hint: { name: e.name, nutrients: e.nutrients }, body: againBody(e) })
  foodChanged()
}

/** A logged recipe becomes its ingredients. Undo puts it back where it was, in one step on the server. */
export async function splitRecipe(e: Entry, t: T) {
  const { entries } = await api<{ entries: { id: string }[] }>(`/api/v1/diary/entries/${e.id}/split`, { method: 'POST' })
  forgetDrafts(e.id)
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
