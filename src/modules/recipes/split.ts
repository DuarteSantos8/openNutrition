// A logged portion of a recipe turned into its ingredients, so one of them can be changed or left
// out this time. The day adds up to the same afterwards, and the recipe itself is not touched.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries } from '@/db/schema'
import { HttpError, notFound } from '@/server/http'
import { computeEntry, type DiaryEntry } from '../diary/service'
import { getOwnRecipe, recipeNutrition, snapshotFromRecipe } from './service'

const MACROS = ['energy', 'protein', 'carbohydrate', 'fat'] as const

/** 83.333 g reads as 83.3; a quarter of a pinch keeps its digits. */
const tidy = (n: number) => (n >= 10 ? Math.round(n * 10) / 10 : Number(n.toPrecision(3)))

export async function splitEntry(db: Db, userId: string, id: string): Promise<DiaryEntry[]> {
  if (!z.uuid().safeParse(id).success) throw notFound('entry')
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const mine = and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId))
    const [e] = await tx.select().from(diaryEntries).where(mine).for('update').limit(1)
    if (!e) throw notFound('entry')
    if (!e.recipeId) throw new HttpError(400, 'not_a_recipe', 'Only a logged recipe has ingredients')
    const { recipe, ingredients } = await getOwnRecipe(tx, userId, e.recipeId)
    if (!ingredients.length) throw new HttpError(409, 'recipe_changed', 'The recipe has no ingredients any more')

    // the recipe as it is now must still be the one that was eaten, or the day would change silently
    const now = snapshotFromRecipe(recipe, ingredients)
    const same = now.basisUnit === e.snapshot.basisUnit && MACROS.every((c) => {
      const a = now.nutrients[c], b = e.snapshot.nutrients[c]
      return a === undefined || b === undefined ? a === b : Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * 0.005)
    })
    // by weight where the recipe has one, else by portions
    const portion = e.snapshot.servings.find((s) => `serving:${s.id}` === e.unit) ?? (e.unit === 'serving' ? e.snapshot.servings[0] : undefined)
    const weight = recipeNutrition(recipe, ingredients).weightG
    const share = e.equivalentUnit === 'g' && e.equivalentQuantity ? (weight ? e.equivalentQuantity / weight : 0)
      : portion?.unit === 'serving' ? (e.amount * portion.quantity) / recipe.servings : 0
    if (!same || !share) throw new HttpError(409, 'recipe_changed', 'The recipe has changed since this was logged')

    const { id: _i, createdAt, updatedAt: _u, note, ...rest } = e
    const rows = ingredients.map((g, n) => {
      const amount = tidy(g.amount * share)
      return {
        ...rest,
        foodId: g.foodId,
        recipeId: null,
        name: g.snapshot.name,
        brand: g.snapshot.brand,
        amount,
        unit: g.unit,
        snapshot: g.snapshot,
        ...computeEntry(g.snapshot, amount, g.unit),
        note: n ? null : note,
        // same place and time as the recipe had, the ingredients in their own order
        createdAt: new Date(createdAt.getTime() + n),
      }
    })
    const made = await tx.insert(diaryEntries).values(rows).returning()
    await tx.delete(diaryEntries).where(mine)
    return made
  })
}
