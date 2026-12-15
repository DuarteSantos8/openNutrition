// How diary entries, foods, totals and targets look to an assistant: compact, units in the field
// names, unknown values absent, ids kept so later calls can point at the same thing.
import { z } from 'zod'
import type { diaryEntries, MacroTargets } from '@/db/schema'
import type { NutrientTotals, Serving } from '@/lib/nutrients/calc'
import { remaining } from '@/lib/remaining'
import type { NutrientCode, NutrientMap } from '@/lib/nutrients/registry'
import type { Food } from '@/modules/foods/service'
import { addDays, daysBetween, resolveDate } from '../dates'
import type { ToolCtx } from '../context'
import { fieldName, formatNutrients, MAIN_CODES, round } from '../format'
import { ToolError } from '../result'

type DiaryEntry = typeof diaryEntries.$inferSelect

interface UnitSource {
  basisUnit: 'g' | 'ml' | 'serving'
  density: number | null
  servings: Serving[]
  defaultServingId: string | null
  packageQuantity?: { quantity: number; unit: 'g' | 'ml' } | null
}

/** The units an amount can be given in for this food or entry ("g", "serving:cup", ...). */
export function unitsFor(s: UnitSource): string[] {
  const out: string[] = []
  if (s.basisUnit === 'g') out.push('g', 'kg', 'oz', ...(s.density ? ['ml'] : []))
  if (s.basisUnit === 'ml') out.push('ml', 'l', 'fl_oz', ...(s.density ? ['g'] : []))
  if (s.basisUnit === 'serving' || s.defaultServingId) out.push('serving')
  for (const sv of s.servings) out.push(`serving:${sv.id}`)
  if (s.packageQuantity) out.push('package')
  return [...new Set(out)]
}

export function servingsOut(servings: Serving[]) {
  return servings.map((s) => ({ unit: `serving:${s.id}`, label: s.label, grams_or_ml: s.unit === 'serving' ? null : s.quantity }))
}

/** a catalogue row or its DTO (without the search key) */
type FoodLike = Omit<Food, 'searchText' | 'importRunId'>

const per = (basis: 'g' | 'ml' | 'serving') => (basis === 'serving' ? '1 serving' : `100 ${basis}`)

/** A catalogue food: per 100 g / 100 ml / serving as stored. */
export function foodOut(f: FoodLike, full = false) {
  const food = f as FoodLike & { packageQuantity?: number | null; packageUnit?: 'g' | 'ml' | null }
  const src = { basisUnit: f.basisUnit, density: f.density, servings: f.servings, defaultServingId: f.defaultServingId, packageQuantity: food.packageQuantity && food.packageUnit ? { quantity: food.packageQuantity, unit: food.packageUnit } : null }
  return {
    id: f.id,
    name: f.name,
    ...(f.brand ? { brand: f.brand } : {}),
    source: f.source,
    ...(f.barcode ? { barcode: f.barcode } : {}),
    per: per(f.basisUnit),
    nutrients: full ? formatNutrients(f.nutrients, Object.keys(f.nutrients) as NutrientCode[]) : formatNutrients(f.nutrients),
    units: unitsFor(src),
    ...(f.status !== 'active' ? { status: f.status } : {}),
    ...(full ? { servings: servingsOut(f.servings), ...(f.category ? { category: f.category } : {}) } : {}),
  }
}

/** A diary entry as logged: its own nutrients for the amount eaten. */
export function entryOut(e: DiaryEntry, full = false) {
  const quick = e.snapshot.source === 'custom'
  return {
    id: e.id,
    date: e.date,
    meal: e.mealSlot,
    name: e.name,
    ...(e.brand ? { brand: e.brand } : {}),
    amount: Math.round(e.amount * 1000) / 1000,
    unit: e.unit,
    nutrients: full ? formatNutrients(e.nutrients, Object.keys(e.nutrients) as NutrientCode[]) : formatNutrients(e.nutrients),
    ...(e.estimated ? { estimated: true } : {}),
    ...(quick ? { quick: true } : {}),
    ...(e.note ? { note: e.note } : {}),
    ...(e.foodId ? { food_id: e.foodId } : {}),
    ...(e.recipeId ? { recipe_id: e.recipeId } : {}),
    ...(full ? { units: unitsFor(e.snapshot), logged_from: e.sourceKind, created_at: e.createdAt.toISOString() } : {}),
  }
}

/** The nutrients whose completeness is reported: the ones a day is judged by. */
const CORE: NutrientCode[] = ['energy', 'protein', 'carbohydrate', 'fat', 'fibre']

/**
 * Day or period totals: the main nutrients; `partial` = a total is a lower bound because some
 * entries do not state it; `unknown` = no entry states it; `missing` = how many entries lack each
 * core nutrient (unknown ones: all of them). Nothing unknown is ever reported as zero.
 */
export function totalsOut(t: NutrientTotals) {
  const partial = (Object.keys(t.flags) as NutrientCode[]).filter((c) => t.flags[c] === 'partial' && MAIN_CODES.includes(c)).map(fieldName)
  if (!t.count) return { totals: formatNutrients(t.totals), partial }
  const unknown = CORE.filter((c) => t.totals[c] === undefined)
  const missing: Record<string, number> = {}
  for (const c of CORE) {
    const n = t.totals[c] === undefined ? t.count : (t.missing[c] ?? 0)
    if (n > 0) missing[fieldName(c)] = n
  }
  return { totals: formatNutrients(t.totals), partial, ...(unknown.length ? { unknown: unknown.map(fieldName) } : {}), ...(Object.keys(missing).length ? { missing } : {}) }
}

const TARGET_FIELDS: [keyof MacroTargets, string][] = [
  ['energy', 'energy_kcal'],
  ['protein', 'protein_g'],
  ['carbohydrate', 'carbohydrate_g'],
  ['fat', 'fat_g'],
  ['fibre', 'fibre_g'],
  ['sugars', 'sugars_g'],
  ['sodium', 'sodium_mg'],
  ['water', 'water_ml'],
]
export const TARGET_FIELD_NAMES = TARGET_FIELDS.map(([, f]) => f)

export function targetsOut(t: MacroTargets | Record<string, number> | null | undefined): Record<string, number> | null {
  if (!t) return null
  const out: Record<string, number> = {}
  for (const [k, f] of TARGET_FIELDS) {
    const v = (t as MacroTargets)[k]
    if (v !== undefined) out[f] = v
  }
  return out
}

export function targetsIn(fields: Record<string, number | null | undefined>): Partial<Record<keyof MacroTargets, number | null>> {
  const out: Partial<Record<keyof MacroTargets, number | null>> = {}
  for (const [k, f] of TARGET_FIELDS) if (fields[f] !== undefined) out[k] = fields[f]
  return out
}

export const idInput = (what: string) => z.string().max(100).transform((s) => s.toLowerCase()).describe(`The ${what}'s id, from an earlier answer`)

/** Several ids (at least one), each lower-cased like idInput. */
export const idsInput = (what: string, max: number) => z.array(z.string().max(100).transform((s) => s.toLowerCase())).min(1).max(max).describe(`The ${what}s' ids, from earlier answers`)

export const rangeInput = {
  from: z.string().describe('First day: YYYY-MM-DD, "today" or "yesterday"'),
  to: z.string().optional().describe('Last day (default today)'),
}

/** A from..to range in the person's days, at most `max` days. */
export function resolveRange(ctx: ToolCtx, input: { from: string; to?: string }, max = 731): { from: string; to: string } {
  const from = resolveDate(input.from, ctx)
  const to = resolveDate(input.to, ctx)
  if (from > to) throw new ToolError('invalid_range', 'from must not be after to')
  if (daysBetween(from, to) > max) throw new ToolError('invalid_range', `At most ${max} days at once`)
  return { from, to }
}

export { addDays }

/** a minus b per nutrient both periods know, subtracted from the unrounded averages and then formatted. */
export function nutrientsDiff(a: NutrientMap, b: NutrientMap, codes: readonly NutrientCode[] = MAIN_CODES) {
  const out: Record<string, number> = {}
  for (const c of codes) {
    const x = a[c]
    const y = b[c]
    if (x === undefined || y === undefined) continue
    const d = x - y
    out[fieldName(c)] = Math.sign(d) * round(c, Math.abs(d)) + 0 // + 0 turns -0 into 0
  }
  return out
}

export type { NutrientMap }

/** What is left of each target: target, consumed, remaining, percent; partial = an upper bound. */
export function remainingOut(t: NutrientTotals, targets: MacroTargets | null, food: NutrientTotals = t, waterMl?: number) {
  const out: Record<string, { target: number; consumed: number | null; remaining: number | null; percent: number | null; partial: boolean; missing_entries?: number }> = {}
  for (const [code, r] of Object.entries(remaining(t, targets, food)) as [NutrientCode, NonNullable<ReturnType<typeof remaining>[keyof ReturnType<typeof remaining>]>][]) {
    const f = fieldName(code)
    const rd = (v: number | null) => (v === null ? null : code === 'energy' || code === 'sodium' ? Math.round(v) : Math.round(v * 10) / 10)
    out[f] = { target: r.target, consumed: rd(r.consumed), remaining: rd(r.remaining), percent: r.percent, partial: r.partial, ...(r.missingEntries ? { missing_entries: r.missingEntries } : {}) }
  }
  if (targets?.water !== undefined && waterMl !== undefined) {
    // whole ml, like the day's other ml values; the target as stored, like targets
    const target = targets.water
    out.water_ml = { target, consumed: Math.round(waterMl), remaining: Math.round(target - waterMl), percent: target > 0 ? Math.round((waterMl / target) * 100) : null, partial: false }
  }
  return out
}
