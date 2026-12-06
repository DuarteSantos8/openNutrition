// Custom SQLite food database normalizer.
//
// Reads rows from `foods`, `foodnames_v2`, and `foodmeasuretoweightmaps` (nutrients per 100 g)
// and maps them to NormalizedFood records.

import type { Serving } from '@/lib/nutrients/calc'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import type { NutrientCode, NutrientMap } from '@/lib/nutrients/registry'
import { LICENSES } from './licenses'
import type { NormalizedFood } from './types'

export interface SqliteFoodRow {
  _id: number
  food_category: string | null
  calories: number | string | null
  protein: number | string | null
  fats: number | string | null
  carbs: number | string | null
  fibre: number | string | null
}

export interface SqliteNameRow {
  food_name: string
  canonical_food_name: string | null
}

export interface SqliteMeasureRow {
  _id: number
  measure_name: string
  measure_weight: number
  measure_rank: number
}

export interface SqliteNormalizeOptions {
  version?: string | null
  prefix?: string | null
  attribution?: string | null
}

const CATEGORIES: Record<string, string> = {
  I: 'Ingredient',
  PF: 'Packaged Food',
  R: 'Recipe',
  RF: 'Restaurant Food',
}

const NUTRIENT_FIELDS: [keyof Pick<SqliteFoodRow, 'calories' | 'protein' | 'fats' | 'carbs' | 'fibre'>, NutrientCode][] = [
  ['calories', 'energy'],
  ['protein', 'protein'],
  ['fats', 'fat'],
  ['carbs', 'carbohydrate'],
  ['fibre', 'fibre'],
]

/** Generic mass/ml units already built into openNutrition's unit system. */
const GENERIC_UNITS = new Set(['g', 'gram', 'grams', 'mg', 'kg', 'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds', 'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'])

/** Exact volume units first, then household volume units, in ml. */
const EXACT_VOLUME_ML: Record<string, number> = {
  ml: 1,
  milliliter: 1,
  millilitre: 1,
  'fl oz': 29.5735295625,
  'fl.oz': 29.5735295625,
  l: 1000,
  liter: 1000,
  litre: 1000,
}

const HOUSEHOLD_VOLUME_ML: Record<string, number> = {
  cup: 236.5882365,
  tablespoon: 14.78676478125,
  tbsp: 14.78676478125,
  teaspoon: 4.92892159375,
  tsp: 4.92892159375,
}

function parseNum(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null
  const s = v.trim()
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function densityFromMeasures(measures: SqliteMeasureRow[]): number | null {
  for (const table of [EXACT_VOLUME_ML, HOUSEHOLD_VOLUME_ML]) {
    for (const m of measures) {
      if (!(m.measure_weight > 0)) continue
      const ml = table[m.measure_name.trim().toLowerCase()]
      if (!ml) continue
      const d = m.measure_weight / ml
      if (d > 0.2 && d < 2.5) return Math.round(d * 1000) / 1000
    }
  }
  return null
}

export function normalizeSqliteFood(
  row: SqliteFoodRow,
  names: SqliteNameRow[],
  measures: SqliteMeasureRow[],
  opts: SqliteNormalizeOptions = {},
): NormalizedFood | null {
  const cleanNames = names.map((n) => n.food_name?.trim()).filter((s): s is string => Boolean(s))
  const name = cleanNames[0]
  if (!name) return null

  const seenNames = new Set([name.toLowerCase()])
  const synonyms: string[] = []
  for (const n of names) {
    for (const candidate of [n.food_name, n.canonical_food_name]) {
      const s = candidate?.trim()
      if (!s) continue
      const key = s.toLowerCase()
      if (!seenNames.has(key)) {
        seenNames.add(key)
        synonyms.push(s)
      }
    }
  }

  const nutrients: NutrientMap = {}
  for (const [field, code] of NUTRIENT_FIELDS) {
    const v = parseNum(row[field])
    if (v !== null) nutrients[code] = v
  }

  const sortedMeasures = [...measures].sort((a, b) => a.measure_rank - b.measure_rank || a._id - b._id)
  const density = densityFromMeasures(sortedMeasures)

  const servings: Serving[] = []
  const seenServings = new Set<string>()
  for (const m of sortedMeasures) {
    if (!(m.measure_weight > 0)) continue
    const label = m.measure_name.trim()
    if (!label || GENERIC_UNITS.has(label.toLowerCase())) continue
    const quantity = Math.round(m.measure_weight * 100) / 100
    const dedupe = `${label.toLowerCase()}:${quantity}`
    if (seenServings.has(dedupe)) continue
    seenServings.add(dedupe)
    servings.push({ id: `m${m._id}`, label: label.slice(0, 80), quantity, unit: 'g' })
  }

  const qualityFlags: string[] = []
  if (Object.keys(nutrients).length === 0) qualityFlags.push('no_nutrition_data')
  if (energyLooksInconsistent(nutrients)) qualityFlags.push('energy_inconsistent')

  const rawCat = row.food_category?.trim() ?? ''
  const category = rawCat ? (Object.hasOwn(CATEGORIES, rawCat) ? CATEGORIES[rawCat] : rawCat) : null
  const baseAttr = opts.attribution?.trim() || LICENSES.sqlite.attribution
  const sourceId = opts.prefix ? `${opts.prefix}:${row._id}` : String(row._id)

  return {
    source: 'sqlite',
    sourceId,
    name: name.slice(0, 200),
    brand: null,
    category,
    barcode: null,
    barcodeAliases: [],
    basisUnit: 'g',
    nutrients,
    nutrientFlags: {},
    density,
    servings,
    defaultServingId: servings[0]?.id ?? null,
    packageQuantity: null,
    packageUnit: null,
    ingredientsText: null,
    imageUrl: null,
    imageLicense: null,
    license: LICENSES.sqlite.id,
    attribution: opts.version ? `${baseAttr} (v${opts.version})` : baseAttr,
    sourceUrl: null,
    language: 'en',
    qualityFlags,
    synonyms,
    sourceUpdatedAt: null,
  }
}
