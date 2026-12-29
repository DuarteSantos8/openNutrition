import type { NutrientCode, NutrientMap } from './nutrients/registry'

export interface HistoryTotals {
  food: NutrientMap
  supplements: NutrientMap
  combined?: NutrientMap
}

// Older offline history responses only have the two source maps. The server already
// excluded intakes that do not count toward totals from the supplements map.
export function historyTotals({ food, supplements, combined }: HistoryTotals): NutrientMap {
  if (combined) return combined
  const out = { ...food }
  for (const [code, value] of Object.entries(supplements)) {
    const c = code as NutrientCode
    out[c] = (out[c] ?? 0) + value
  }
  return out
}
