// Which units the user can pick for a food, in the order they appear.
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import { matchPortionRule, ruleForServingUnit, type PortionContext } from '@/lib/nutrients/portionRules'
import type { T } from '@/i18n'

export interface UnitOption {
  value: string
  label: string
}

// USDA and Open Food Facts describe portions in English ("1 cup", "1 reference serving"); in a
// German UI these words read as noise. Whole words only, so brand names stay as they are.
const DE_WORDS: [RegExp, string][] = [
  [/\breference serving\b/gi, 'Referenzportion'], [/\bservings?\b/gi, 'Portion'], [/\bcups?\b/gi, 'Tasse'], [/\btbsp\b|\btablespoons?\b/gi, 'EL'],
  [/\btsp\b|\bteaspoons?\b/gi, 'TL'], [/\bfl oz\b/gi, 'fl oz'], [/\bslices?\b/gi, 'Scheibe'], [/\bpieces?\b|\bpcs?\b/gi, 'Stück'], [/\bextra large\b/gi, 'sehr gross'], [/\blarge\b/gi, 'gross'],
  [/\bmedium\b/gi, 'mittel'], [/\bsmall\b/gi, 'klein'], [/\bwhole\b/gi, 'ganz'], [/\bcontainer\b/gi, 'Becher'], [/\bpackage\b|\bpackets?\b/gi, 'Packung'],
  [/\bbars?\b/gi, 'Riegel'], [/\bscoops?\b/gi, 'Messlöffel'], [/\bcapsules?\b/gi, 'Kapsel'], [/\bsoftgels?\b/gi, 'Weichkapsel'], [/\btablets?\b/gi, 'Tablette'], [/\bgumm(y|ies)\b/gi, 'Gummi'],
  [/\bcans?\b/gi, 'Dose'], [/\bbottles?\b/gi, 'Flasche'], [/\bglass(es)?\b/gi, 'Glas'], [/\bbowls?\b/gi, 'Schale'], [/\bstalks?\b/gi, 'Stange'], [/\bleaf|leaves\b/gi, 'Blatt'],
  [/\bclove\b/gi, 'Zehe'], [/\bfruit\b/gi, 'Frucht'], [/\begg\b/gi, 'Ei'], [/\bchopped\b/gi, 'gehackt'], [/\bsliced\b/gi, 'geschnitten'], [/\bdiced\b/gi, 'gewürfelt'], [/\bcooked\b/gi, 'gekocht'],
]

/** A portion label in the user's language: "1 cup" -> "1 Tasse" in German. */
export function unitWord(label: string, t: T): string {
  if (t('meta.locale') !== 'de') return label
  let out = label
  for (const [re, de] of DE_WORDS) out = out.replace(re, de)
  return out
}

export function unitOptions(b: NutritionBasis, t: T, imperial: boolean, ctx?: PortionContext): UnitOption[] {
  const out: UnitOption[] = []
  for (const s of b.servings ?? []) {
    const label = s.unit === 'serving' ? unitWord(s.label, t) : `${unitWord(s.label, t)} (${round(s.quantity)} ${s.unit})`
    out.push({ value: `serving:${s.id}`, label })
  }
  if (b.packageQuantity) out.push({ value: 'package', label: `${t('food.packageUnit')} (${round(b.packageQuantity.quantity)} ${b.packageQuantity.unit})` })
  const mass = b.basisUnit === 'g' || (b.basisUnit === 'ml' && b.density) || (b.basisUnit === 'serving' && b.servings?.some((s) => s.unit === 'g'))
  const vol = b.basisUnit === 'ml' || (b.basisUnit === 'g' && b.density) || (b.basisUnit === 'serving' && b.servings?.some((s) => s.unit === 'ml'))
  const massUnits = imperial ? ['oz', 'lb', 'g'] : ['g', 'kg', 'oz']
  const volUnits = imperial ? ['fl_oz', 'cup', 'tbsp', 'tsp', 'ml'] : ['ml', 'l', 'cup', 'tbsp', 'tsp', 'fl_oz']
  const de = t('meta.locale') === 'de'
  const names: Record<string, string> = de ? { fl_oz: 'fl oz', tbsp: 'EL', tsp: 'TL', cup: 'Tasse' } : { fl_oz: 'fl oz', tbsp: 'tbsp', tsp: 'tsp' }
  const first: UnitOption[] = []
  if (b.basisUnit !== 'ml' && mass) massUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  if (vol) volUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  if (b.basisUnit === 'ml' && mass) massUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  // Float the default serving to the top when this food defaults to a serving (label or countable rule)
  const def = defaultAmount(b, imperial, ctx)
  if (def.unit.startsWith('serving:')) {
    const idx = out.findIndex((o) => o.value === def.unit)
    if (idx > 0) out.unshift(...out.splice(idx, 1))
    return [...out, ...first]
  }
  return b.basisUnit === 'serving' ? [...out, ...first] : [...first, ...out]
}

function round(n: number) {
  return Math.round(n * 10) / 10
}

/**
 * Where the sheet starts when this food was never logged: the product's own label serving ("1 bar"),
 * then a matched countable whole-food serving ("1 egg", "1 banana", "1 slice"), otherwise 100 g or
 * ml (3.5 oz / 8 fl oz in imperial). Generic catalogue portions ("1 reference serving", "1 cup")
 * never become the default.
 */
export function defaultAmount(b: NutritionBasis, imperial: boolean, ctx?: PortionContext): { amount: number; unit: string } {
  const s = b.defaultServingId ? (b.servings ?? []).find((x) => x.id === b.defaultServingId) : undefined
  // USDA's measured portions ("p123": "1 cup", "1 reference serving") describe the food, not a pack
  const catalogue = s && (/^p\d+$/.test(s.id) || /\breference serving\b/i.test(s.label))
  if (s && !catalogue) return { amount: 1, unit: `serving:${s.id}` }
  // Countable whole foods & discrete units (eggs, whole fruit, slices, links, cookies) default to count
  const matched = matchPortionRule(b, ctx)
  if (matched) return { amount: matched.amount, unit: `serving:${matched.serving.id}` }
  // a label that never states a weight can only be logged in its own servings
  if (b.basisUnit === 'serving' && b.servings?.[0]) return { amount: 1, unit: `serving:${b.servings[0].id}` }
  if (b.basisUnit === 'ml') return imperial ? { amount: 8, unit: 'fl_oz' } : { amount: 100, unit: 'ml' }
  return imperial ? { amount: 3.5, unit: 'oz' } : { amount: 100, unit: 'g' }
}

const MASS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 }
const VOL: Record<string, number> = { ml: 1, l: 1000, fl_oz: 29.5735295625, cup: 236.5882365, tbsp: 14.78676478125, tsp: 4.92892159375 }

/** The amount as a quantity in g, ml or servings, or null when it cannot be told. */
function toBase(b: NutritionBasis, amount: number, unit: string): { q: number; dim: 'g' | 'ml' | 'serving' } | null {
  if (unit.startsWith('serving:')) {
    const s = b.servings?.find((x) => `serving:${x.id}` === unit)
    if (!s) return null
    return { q: s.quantity * amount, dim: s.unit as 'g' | 'ml' | 'serving' }
  }
  if (unit === 'package' && b.packageQuantity) return { q: b.packageQuantity.quantity * amount, dim: b.packageQuantity.unit as 'g' | 'ml' }
  if (MASS[unit]) return { q: MASS[unit] * amount, dim: 'g' }
  if (VOL[unit]) return { q: VOL[unit] * amount, dim: 'ml' }
  return null
}

/** Round to what a person would type: whole grams, quarter servings, one decimal for the rest. */
export function niceAmount(v: number, unit: string): number {
  if (unit === 'g' || unit === 'ml') return Math.max(1, Math.round(v))
  if (unit.startsWith('serving:') || unit === 'package') return Math.max(0.25, Math.round(v * 4) / 4)
  return Math.max(0.1, Math.round(v * 10) / 10)
}

/**
 * Switching the unit keeps the same quantity (1 cup of milk stays 249 g, not 1 g). When the two
 * units cannot be related (grams of a drink without a density), the new unit starts at its default.
 */
export function convertAmount(b: NutritionBasis, amount: number | null, from: string, to: string, imperial: boolean): number {
  const fallback = () => (to.startsWith('serving:') || to === 'package' ? 1 : to === 'g' || to === 'ml' ? 100 : to === 'kg' || to === 'l' ? 0.1 : imperial || to === 'oz' || to === 'fl_oz' ? 4 : 1)
  if (!amount) return fallback()
  const base = toBase(b, amount, from)
  const unitBase = toBase(b, 1, to)
  if (!base || !unitBase) return fallback()
  let q = base.q
  if (base.dim !== unitBase.dim) {
    if (base.dim === 'serving' || unitBase.dim === 'serving' || !b.density) return fallback()
    q = base.dim === 'g' ? q / b.density : q * b.density // density is g per ml
  }
  return niceAmount(q / unitBase.q, to)
}

/** How much one tap on the stepper adds, by unit. */
export function stepFor(unit: string, b?: NutritionBasis, ctx?: PortionContext): number {
  if (unit === 'g' || unit === 'ml') return 10
  if (unit === 'kg' || unit === 'l') return 0.1
  if (b && unit.startsWith('serving:')) {
    const step = ruleForServingUnit(b, unit, ctx)?.step
    if (step !== undefined) return step
  }
  if (unit.startsWith('serving:') || unit === 'package') return 0.5
  return 0.5
}

/** One-tap amounts for the chosen unit. */
export function quickAmounts(unit: string, b?: NutritionBasis, ctx?: PortionContext): number[] {
  if (unit === 'g') return [50, 100, 150, 200, 300]
  if (unit === 'ml') return [100, 200, 250, 330, 500]
  if (b && unit.startsWith('serving:')) {
    const custom = ruleForServingUnit(b, unit, ctx)?.quickAmounts
    if (custom) return custom
  }
  if (unit.startsWith('serving:') || unit === 'package') return [0.5, 1, 1.5, 2, 3]
  if (unit === 'oz' || unit === 'fl_oz') return [1, 2, 4, 8, 12]
  return []
}

/**
 * The portion a food is logged with when there is no sheet to adjust it (several picked at once):
 * the last portion if its unit still exists for this food, else the usual default.
 */
export function portionFor(
  b: NutritionBasis,
  last: { amount: number; unit: string } | null | undefined,
  imperial: boolean,
  ctx?: PortionContext,
): { amount: number; unit: string } {
  if (last && last.amount > 0) {
    // "my scoop" may not have loaded here yet; the server knows it
    if (last.unit.startsWith('serving:u-')) return { amount: last.amount, unit: last.unit }
    try {
      nutrientsFor(b, last)
      return { amount: last.amount, unit: last.unit }
    } catch {
      // that unit no longer works for this food
    }
  }
  return defaultAmount(b, imperial, ctx)
}
