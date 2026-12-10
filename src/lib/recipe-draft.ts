// A recipe from what is already in the diary: each entry that has a food behind it becomes an ingredient, in the
// amount that was eaten.
import { resolveToBasis, type NutritionBasis } from '@/lib/nutrients/calc'
import type { Entry } from '@/lib/client/types'

export interface DraftIngredient {
  foodId: string
  name: string
  brand: string | null
  basis: NutritionBasis
  amount: number
  unit: string
}

/** The person's own portion names ("u-…") travel in diary snapshots; a recipe is built from the food without them. */
const personal = (id: string) => id.startsWith('u-')

/**
 * Null for an entry that cannot be an ingredient: a quick entry or a loose imported line (no food behind it), a recipe,
 * or one still waiting to be sent. The amount is always in grams (millilitres for what is measured by volume), whatever
 * it was logged in: a portion, kilos, ounces, cups. Only a food that states no weight at all stays in its own portion.
 */
export function ingredientFromEntry(e: Entry): DraftIngredient | null {
  if (!e.foodId || e.recipeId || e.pending || e.unit === 'serving:entry') return null
  const s = e.snapshot
  const eaten: NutritionBasis = { basisUnit: s.basisUnit, nutrients: s.nutrients, flags: s.flags, density: s.density, servings: s.servings, defaultServingId: s.defaultServingId, packageQuantity: s.packageQuantity }
  const basis: NutritionBasis = { ...eaten, servings: s.servings.filter((x) => !personal(x.id)), defaultServingId: s.defaultServingId && !personal(s.defaultServingId) ? s.defaultServingId : null }
  // two decimals read well in the field, but not where they would change a tiny amount by more than 0.1 %
  const tidy = (n: number) => { const two = Math.round(n * 100) / 100; return Math.abs(two - n) <= n / 1000 ? two : Number(n.toPrecision(4)) }
  const as = (amount: number, unit: string): DraftIngredient => ({ foodId: e.foodId!, name: e.name, brand: e.brand, basis, amount: tidy(amount), unit })

  let count: number
  try {
    count = resolveToBasis(eaten, { amount: e.amount, unit: e.unit })
  } catch {
    return e.equivalentQuantity && e.equivalentUnit ? as(e.equivalentQuantity, e.equivalentUnit) : as(e.amount, e.unit)
  }
  if (s.basisUnit !== 'serving') return as(count, s.basisUnit)

  // a food counted in portions: by the weight one of its own portions states, since a recipe is saved against those
  const weighed = basis.servings?.find((x) => x.unit !== 'serving' && x.quantity > 0)
  if (weighed) return as(count * weighed.quantity, weighed.unit)
  const own = basis.servings?.[0]
  if (!own) return null
  const unit = `serving:${own.id}`
  return as(count / resolveToBasis(basis, { amount: 1, unit }), unit)
}
