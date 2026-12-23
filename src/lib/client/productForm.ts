// The product form shows what an EU label states. A product can hold more (vitamins, more portions, a
// density): editing or copying it must hand all of that back unchanged, and a number nobody touched
// must not come back rounded.
import { atwaterKcal } from '@/lib/nutrients/calc'
import type { NutrientMap } from '@/lib/nutrients/registry'
import { ALCOHOL_G_PER_ML, SODIUM_TO_SALT } from '@/lib/nutrients/units'

export type FormValues = Record<string, number | null>
type Portion = { label: string; quantity: number; unit: string }
export interface FormSource {
  basisUnit: string
  nutrients: NutrientMap
  servings?: Portion[] | null
  density?: number | null
  category?: string | null
}
interface FormOpts {
  kj: boolean
  basis: 'g' | 'ml'
}

/** `alcohol` is shown for liquids only, as the "% vol" on the bottle; every value is per 100 g or ml */
export const PRODUCT_FIELDS = ['energy', 'fat', 'saturated_fat', 'carbohydrate', 'sugars', 'fibre', 'protein', 'salt', 'alcohol'] as const
type Field = (typeof PRODUCT_FIELDS)[number]
const codeOf = (f: Field) => (f === 'salt' ? 'sodium' : f)

/** how many of the form's units one stored unit is */
function factor(f: Field, o: FormOpts): number {
  if (f === 'salt') return SODIUM_TO_SALT / 1000
  if (f === 'energy') return o.kj ? 4.184 : 1
  return f === 'alcohol' && o.basis === 'ml' ? 1 / ALCOHOL_G_PER_ML : 1
}

export function toForm(n: NutrientMap, o: FormOpts): FormValues {
  return Object.fromEntries(
    PRODUCT_FIELDS.map((f) => {
      const v = n[codeOf(f) as keyof NutrientMap]
      const p = f === 'energy' && o.kj ? 1 : f === 'alcohol' ? 10 : 100
      return [f, v === undefined ? null : Math.round(v * factor(f, o) * p) / p]
    }),
  )
}

/** The form's values as stored per 100: `serving` when they were typed for one serving of that size. */
export function fromForm(vals: FormValues, o: FormOpts & { serving?: number | null; from?: FormSource | null }): Record<string, number> {
  const before = o.from?.nutrients ?? {}
  const shown = o.from ? toForm(before, { ...o, basis: o.from.basisUnit === 'ml' ? 'ml' : 'g' }) : {}
  const out: Record<string, number> = { ...(before as Record<string, number>) }
  const sameBasis = o.from?.basisUnit === o.basis
  for (const f of PRODUCT_FIELDS) {
    const v = vals[f]
    const code = codeOf(f)
    if (v === null || v === undefined) delete out[code]
    else if (!o.serving && sameBasis && v === shown[f] && code in out) continue
    // "% vol" is a share of the drink, the same for a glass and for 100 ml
    else out[code] = (v / factor(f, o)) * (o.serving && !(f === 'alcohol' && o.basis === 'ml') ? 100 / o.serving : 1)
  }
  return out
}

/** The portions to save: the form's own one first, then the product's others, which the form does not show. */
export function keepServings(first: Portion | null, from: FormSource | null): Portion[] {
  const rest = (from?.servings ?? []).slice(1).filter((s) => s.unit === 'g' || s.unit === 'ml')
  return [...(first ? [first] : []), ...rest].slice(0, 10).map(({ label, quantity, unit }) => ({ label, quantity, unit }))
}

/** The kcal the typed macros (and alcohol) add up to, for what the form is about (100 g or one serving). */
export function macroKcal(vals: FormValues, o: FormOpts & { serving?: number | null }): number | null {
  const kcal = atwaterKcal(fromForm(vals, o))
  return kcal === null ? null : Math.round((kcal * (o.serving ?? 100)) / 100)
}
