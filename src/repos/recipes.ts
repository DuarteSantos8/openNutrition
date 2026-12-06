// Recipes and their ingredients.
import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import type { RepoCtx } from '.'

type Tables = typeof import('@/db/schema')
type NewIngredient = Tables['recipeIngredients']['$inferInsert']
type RecipeFields = Pick<Tables['recipes']['$inferInsert'], 'name' | 'servings' | 'cookedWeightG' | 'notes'>

export function recipesRepo({ db, dialect, t }: RepoCtx) {
  const r = t.recipes
  const ri = t.recipeIngredients
  const own = (userId: string, id: string) => and(eq(r.id, id), eq(r.userId, userId))
  return {
    async create(userId: string, v: RecipeFields) {
      const [row] = await dialect.insertReturning(db, r, { userId, ...v })
      return row
    },
    async update(userId: string, id: string, v: RecipeFields) {
      const [row] = await dialect.updateReturning(db, r, { ...v, updatedAt: new Date() }, own(userId, id))
      return row
    },
    /** Replaces the recipe's ingredient list. */
    async setIngredients(recipeId: string, rows: NewIngredient[]) {
      await db.delete(ri).where(eq(ri.recipeId, recipeId))
      if (rows.length) await db.insert(ri).values(rows)
    },
    async own(userId: string, id: string) {
      const [row] = await db.select().from(r).where(own(userId, id)).limit(1)
      return row ?? null
    },
    ingredientsOf: (recipeId: string) => db.select().from(ri).where(eq(ri.recipeId, recipeId)).orderBy(asc(ri.position)),
    ofUser: (userId: string) => db.select().from(r).where(eq(r.userId, userId)).orderBy(desc(r.updatedAt)),
    ingredientsOfMany: (ids: string[]) => db.select().from(ri).where(inArray(ri.recipeId, ids)),
    async remove(userId: string, id: string) {
      await db.delete(r).where(own(userId, id))
    },
  }
}
