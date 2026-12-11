// Fits the AI's gram estimates to a weighed total for the whole meal.

export interface Part {
  amount: number | null
  /** the AI's estimate in grams */
  estimatedGrams?: number | null
  /** an amount the user entered */
  entered?: boolean
  match: { basisUnit: string } | null
}

const scalable = (p: Part) => !p.entered && !!p.estimatedGrams && p.match?.basisUnit !== 'serving'

/** Grams that stay as they are: amounts the user entered or added, and servings at the AI's estimate. */
function keptGrams(parts: Part[]) {
  return parts.reduce((a, p) => {
    if (scalable(p)) return a
    if (p.match?.basisUnit === 'serving') return a + (p.estimatedGrams ?? 0) * (p.amount ?? 0)
    return a + (p.amount ?? 0)
  }, 0)
}

/** True when the amounts that stay as they are already weigh more than the total. */
export function overTotal(parts: Part[], total: number | null) {
  return !!total && keptGrams(parts) > total
}

/**
 * Scales the AI's grams of the other items so the meal adds up to `total`, or sets them back to
 * the AI's grams without a total. With nothing left of the total they go to 0 g.
 */
export function scaled<T extends Part>(parts: T[], total: number | null): T[] {
  if (!total) return parts.map((p) => (scalable(p) ? { ...p, amount: p.estimatedGrams! } : p))
  const estimated = parts.reduce((a, p) => a + (scalable(p) ? p.estimatedGrams! : 0), 0)
  const left = total - keptGrams(parts)
  if (!estimated || left < 0) return parts
  const factor = left / estimated
  return parts.map((p) => (scalable(p) ? { ...p, amount: left ? Math.max(1, Math.round(p.estimatedGrams! * factor)) : 0 } : p))
}
