// Recipes: nutrition calculated from ingredients, never typed in.

import { and, asc, desc, eq, inArray, isNotNull, isNull, max } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries, recipeIngredients, recipes, type FoodSnapshot } from '@/db/schema'
import { computeRecipe, nutrientsFor, type RecipeResult } from '@/lib/nutrients/calc'
import { HttpError, notFound } from '@/server/http'
import { fetchPublicText } from '@/server/publicFetch'
import { tagsSchema } from '@/lib/tags'
import { recipeFromHtml } from '@/lib/import/recipe'
import { getFood } from '../foods/service'
import { matchLine } from '../foods/match'
import { aroundNow } from '../diary/days'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { copyRecipePhoto, photoIds } from './photo'

export type Recipe = typeof recipes.$inferSelect
export type RecipeIngredient = typeof recipeIngredients.$inferSelect

/** a big batch from an imported file can have more than sixty, and has to stay editable */
export const MAX_INGREDIENTS = 200

export const recipeSchema = z.object({
  name: z.string().trim().min(1).max(120),
  servings: z.number().positive().max(100),
  cookedWeightG: z.number().positive().max(100000).nullish(),
  notes: z.string().max(4000).nullish(),
  tags: tagsSchema.optional(),
  ingredients: z
    .array(z.object({ foodId: z.uuid(), amount: z.number().positive().max(100000), unit: z.string().min(1).max(40) }))
    .max(MAX_INGREDIENTS),
  /** ingredients (by their id, of a recipe of one's own) whose food has been deleted: they stay in with the values they had */
  keep: z.array(z.uuid()).max(MAX_INGREDIENTS).optional(),
  /** for a new recipe: the recipe of one's own whose photo it starts with (Duplicate) */
  photoFrom: z.uuid().optional(),
})

async function buildIngredients(db: Db, userId: string, recipeId: string, list: z.infer<typeof recipeSchema>['ingredients']) {
  const rows = []
  for (const [i, ing] of list.entries()) {
    const food = await getFood(db, userId, ing.foodId)
    const snapshot = snapshotFromFood(food)
    // validates the unit against this food (throws ConversionError -> 422)
    nutrientsFor(basisFromSnapshot(snapshot), { amount: ing.amount, unit: ing.unit })
    rows.push({ recipeId, position: i, foodId: food.id, amount: ing.amount, unit: ing.unit, snapshot })
  }
  return rows
}

/** The rows to put into a recipe: its foods, then what is kept of ingredients without a food. */
async function recipeRows(db: Db, userId: string, recipeId: string, input: z.infer<typeof recipeSchema>) {
  if (input.ingredients.length + (input.keep?.length ?? 0) > MAX_INGREDIENTS) throw new HttpError(400, 'invalid_input', `At most ${MAX_INGREDIENTS} ingredients per recipe`)
  const rows: (typeof recipeIngredients.$inferInsert)[] = await buildIngredients(db, userId, recipeId, input.ingredients)
  if (!input.keep?.length) return rows
  const kept = await db
    .select({ row: recipeIngredients })
    .from(recipeIngredients)
    .innerJoin(recipes, eq(recipes.id, recipeIngredients.recipeId))
    .where(and(eq(recipes.userId, userId), inArray(recipeIngredients.id, input.keep), isNull(recipeIngredients.foodId)))
    .orderBy(asc(recipeIngredients.position))
  return [...rows, ...kept.map(({ row }, i) => ({
    // the same id again: saving once more (the answer got lost, a second device) still finds it
    ...(row.recipeId === recipeId ? { id: row.id } : {}),
    recipeId, position: rows.length + i, foodId: null, amount: row.amount, unit: row.unit, snapshot: row.snapshot }))]
}

export function recipeNutrition(r: Recipe, ings: RecipeIngredient[]): RecipeResult {
  return computeRecipe(
    ings.map((i) => ({ food: basisFromSnapshot(i.snapshot), quantity: { amount: i.amount, unit: i.unit } })),
    { servings: r.servings, cookedWeightG: r.cookedWeightG },
  )
}

export async function createRecipe(db: Db, userId: string, input: z.infer<typeof recipeSchema>) {
  return db.transaction(async (tx) => insertRecipe(tx as unknown as Db, userId, input))
}

/** The recipe and its ingredients, inside a transaction the caller holds. */
export async function insertRecipe(tx: Db, userId: string, input: z.infer<typeof recipeSchema>) {
  const [r] = await tx
    .insert(recipes)
    .values({ userId, name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null, notes: input.notes ?? null, tags: input.tags ?? [] })
    .returning()
  const rows = await recipeRows(tx, userId, r.id, input)
  if (!rows.length) throw new HttpError(400, 'invalid', 'At least one ingredient')
  await tx.insert(recipeIngredients).values(rows)
  if (input.photoFrom) await copyRecipePhoto(tx, userId, input.photoFrom, r.id)
  return r
}

export async function updateRecipe(db: Db, userId: string, id: string, input: z.infer<typeof recipeSchema>) {
  await getOwnRecipe(db, userId, id)
  return db.transaction(async (tx) => {
    // notes and tags left out stay as they are (older apps do not send the notes: a link saved there got lost)
    const [r] = await tx
      .update(recipes)
      .set({ name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null, notes: input.notes, tags: input.tags, updatedAt: new Date() })
      .where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
      .returning()
    const rows = await recipeRows(tx as unknown as Db, userId, id, input)
    if (!rows.length) throw new HttpError(400, 'invalid', 'At least one ingredient')
    await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id))
    await tx.insert(recipeIngredients).values(rows)
    return r
  })
}

export async function getOwnRecipe(db: Db, userId: string, id: string): Promise<{ recipe: Recipe; ingredients: RecipeIngredient[] }> {
  if (!z.uuid().safeParse(id).success) throw notFound('recipe')
  const [recipe] = await db.select().from(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId))).limit(1)
  if (!recipe) throw notFound('recipe')
  const ingredients = await db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, id)).orderBy(asc(recipeIngredients.position))
  return { recipe, ingredients }
}

/** The recipes eaten lately, as many at most as there are recent foods: they stand in the same list. */
export async function recentRecipes(db: Db, userId: string, limit = 20) {
  const ids = await db
    .select({ id: diaryEntries.recipeId })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), isNotNull(diaryEntries.recipeId)))
    .groupBy(diaryEntries.recipeId)
    .orderBy(desc(max(diaryEntries.createdAt)))
    .limit(limit)
  return ids.length ? listRecipes(db, userId, ids.map((r) => r.id!)) : []
}

/** For lists: the ingredients by name. What each is made of comes with the recipe itself (a hundred recipes were 600 kB with it). */
export async function listRecipes(db: Db, userId: string, ids?: string[]) {
  const rs = await db.select().from(recipes).where(and(eq(recipes.userId, userId), ids && inArray(recipes.id, ids))).orderBy(desc(recipes.updatedAt))
  if (!rs.length) return []
  const ings = await db.select().from(recipeIngredients).where(inArray(recipeIngredients.recipeId, rs.map((r) => r.id)))
  // how much of each was logged last, so half a portion again is one tap
  const logged = await db
    .selectDistinctOn([diaryEntries.recipeId], { recipeId: diaryEntries.recipeId, amount: diaryEntries.amount, unit: diaryEntries.unit, mealSlot: diaryEntries.mealSlot, createdAt: diaryEntries.createdAt })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.recipeId, rs.map((r) => r.id))))
    .orderBy(diaryEntries.recipeId, desc(diaryEntries.createdAt))
  const around = await db
    .selectDistinct({ recipeId: diaryEntries.recipeId, date: diaryEntries.date })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.recipeId, rs.map((r) => r.id)), aroundNow(diaryEntries.date)))
  const photos = await photoIds(db, rs.map((r) => r.id))
  const lastOf = new Map(logged.map((l) => [l.recipeId, l]))
  return rs.map((r) => {
    const own = ings.filter((i) => i.recipeId === r.id).sort((a, b) => a.position - b.position)
    const l = lastOf.get(r.id)
    const last = l && { amount: l.amount, unit: l.unit, mealSlot: l.mealSlot }
    const { ingredients, ...dto } = recipeDto(r, own, photos.get(r.id) ?? null)
    return { ...dto, ingredients: ingredients.map(({ snapshot: _s, ...i }) => i), ...(last && canLog(r, own, last) ? { last } : {}), ...(l ? { lastAt: l.createdAt.getTime(), days: around.filter((x) => x.recipeId === r.id).map((x) => x.date) } : {}) }
  })
}

/** Grams logged while the recipe had a weight say nothing once that weight is gone. */
function canLog(r: Recipe, ings: RecipeIngredient[], q: { amount: number; unit: string }) {
  try {
    nutrientsFor(recipeNutrition(r, ings).basis, q)
    return true
  } catch {
    return false
  }
}

export async function deleteRecipe(db: Db, userId: string, id: string) {
  await getOwnRecipe(db, userId, id)
  await db.delete(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
}

/** A recipe of one's own as the API gives it. */
export async function ownRecipeDto(db: Db, userId: string, id: string) {
  const { recipe, ingredients } = await getOwnRecipe(db, userId, id)
  return recipeDto(recipe, ingredients, (await photoIds(db, [id])).get(id) ?? null)
}

function recipeDto(r: Recipe, ings: RecipeIngredient[], photoId: string | null) {
  const n = recipeNutrition(r, ings)
  return {
    ...r,
    photoId,
    ingredients: ings.map((i) => ({ id: i.id, foodId: i.foodId, amount: i.amount, unit: i.unit, name: i.snapshot.name, brand: i.snapshot.brand, snapshot: i.snapshot })),
    nutrition: { total: n.total, perServing: n.perServing, flags: n.flags, missing: n.missing, rawWeightG: n.rawWeightG, weightG: n.weightG },
  }
}

/** A recipe frozen as a loggable snapshot (per 100 g if its weight is known, else per portion). */
export function snapshotFromRecipe(r: Recipe, ings: RecipeIngredient[]): FoodSnapshot {
  const n = recipeNutrition(r, ings)
  return {
    foodId: null,
    recipeId: r.id,
    source: 'recipe',
    sourceId: r.id,
    name: r.name,
    brand: null,
    basisUnit: n.basis.basisUnit,
    nutrients: n.basis.nutrients,
    flags: n.basis.flags ?? {},
    density: null,
    servings: n.basis.servings ?? [],
    defaultServingId: n.basis.defaultServingId ?? null,
    packageQuantity: null,
    license: null,
    attribution: 'Recipe calculated from its ingredients',
    capturedFrom: r.updatedAt.toISOString(),
  }
}

// ------------------------------------------------------------- import --

/**
 * A recipe page turned into a draft: each ingredient line matched to a food from the catalogue with
 * an amount the food understands. Lines we cannot place stay in the list for the person to pick.
 * Nothing is saved here; the editor shows the draft and saves it like any recipe.
 */
export async function importRecipeFromUrl(db: Db, userId: string, url: string, locale?: string) {
  const page = await fetchPublicText(url)
  const draft = recipeFromHtml(page.text, page.url)
  if (!draft) throw new HttpError(422, 'no_recipe', 'No recipe found on that page')
  const ingredients = []
  for (const line of draft.ingredients) ingredients.push(await matchLine(db, userId, line, { locale }))
  return { name: draft.name, servings: draft.servings, url: draft.url, ingredients }
}

/** Lines out of a pasted list: bullets, numbering and headings like "For the sauce:" dropped. */
export function pastedLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-–•*·▢□☐]|\d+[.)、．）])\s*/, '').trim())
    // A single Han character is a whole ingredient (盐, 油, 糖); headings with either colon are not.
    .filter((l) => (l.length > 1 || /^[㐀-鿿豈-﫿]$/.test(l)) && l.length <= 200 && !/[：:]$/.test(l))
    .slice(0, 60)
}

/** A pasted ingredient list in, the same draft as from a link (no name, no servings). */
export async function importRecipeFromText(db: Db, userId: string, text: string, locale?: string) {
  const lines = pastedLines(text)
  if (!lines.length) throw new HttpError(422, 'no_recipe', 'No ingredients in that text')
  const ingredients = []
  for (const line of lines) ingredients.push(await matchLine(db, userId, line, { locale }))
  return { name: '', servings: null, url: null, ingredients }
}
