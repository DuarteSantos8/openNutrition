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

/** What the numbers on screen are about. `serving`: they are for one serving of that size, else for 100. */
export interface View extends FormOpts {
  serving?: number | null
}

/** "% vol" is a share of the drink, the same for a glass and for 100 ml */
const isShare = (f: Field, basis: 'g' | 'ml') => f === 'alcohol' && basis === 'ml'
/** How many of what the form shows one stored unit per 100 is. */
const shows = (f: Field, v: View) => factor(f, v) * (v.serving && !isShare(f, v.basis) ? v.serving / 100 : 1)

export function toForm(n: NutrientMap, o: View): FormValues {
  return Object.fromEntries(
    PRODUCT_FIELDS.map((f) => {
      const v = n[codeOf(f) as keyof NutrientMap]
      // for one serving of 10 g a tenth more matters: one digit more than for 100
      const p = f === 'energy' && o.kj ? 1 : f === 'alcohol' ? 10 : o.serving ? 1000 : 100
      return [f, v === undefined ? null : Math.round(v * shows(f, o) * p) / p]
    }),
  )
}

/**
 * The form after a switch between 100 and one serving, or between g and ml. A number nobody touched is
 * shown anew from the product itself, so switching there and back changes nothing; a typed one is converted.
 */
export function reshow(vals: FormValues, was: View, now: View, from?: FormSource | null): FormValues {
  const before = from ? toForm(from.nutrients, was) : {}
  const after = from ? toForm(from.nutrients, now) : {}
  return Object.fromEntries(
    Object.entries(vals).map(([key, v]) => {
      const f = key as Field
      const k = shows(f, now) / shows(f, was)
      if (v === null || k === 1) return [key, v]
      const p = f === 'alcohol' ? 10 : now.serving ? 1000 : 100
      return [key, from && v === before[f] ? after[f] : Math.round(v * k * p) / p]
    }),
  )
}

/** The form's values as stored per 100: `serving` when they were typed for one serving of that size. */
export function fromForm(vals: FormValues, o: View & { from?: FormSource | null }): Record<string, number> {
  const before = o.from?.nutrients ?? {}
  // what the form showed before anybody typed: such a number is stored as it was, not rounded
  const shown: FormValues = o.from ? toForm(before, o) : {}
  const out: Record<string, number> = { ...(before as Record<string, number>) }
  for (const f of PRODUCT_FIELDS) {
    const v = vals[f]
    const code = codeOf(f)
    if (v === null || v === undefined) delete out[code]
    else if (code in out && v === shown[f]) continue
    else out[code] = v / shows(f, o)
  }
  return out
}

/**
 * The portions to save: the form's own one first, then the product's others, which the form does not show.
 * A product now measured in the other unit has its portions in that unit too, unless its density converts them.
 */
export function keepServings(first: Portion | null, from: FormSource | null, basis: 'g' | 'ml'): Portion[] {
  const moved = !!from && from.basisUnit !== basis && !from.density
  const rest = (from?.servings ?? []).slice(1).filter((s) => s.unit === 'g' || s.unit === 'ml')
  return [...(first ? [first] : []), ...rest.map((s) => (moved ? { ...s, unit: basis } : s))].slice(0, 10).map(({ label, quantity, unit }) => ({ label, quantity, unit }))
}

/** The kcal the typed macros (and alcohol) add up to, for what the form is about (100 g or one serving). */
export function macroKcal(vals: FormValues, o: View): number | null {
  const kcal = atwaterKcal(fromForm(vals, o))
  return kcal === null ? null : Math.round((kcal * (o.serving ?? 100)) / 100)
}
