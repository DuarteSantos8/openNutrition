// A person's own portions of a food ("my scoop", "my bowl"). They live next to the catalogue record,
// so editing one never changes the food for anybody else. In a diary entry they travel inside the
// snapshot like any other serving (id "u-<uuid>"), so old entries keep working after a delete.
import { z } from 'zod'
import type { Db } from '@/db'
import type { userServings } from '@/db/schema'
import { repos } from '@/db/store'
import type { Serving } from '@/lib/nutrients/calc'
import { HttpError } from '@/server/http'
import { getFood } from './service'

export const MAX_PER_FOOD = 10

export const userServingSchema = z.object({
  foodId: z.uuid(),
  label: z.string().trim().min(1).max(40),
  quantity: z.number().positive().max(10000),
  unit: z.enum(['g', 'ml']),
})

export interface MyServing extends Serving {
  foodId: string
}

const toServing = (r: typeof userServings.$inferSelect): MyServing => ({ id: `u-${r.id}`, foodId: r.foodId, label: r.label, quantity: r.quantity, unit: r.unit })

export async function listMyServings(db: Db, userId: string, foodId?: string): Promise<MyServing[]> {
  return (await repos(db).servings.list(userId, foodId)).map(toServing)
}

export async function addMyServing(db: Db, userId: string, input: z.infer<typeof userServingSchema>): Promise<MyServing> {
  const food = await getFood(db, userId, input.foodId) // 404 unless this person can see the food
  if (input.unit === 'ml' && food.basisUnit === 'g' && !food.density) throw new HttpError(400, 'unit_mismatch', 'This food is measured by weight')
  if (input.unit === 'g' && food.basisUnit === 'ml' && !food.density) throw new HttpError(400, 'unit_mismatch', 'This food is measured by volume')
  const n = await repos(db).servings.countFor(userId, input.foodId)
  if (n >= MAX_PER_FOOD) throw new HttpError(409, 'too_many', `At most ${MAX_PER_FOOD} portions per food`)
  // the same name again replaces the old size: "my bowl" got bigger
  const row = await repos(db).servings.put({ userId, foodId: input.foodId, label: input.label, quantity: input.quantity, unit: input.unit })
  return toServing(row)
}

export async function removeMyServing(db: Db, userId: string, id: string) {
  const uuid = id.replace(/^u-/, '')
  if (!z.uuid().safeParse(uuid).success) throw new HttpError(404, 'not_found', 'Portion not found')
  if (!(await repos(db).servings.remove(userId, uuid))) throw new HttpError(404, 'not_found', 'Portion not found')
}

/** The food's own servings plus this person's, for snapshots and unit pickers. */
export function withMyServings<T extends { servings: Serving[] }>(snapshot: T, mine: MyServing[]): T {
  if (!mine.length) return snapshot
  const own = mine.map(({ foodId: _f, ...s }) => s)
  return { ...snapshot, servings: [...snapshot.servings.filter((s) => !s.id.startsWith('u-')), ...own] }
}
