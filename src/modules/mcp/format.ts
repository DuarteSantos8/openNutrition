// Numbers as assistants get them: field names carry their unit (energy_kcal, protein_g, sodium_mg),
// rounded sensibly, and a nutrient nobody knows stays absent (never 0).
import { NUTRIENT_BY_CODE, NUTRIENT_CODES, type NutrientCode, type NutrientMap } from '@/lib/nutrients/registry'

export const MAIN_CODES: NutrientCode[] = ['energy', 'protein', 'carbohydrate', 'fat', 'fibre', 'sugars', 'saturated_fat', 'sodium', 'alcohol']

const unitSuffix = (u: string) => (u === 'µg' ? 'ug' : u)
export const fieldName = (code: NutrientCode) => `${code}_${unitSuffix(NUTRIENT_BY_CODE[code].unit)}`

export function round(code: NutrientCode, v: number): number {
  const u = NUTRIENT_BY_CODE[code].unit
  if (u === 'kcal') return Math.round(v)
  if (u === 'mg') return v >= 10 ? Math.round(v) : Math.round(v * 10) / 10
  return Math.round(v * 10) / 10
}

/** { energy_kcal: 612, protein_g: 45.2, ... } for the codes given (main ones by default). */
export function formatNutrients(map: NutrientMap, codes: readonly NutrientCode[] = MAIN_CODES): Record<string, number> {
  const out: Record<string, number> = {}
  for (const c of codes) {
    const v = map[c]
    if (v !== undefined) out[fieldName(c)] = round(c, v)
  }
  return out
}

export const allNutrients = (map: NutrientMap) => formatNutrients(map, NUTRIENT_CODES)

/** Input side: { energy_kcal: 600, protein_g: 45 } back to { energy: 600, protein: 45 }. */
export const NUTRIENT_FIELDS: Record<string, NutrientCode> = Object.fromEntries(NUTRIENT_CODES.map((c) => [fieldName(c), c]))
