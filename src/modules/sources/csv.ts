// Generic CSV food table normalizer for regional and custom food datasets.
//
// Reads RFC 4180 CSV files with a header row. Nutrient columns use canonical
// openNutrition codes (src/lib/nutrients/registry.ts) or common aliases
// (calories, kcal, carbs, fats, fiber), given per 100 g (or per 100 ml when
// basis_unit = ml).

import { allBarcodeKeys, normalizeBarcode } from '@/lib/barcode'
import type { Serving } from '@/lib/nutrients/calc'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import { isNutrientCode, type NutrientCode, type NutrientMap } from '@/lib/nutrients/registry'
import { LICENSES } from './licenses'
import type { NormalizedFood } from './types'

export interface CsvColumnMap {
  id: number
  name: number
  brand: number
  category: number
  barcode: number
  synonyms: number
  language: number
  basisUnit: number
  density: number
  servings: number
  nutrients: { index: number; code: NutrientCode }[]
}

export interface CsvNormalizeOptions {
  prefix?: string | null
  attribution?: string | null
  license?: string | null
  language?: string | null
}

const NUTRIENT_ALIASES: Record<string, NutrientCode> = {
  calories: 'energy',
  kcal: 'energy',
  energy_kcal: 'energy',
  carbs: 'carbohydrate',
  carbohydrates: 'carbohydrate',
  fats: 'fat',
  fiber: 'fibre',
  sugar: 'sugars',
  sat_fat: 'saturated_fat',
}

/** Parse RFC 4180 CSV text into rows of cells, stripping any UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += c
      }
      continue
    }
    if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += c
    }
  }
  if (inQuotes) throw new Error('Unterminated quoted field in CSV')
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    if (row.some((x) => x.trim() !== '')) rows.push(row)
  }
  return rows
}

function normHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s-]+/g, '_')
}

export function mapCsvHeader(header: string[]): CsvColumnMap {
  const norm = header.map(normHeader)
  const find = (...names: string[]) => norm.findIndex((h) => names.includes(h))

  const name = find('name', 'food_name', 'description')
  if (name < 0) throw new Error('CSV header must include a "name" column')

  const nutrients: CsvColumnMap['nutrients'] = []
  const seen = new Set<NutrientCode>()
  for (let i = 0; i < norm.length; i++) {
    const h = norm[i]
    const code = isNutrientCode(h) ? h : Object.hasOwn(NUTRIENT_ALIASES, h) ? NUTRIENT_ALIASES[h] : undefined
    if (code && !seen.has(code)) {
      seen.add(code)
      nutrients.push({ index: i, code })
    }
  }

  return {
    id: find('id', 'source_id', 'food_id'),
    name,
    brand: find('brand'),
    category: find('category', 'food_category'),
    barcode: find('barcode', 'gtin', 'upc', 'ean'),
    synonyms: find('synonyms', 'aliases'),
    language: find('language', 'lang'),
    basisUnit: find('basis_unit', 'basis'),
    density: find('density'),
    servings: find('servings', 'portions'),
    nutrients,
  }
}

function parseNum(raw: string | undefined): number | null {
  if (!raw) return null
  const s = raw.trim()
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** FNV-1a 32-bit hash for deterministic serving IDs independent of column/list order. */
function servingId(key: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `s_${(h >>> 0).toString(36)}`
}

/** Parse semicolon-separated servings such as "1 cup=240g; 1 piece=50g; katori=150". */
function parseServings(raw: string | undefined, defaultUnit: 'g' | 'ml'): Serving[] {
  if (!raw?.trim()) return []
  const out: Serving[] = []
  const seen = new Set<string>()
  const seenLabels = new Set<string>()
  for (const part of raw.split(';')) {
    const item = part.trim()
    if (!item) continue
    const eq = item.lastIndexOf('=')
    if (eq <= 0) continue
    const label = item.slice(0, eq).trim()
    const rhs = item.slice(eq + 1).trim()
    const m = /^(\d+(?:\.\d+)?)\s*(g|ml)?$/i.exec(rhs)
    if (!label || !m) continue
    const quantity = Math.round(Number(m[1]) * 100) / 100
    if (!(quantity > 0)) continue
    const unit = (m[2]?.toLowerCase() as 'g' | 'ml' | undefined) ?? defaultUnit
    const labelKey = label.toLowerCase()
    const dedupe = `${labelKey}:${quantity}:${unit}`
    if (seen.has(dedupe)) continue
    seen.add(dedupe)
    const id = servingId(seenLabels.has(labelKey) ? dedupe : labelKey)
    seenLabels.add(labelKey)
    out.push({ id, label: label.slice(0, 80), quantity, unit })
  }
  return out
}

export function normalizeCsvRow(
  row: string[],
  map: CsvColumnMap,
  rowIndex: number,
  opts: CsvNormalizeOptions = {},
): NormalizedFood | null {
  const name = row[map.name]?.trim()
  if (!name) return null

  const nutrients: NutrientMap = {}
  for (const n of map.nutrients) {
    const v = parseNum(row[n.index])
    if (v !== null) nutrients[n.code] = v
  }

  const rawBasis = map.basisUnit >= 0 ? row[map.basisUnit]?.trim().toLowerCase() : ''
  const basisUnit: 'g' | 'ml' = rawBasis === 'ml' || rawBasis === '100ml' ? 'ml' : 'g'

  const rawDensity = map.density >= 0 ? parseNum(row[map.density]) : null
  const density = rawDensity && rawDensity > 0.2 && rawDensity < 2.5 ? Math.round(rawDensity * 1000) / 1000 : null

  const servings = map.servings >= 0 ? parseServings(row[map.servings], basisUnit) : []

  const rawBarcode = map.barcode >= 0 ? row[map.barcode]?.trim() : ''
  const bc = rawBarcode ? normalizeBarcode(rawBarcode) : null

  const rawSynonyms = map.synonyms >= 0 ? row[map.synonyms]?.trim() : ''
  const synonyms = rawSynonyms
    ? rawSynonyms
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter((s) => s && s.toLowerCase() !== name.toLowerCase())
    : []

  const qualityFlags: string[] = []
  if (Object.keys(nutrients).length === 0) qualityFlags.push('no_nutrition_data')
  if (energyLooksInconsistent(nutrients)) qualityFlags.push('energy_inconsistent')

  const rawId = (map.id >= 0 ? row[map.id]?.trim() : '') || String(rowIndex)
  const sourceId = opts.prefix ? `${opts.prefix}:${rawId}` : rawId

  return {
    source: 'csv',
    sourceId,
    name: name.slice(0, 200),
    brand: map.brand >= 0 ? row[map.brand]?.trim().slice(0, 120) || null : null,
    category: map.category >= 0 ? row[map.category]?.trim() || null : null,
    barcode: bc?.canonical ?? null,
    barcodeAliases: bc ? allBarcodeKeys(bc) : [],
    basisUnit,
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
    license: opts.license?.trim() || LICENSES.csv.id,
    attribution: opts.attribution?.trim() || LICENSES.csv.attribution,
    sourceUrl: null,
    language: (map.language >= 0 ? row[map.language]?.trim() : '') || opts.language?.trim() || 'en',
    qualityFlags,
    synonyms,
    sourceUpdatedAt: null,
  }
}
