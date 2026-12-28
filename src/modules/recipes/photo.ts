// The photo of a recipe. Every way to it goes by the owner's id: somebody else's recipe is one that does not exist.
import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from '@/db'
import { recipePhotos, recipes } from '@/db/schema'
import { config } from '@/server/config'
import { notFound } from '@/server/http'
import { processMealPhoto } from '../ai/image'
import { getOwnRecipe } from './service'

const SMALL_EDGE = 256

/** Which of these recipes have a photo, and which one, without reading the pictures. */
export async function photoIds(db: Db, recipeIds: string[]): Promise<Map<string, string>> {
  const rows = await db.select({ recipeId: recipePhotos.recipeId, id: recipePhotos.id }).from(recipePhotos).where(inArray(recipePhotos.recipeId, recipeIds))
  return new Map(rows.map((r) => [r.recipeId, r.id]))
}

/** One size of the photo, or null when the asker has `known` already. */
export async function readRecipePhoto(db: Db, userId: string, recipeId: string, small: boolean, known: (id: string) => boolean) {
  await getOwnRecipe(db, userId, recipeId)
  const id = (await photoIds(db, [recipeId])).get(recipeId)
  if (!id) throw notFound('photo')
  if (known(id)) return { id, data: null }
  const [row] = await db.select({ id: recipePhotos.id, data: small ? recipePhotos.small : recipePhotos.image }).from(recipePhotos).where(eq(recipePhotos.recipeId, recipeId))
  if (!row) throw notFound('photo')
  return row
}

/** Puts a photo on a recipe, in place of the one it had. Returns the photo's id. */
export async function setRecipePhoto(db: Db, userId: string, recipeId: string, file: Buffer): Promise<string> {
  await getOwnRecipe(db, userId, recipeId)
  const max = config().MAX_UPLOAD_MB * 1048576
  const image = await processMealPhoto(file, max)
  const small = await processMealPhoto(image, max, SMALL_EDGE)
  return db.transaction(async (tx) => {
    // the recipe may have been deleted while the picture was worked on
    if (!(await touch(tx as unknown as Db, userId, recipeId))) throw notFound('recipe')
    const values = { id: crypto.randomUUID(), image, small, createdAt: new Date() }
    await tx.insert(recipePhotos).values({ recipeId, ...values }).onConflictDoUpdate({ target: recipePhotos.recipeId, set: values })
    return values.id
  })
}

export async function removeRecipePhoto(db: Db, userId: string, recipeId: string) {
  await getOwnRecipe(db, userId, recipeId)
  await db.transaction(async (tx) => {
    // the recipe first, like everybody else: the other way round two requests wait for each other
    await tx.select({ id: recipes.id }).from(recipes).where(eq(recipes.id, recipeId)).for('update')
    const gone = await tx.delete(recipePhotos).where(eq(recipePhotos.recipeId, recipeId)).returning({ id: recipePhotos.id })
    if (gone.length) await touch(tx as unknown as Db, userId, recipeId)
  })
}

/** A photo is a change of the recipe: undoing an import leaves a recipe alone that was changed since. */
async function touch(tx: Db, userId: string, recipeId: string) {
  const rows = await tx.update(recipes).set({ updatedAt: new Date() }).where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId))).returning({ id: recipes.id })
  return rows.length > 0
}

/** The copy of a recipe gets a photo of its own. Without one to copy (or somebody else's) it has none. */
export async function copyRecipePhoto(tx: Db, userId: string, from: string, to: string) {
  const [photo] = await tx
    .select({ image: recipePhotos.image, small: recipePhotos.small })
    .from(recipePhotos)
    .innerJoin(recipes, eq(recipes.id, recipePhotos.recipeId))
    .where(and(eq(recipePhotos.recipeId, from), eq(recipes.userId, userId)))
  if (photo) await tx.insert(recipePhotos).values({ recipeId: to, ...photo })
}
