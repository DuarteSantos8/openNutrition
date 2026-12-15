// What is left of each daily target, from a day's totals: the same arithmetic as the Today screen
// (an empty day is a real zero), with the honesty rules of the totals kept. A nutrient that some
// entries do not state makes the remaining an upper bound (`partial`); one that no entry states
// stays unknown (null), never zero. Pure: used by the server for assistants and the like.
import type { MacroTargets } from '@/db/schema'
import type { NutrientTotals } from './nutrients/calc'

export const REMAINING_CODES = ['energy', 'protein', 'carbohydrate', 'fat', 'fibre', 'sugars', 'sodium'] as const
export type RemainingCode = (typeof REMAINING_CODES)[number]

export interface Remaining {
  target: number
  consumed: number | null
  remaining: number | null
  /** share of the target reached, whole percent */
  percent: number | null
  partial: boolean
  /** entries that do not state this nutrient */
  missingEntries: number
}

/**
 * `totals` is what counts (food, plus supplements when they count); `food` is the food entries
 * alone, which is what the gaps are measured against: a supplement can add a nutrient that the
 * food entries do not state, and that stays a gap.
 */
export function remaining(totals: NutrientTotals, targets: MacroTargets | null, food: NutrientTotals = totals): Partial<Record<RemainingCode, Remaining>> {
  const out: Partial<Record<RemainingCode, Remaining>> = {}
  if (!targets) return out
  for (const c of REMAINING_CODES) {
    const target = targets[c]
    if (target === undefined) continue
    const consumed = totals.totals[c] ?? (food.count === 0 ? 0 : null)
    const missingEntries = food.count === 0 ? 0 : food.totals[c] === undefined ? food.count : (food.missing[c] ?? 0)
    out[c] = {
      target,
      consumed,
      remaining: consumed === null ? null : target - consumed,
      percent: consumed === null || target <= 0 ? null : Math.round((consumed / target) * 100),
      partial: missingEntries > 0,
      missingEntries,
    }
  }
  return out
}
