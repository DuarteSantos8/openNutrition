'use client'
// The energy the macros typed so far add up to, under the energy field: a tap takes it.
import { atwaterKcal } from '@/lib/nutrients/calc'

/** kcal from what has been typed (grams), a macro still empty counting as nothing; null with nothing typed. */
export function suggestedKcal(n: { protein?: number | null; carbohydrate?: number | null; fat?: number | null; fibre?: number | null; alcohol?: number | null }): number | null {
  if (Object.values(n).every((v) => v === null || v === undefined)) return null
  const k = atwaterKcal({ protein: n.protein ?? 0, carbohydrate: n.carbohydrate ?? 0, fat: n.fat ?? 0, fibre: n.fibre ?? 0, alcohol: n.alcohol ?? 0 })
  return k === null ? null : Math.round(k)
}

export function EnergySuggestion({ text, onUse }: { text: string; onUse: () => void }) {
  return (
    <button type="button" className="small text-acc-ink hit mt-1 text-start" onClick={onUse}>
      {text}
    </button>
  )
}
