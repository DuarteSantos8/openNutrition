// A logged portion of a recipe turned into its ingredients, so one of them can be changed or left
// out this time. The day's nutrients add up to the same afterwards, and the recipe itself is not
// touched. Milk or cola among the ingredients does count toward the water goal from then on, as it
// does when it is logged alone: inside a recipe weighed in grams nobody could tell.
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries, foods, savedMeals, type FoodSnapshot } from '@/db/schema'
import { localName } from '@/i18n/locales'
import type { NutrientCode } from '@/lib/nutrients/registry'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { assertSlot, computeEntry, type DiaryEntry } from '../diary/service'
import { getOwnRecipe, recipeNutrition, snapshotFromRecipe } from './service'

/** Every nutrient, not only the macros: a pinch of salt more changes a day too. */
function sameFood(a: FoodSnapshot, b: FoodSnapshot): boolean {
  const codes = Object.keys({ ...a.nutrients, ...b.nutrients }) as NutrientCode[]
  return a.basisUnit === b.basisUnit && codes.every((c) => {
    const x = a.nutrients[c], y = b.nutrients[c]
    return x !== undefined && y !== undefined && Math.abs(x - y) <= Math.max(1e-6, Math.abs(y) * 0.001)
  })
}

/** 83.333 g reads as 83.3; a quarter of a pinch keeps its digits. */
const tidy = (n: number) => (n >= 10 ? Math.round(n * 10) / 10 : Number(n.toPrecision(3)))

export async function splitEntry(db: Db, user: User, id: string): Promise<DiaryEntry[]> {
  if (!z.uuid().safeParse(id).success) throw notFound('entry')
  const userId = user.id
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const mine = and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId))
    const [e] = await tx.select().from(diaryEntries).where(mine).for('update').limit(1)
    if (!e) throw notFound('entry')
    if (!e.recipeId) throw new HttpError(400, 'not_a_recipe', 'Only a logged recipe has ingredients')
    const { recipe, ingredients } = await getOwnRecipe(tx, userId, e.recipeId)
    if (!ingredients.length) throw new HttpError(409, 'recipe_changed', 'The recipe has no ingredients any more')

    // the recipe as it is now must still be the one that was eaten, or the day would change silently
    const same = sameFood(snapshotFromRecipe(recipe, ingredients), e.snapshot)
    // by weight where the recipe has one, else by portions
    const portion = e.snapshot.servings.find((s) => `serving:${s.id}` === e.unit) ?? (e.unit === 'serving' ? e.snapshot.servings[0] : undefined)
    const weight = recipeNutrition(recipe, ingredients).weightG
    const share = e.equivalentUnit === 'g' && e.equivalentQuantity ? (weight ? e.equivalentQuantity / weight : 0)
      : portion?.unit === 'serving' ? (e.amount * portion.quantity) / recipe.servings : 0
    if (!same || !share) throw new HttpError(409, 'recipe_changed', 'The recipe has changed since this was logged')

    // the diary shows a food in the person's language when the source has that name
    const ids = ingredients.flatMap((g) => (g.foodId ? [g.foodId] : []))
    const named = new Map(ids.length ? (await tx.select({ id: foods.id, names: foods.names }).from(foods).where(inArray(foods.id, ids))).map((f) => [f.id, localName(f.names, user.locale)]) : [])

    const { id: _i, createdAt, updatedAt: _u, note, ...rest } = e
    const rows = ingredients.map((g, n) => {
      const amount = tidy(g.amount * share)
      const name = (g.foodId && named.get(g.foodId)) || g.snapshot.name
      return {
        ...rest,
        foodId: g.foodId,
        recipeId: null,
        name,
        brand: g.snapshot.brand,
        amount,
        unit: g.unit,
        snapshot: { ...g.snapshot, name },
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

export const unsplitSchema = z.object({
  /** the ingredients to take back out */
  remove: z.array(z.uuid()).min(1).max(200),
  recipeId: z.uuid(),
  date: z.iso.date(),
  mealSlot: z.string().min(1).max(32),
  position: z.number().int().min(0).max(100000),
  amount: z.number().positive().max(100000),
  unit: z.string().min(1).max(64),
  estimated: z.boolean().default(false),
  note: z.string().max(500).nullish(),
  savedMealId: z.uuid().nullish(),
  createdAt: z.iso.datetime({ offset: true }),
})

/** Undo of a split: the recipe is back in its place, with its time, note and plan, and its ingredients are out. All or nothing. */
export async function unsplitEntry(db: Db, user: User, input: z.infer<typeof unsplitSchema>): Promise<DiaryEntry> {
  assertSlot(user, input.mealSlot)
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    // none left: undone already, or taken out by hand. The recipe must not come back twice
    const out = await tx.delete(diaryEntries).where(and(eq(diaryEntries.userId, user.id), inArray(diaryEntries.id, input.remove))).returning({ id: diaryEntries.id })
    if (!out.length) throw notFound('entry')
    const { recipe, ingredients } = await getOwnRecipe(tx, user.id, input.recipeId)
    const snapshot = snapshotFromRecipe(recipe, ingredients)
    const [meal] = input.savedMealId ? await tx.select({ id: savedMeals.id }).from(savedMeals).where(and(eq(savedMeals.id, input.savedMealId), eq(savedMeals.userId, user.id))) : []
    const { remove: _r, createdAt, ...rest } = input
    const [row] = await tx
      .insert(diaryEntries)
      .values({ ...rest, userId: user.id, savedMealId: meal?.id ?? null, sourceKind: 'recipe', name: snapshot.name, brand: null, snapshot, ...computeEntry(snapshot, input.amount, input.unit), createdAt: new Date(createdAt) })
      .returning()
    return row
  })
}
