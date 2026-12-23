// The library file: your own recipes and foods as one CSV (docs/library-import.md, #163). Every row says
// "this much of this", and its numbers are for that amount. A row with a recipe's name on it is one of that
// recipe's ingredients; a row without is a food of your own.
import { parseDecimal } from '@/lib/decimal'
import { nutrientsFor, scaleNutrients, type NutritionBasis } from '@/lib/nutrients/calc'
import { NUTRIENT_BY_CODE, type NutrientCode, type NutrientFlags, type NutrientMap } from '@/lib/nutrients/registry'
import { convertNutrientMass, KJ_PER_KCAL, SODIUM_TO_SALT, VOLUME_UNITS } from '@/lib/nutrients/units'
import { outsideSearchKey, searchKey } from '@/modules/foods/text'
import { nutrientField } from '@/modules/sources/csv'
import type { LibraryFood, LibraryLine, LibraryRecipe, UnreadReason, UnreadRow } from './library-plan'
import { parseCsv } from './parse'
import { readUnit } from './recipe'

export const MAX_RECIPE_LINES = 200

export interface Library {
  recipes: LibraryRecipe[]
  foods: (LibraryFood & { row: number })[]
  /** the numbers rows give for their ingredient, by item key, and what a line's own numbers add up to in kcal */
  rows: Record<string, NutritionBasis>
  lineEnergy: Record<string, number>
  unread: UnreadRow[]
}

/** The same name whatever its case, accents and punctuation; other scripts as they are written. */
export function nameKey(name: string, brand?: string | null): string {
  const one = (s: string) => (outsideSearchKey(s) ? s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim() : searchKey(s))
  return brand?.trim() ? `${one(name)}|${one(brand)}` : one(name)
}

type Column = 'recipe' | 'portions' | 'cooked' | 'name' | 'brand' | 'amount' | 'unit' | 'grams'
const COLUMNS: Record<string, Column> = {
  recipe: 'recipe', recipe_name: 'recipe',
  portions: 'portions', servings: 'portions', portion_count: 'portions',
  cooked_weight_g: 'cooked', cooked_weight: 'cooked',
  name: 'name', food: 'name', food_name: 'name', ingredient: 'name', ingredient_name: 'name',
  brand: 'brand',
  amount: 'amount', quantity: 'amount',
  unit: 'unit', units: 'unit',
  grams: 'grams', weight_g: 'grams', weight: 'grams', gram: 'grams',
}
const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

interface NutrientColumn {
  i: number
  code: NutrientCode
  factor: number
}
function nutrientColumns(head: string[], taken: Set<number>): NutrientColumn[] {
  const out: (NutrientColumn & { rank: number })[] = []
  head.forEach((h, i) => {
    if (taken.has(i)) return
    const f = nutrientField(h.replace(/_/g, ' '))
    if (!f) return
    if (f === 'energyKj') return void out.push({ i, code: 'energy', factor: 1 / KJ_PER_KCAL, rank: 1 })
    if (f === 'salt') return void out.push({ i, code: 'sodium', factor: 1000 / SODIUM_TO_SALT, rank: 1 })
    // "sodium_g" is grams, whatever we store sodium in
    const canon = NUTRIENT_BY_CODE[f].unit
    const said = /(?:^|[^a-zµμ])(g|mg|µg|μg|mcg|ug)\)?\]?$/i.exec(h.trim())?.[1].toLowerCase()
    const from = said === undefined ? canon : said === 'g' || said === 'mg' ? said : 'µg'
    out.push({ i, code: f, factor: canon === 'kcal' || from === 'kcal' ? 1 : convertNutrientMass(1, from, canon), rank: 0 })
  })
  // kcal before kJ, sodium before salt, when a file has both
  return out.sort((a, b) => a.rank - b.rank)
}

/** "150 g", "1/2", "2.5" -> the number and the word behind it. */
function quantity(raw: string, locale: string): { n: number | null; word: string } {
  const s = raw.trim()
  const frac = /^(?:(\d+)\s+)?(\d+)\s*\/\s*([1-9]\d*)\s*(.*)$/.exec(s)
  if (frac) return { n: Number(frac[1] ?? 0) + Number(frac[2]) / Number(frac[3]), word: frac[4] }
  const m = /^(\d[\d.,'’\s]*)(.*)$/.exec(s)
  const n = m ? parseDecimal(m[1], locale) : null
  return { n: n !== undefined && n !== null && Number.isFinite(n) ? n : null, word: m ? m[2].trim() : '' }
}

const round = (n: number) => Math.round(n * 1000) / 1000
const roundAll = (n: NutrientMap) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, round(v as number)])) as NutrientMap

/** A row's numbers as a food: per 100 g or ml when the row says how much that is, else per portion. */
function asFood(q: Pick<LibraryLine, 'amount' | 'unit' | 'word' | 'grams'>, n: NutrientMap): NutritionBasis | UnreadReason {
  if (!Object.keys(n).length) return 'numbers'
  if (n.energy === undefined) return 'energy'
  const basis = (() => {
    const ml = q.unit && q.amount && q.unit in VOLUME_UNITS ? q.amount * VOLUME_UNITS[q.unit as keyof typeof VOLUME_UNITS] : null
    const serving = (quantity: number, unit: 'g' | 'ml' | 'serving', label: string) => ({ servings: [{ id: 's1', label: label.slice(0, 80), quantity: round(quantity), unit }], defaultServingId: 's1' })
    if (ml) {
      const density = q.grams ? q.grams / ml : null
      return { basisUnit: 'ml' as const, nutrients: scaleNutrients(n, 100 / ml), density: density && density <= 5 ? round(density) : null, ...(round(ml) === 100 ? {} : serving(ml, 'ml', `${round(ml)} ml`)) }
    }
    const said = q.unit && q.amount ? nutrientsFor({ basisUnit: 'g', nutrients: {} }, { amount: q.amount, unit: q.unit }).basisQuantity : null
    // "100 g" with other grams beside it: the numbers are for the 100 g, the grams are what one portion weighs
    if (said) return { basisUnit: 'g' as const, nutrients: scaleNutrients(n, 100 / said), ...(round(q.grams ?? said) === 100 ? {} : serving(q.grams ?? said, 'g', `${round(q.grams ?? said)} g`)) }
    // a count ("2 slices, 60 g"): the food per 100 g, with one slice as its portion
    if (q.grams) return { basisUnit: 'g' as const, nutrients: scaleNutrients(n, 100 / q.grams), ...serving(q.grams / (q.amount ?? 1), 'g', q.word || 'portion') }
    return { basisUnit: 'serving' as const, nutrients: scaleNutrients(n, 1 / (q.amount ?? 1)), ...serving(1, 'serving', q.word || 'portion') }
  })()
  // pure fat is 900 kcal per 100 g: more than that is a weight or a number in the wrong place
  if (basis.basisUnit !== 'serving' && basis.nutrients.energy! > 902) return 'tooHigh'
  return { ...basis, nutrients: roundAll(basis.nutrients) }
}

const TOTAL = /^(total|totals|gesamt|summe|sum)$/i

/** Reads one library file; null when the columns are not those of one. `file` keeps the rows of several files apart. */
export function readLibrary(text: string, file = 0): Library | null {
  // Excel writes the separator on a line of its own when asked to
  const src = text.replace(/^\ufeff?sep=.\r?\n/i, '')
  const rows = parseCsv(src, { blankRows: true })
  if (rows.length < 2) return null
  const cols: Partial<Record<Column, number>> = {}
  rows[0].forEach((h, i) => {
    const c = COLUMNS[slug(h)]
    if (c && cols[c] === undefined) cols[c] = i
  })
  const nutrients = nutrientColumns(rows[0], new Set(Object.values(cols)))
  if (cols.name === undefined || (cols.recipe === undefined && !nutrients.some((c) => c.code === 'energy'))) return null

  const body = rows.slice(1)
  const cell = (r: string[], c: Column) => (cols[c] === undefined ? '' : (r[cols[c]!] ?? '').trim())
  // is 1,234 a thousand or one and a bit? A number that can only be read one way settles it for the file
  const numeric = [...nutrients.map((c) => c.i), ...(['amount', 'grams', 'cooked', 'portions'] as const).flatMap((c) => cols[c] ?? [])]
  const has = (re: RegExp) => body.some((r) => numeric.some((i) => re.test((r[i] ?? '').trim())))
  const comma = has(/^(\d+,(\d{1,2}|\d{4,})|0,\d+|\d{1,3}(\.\d{3})+,\d+)(\D|$)/)
  const dot = has(/^(\d+\.(\d{1,2}|\d{4,})|0\.\d+|\d{1,3}(,\d{3})+\.\d+)(\D|$)/)
  const locale = comma !== dot ? (comma ? 'de' : 'en') : /^[^\r\n]*[;\t]/.test(src) ? 'de' : 'en'

  const out: Library = { recipes: [], foods: [], rows: {}, lineEnergy: {}, unread: [] }
  const recipes = new Map<string, LibraryRecipe & { row: number; portionsText: string | null; totals: { row: number; amount: number | null; unit: string | null; grams: number | null; nutrients: NutrientMap } | null }>()
  const foodKeys = new Set<string>()
  body.forEach((r, i) => {
    if (!r.some((x) => x.trim())) return
    const row = i + 2
    const recipe = cell(r, 'recipe').slice(0, 120).trim()
    const name = cell(r, 'name').slice(0, 200).trim()
    const brand = cell(r, 'brand').slice(0, 120).trim() || null
    const bad = (reason: UnreadReason, what = name || recipe) => out.unread.push({ row, name: what, reason })

    const a = quantity(cell(r, 'amount'), locale)
    const word = cell(r, 'unit') || a.word
    const u = readUnit(word)
    const g = quantity(cell(r, 'grams'), locale).n
    const q = { amount: a.n ? round(a.n * (u?.factor ?? 1)) || null : null, unit: u?.unit ?? null, word: u ? '' : word.slice(0, 60), grams: g ? g : null }
    const n: NutrientMap = {}
    for (const c of nutrients) {
      if (n[c.code] !== undefined) continue
      const v = quantity(r[c.i] ?? '', locale)
      if (v.n !== null) n[c.code] = round(v.n * (c.code === 'energy' && /^kj$/i.test(v.word) ? 1 / KJ_PER_KCAL : c.factor))
    }

    if (!recipe) {
      if (!name) return void bad('name')
      const basis = asFood(q, n)
      if (typeof basis === 'string') return void bad(basis)
      const key = nameKey(name, brand)
      if (foodKeys.has(key)) return void bad('twice')
      foodKeys.add(key)
      return void out.foods.push({ row, key, name, brand, basis })
    }

    const key = nameKey(recipe)
    let rec = recipes.get(key)
    if (!rec) recipes.set(key, (rec = { row, key, name: recipe, portions: 1, portionsText: null, cookedWeightG: null, lines: [], whole: null, totals: null }))
    rec.portionsText ??= cell(r, 'portions') || null
    rec.cookedWeightG ??= quantity(cell(r, 'cooked'), locale).n || null
    if (!name || TOTAL.test(name)) {
      if (Object.keys(n).length) rec.totals ??= { row, amount: q.amount, unit: q.unit, grams: q.grams, nutrients: n }
      return
    }
    const item = nameKey(name, brand)
    const line: LibraryLine = { id: `${file}:${row}`, row, item, name, brand, ...q }
    rec.lines.push(line)
    if (n.energy !== undefined) out.lineEnergy[line.id] = n.energy
    const basis = q.amount || q.grams ? asFood(q, n) : 'numbers'
    if (typeof basis !== 'string') out.rows[item] ??= basis
  })

  for (const { row, portionsText, totals, ...rec } of recipes.values()) {
    const bad = (reason: UnreadReason, at = row) => out.unread.push({ row: at, name: rec.name, reason })
    if (portionsText !== null) {
      const p = quantity(portionsText, locale).n
      if (!p || p > 100) {
        bad('portions')
        continue
      }
      rec.portions = p
    }
    if (rec.cookedWeightG && rec.cookedWeightG > 100_000) rec.cookedWeightG = null
    if (rec.lines.length > MAX_RECIPE_LINES) {
      bad('tooMany')
      continue
    }
    if (totals) {
      // for the whole recipe, unless the row says how much of it: "1 portion", or grams of a known cooked weight
      const portionG = rec.cookedWeightG ? rec.cookedWeightG / rec.portions : null
      const grams = totals.unit === 'g' ? totals.amount : null
      const count = totals.amount === null ? rec.portions : totals.unit === null ? totals.amount : grams && portionG ? grams / portionG : null
      const whole = count ? asFood({ amount: count, unit: null, word: 'portion', grams: portionG ? portionG * count : null }, totals.nutrients) : 'totals'
      if (typeof whole === 'string') bad(whole === 'numbers' ? 'totals' : whole, totals.row)
      else rec.whole = whole
    }
    if (!rec.lines.length && !rec.whole) {
      if (!totals) bad('empty')
      continue
    }
    out.recipes.push(rec)
  }
  out.unread.sort((a, b) => a.row - b.row)
  return out.recipes.length || out.foods.length || out.unread.length ? out : null
}

/** Several files as one library; a recipe or food that was in an earlier one counts once. */
export function mergeLibraries(list: Library[]): Library {
  const out: Library = { recipes: [], foods: [], rows: {}, lineEnergy: {}, unread: [] }
  for (const l of list) {
    for (const r of l.recipes) if (!out.recipes.some((x) => x.key === r.key)) out.recipes.push(r)
    for (const f of l.foods) if (!out.foods.some((x) => x.key === f.key)) out.foods.push(f)
    out.rows = { ...l.rows, ...out.rows }
    Object.assign(out.lineEnergy, l.lineEnergy)
    out.unread.push(...l.unread)
  }
  return out
}

/** A basis whose every number is marked as an estimate: a recipe kept as one food. */
export const estimated = (n: NutrientMap): NutrientFlags => Object.fromEntries(Object.keys(n).map((c) => [c, 'estimated'])) as NutrientFlags

export const TEMPLATE_COLUMNS = ['recipe', 'portions', 'cooked_weight_g', 'name', 'brand', 'amount', 'unit', 'grams', 'energy_kcal', 'protein_g', 'carbs_g', 'fat_g', 'fibre_g', 'sugar_g', 'saturated_fat_g', 'salt_g']
const TEMPLATE_ROWS: (string | number)[][] = [
  // a recipe, one row per ingredient; the last row has no name and holds the totals of the whole recipe
  ['Lentil stew', 4, 1450, 'Lentils', '', 300, 'g'],
  ['Lentil stew', '', '', 'Carrots', '', 3, 'piece', 210],
  ['Lentil stew', '', '', 'Olive oil', '', 2, 'tbsp', 27],
  ['Lentil stew', '', '', 'Grandma\'s spice mix', '', 1, 'tsp', 3],
  ['Lentil stew', '', '', '', '', '', '', '', 1410, 78, 190, 33.5],
  // foods of your own: per 100 g, per portion with its weight, per portion without one, per 100 ml
  ['', '', '', 'Grandma\'s spice mix', '', 100, 'g', '', 290, 11, 42, 8.5, 21, 5, 1.2, 14],
  ['', '', '', 'Seed crackers', 'Example Bakery', 1, 'piece', 12, 58, 2.1, 3.4, 3.9, 1.6, 0.2, 0.5, 0.15],
  ['', '', '', 'Canteen soup', '', 1, 'portion', '', 180, 7, 22, 6],
  ['', '', '', 'Homemade iced tea', '', 100, 'ml', '', 16, 0, 4, 0, '', 4],
]

/** The template to fill in. Where people write 1,5 a spreadsheet opens a CSV by its semicolons, so theirs has those. */
export function libraryTemplate(locale: string): string {
  const comma = ['de', 'fr', 'it', 'es', 'pt', 'vi'].includes(locale.slice(0, 2))
  const sep = comma ? ';' : ','
  const cell = (v: string | number) => {
    const s = typeof v === 'number' && comma ? String(v).replace('.', ',') : String(v)
    return s.includes(sep) || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [TEMPLATE_COLUMNS, ...TEMPLATE_ROWS].map((r) => TEMPLATE_COLUMNS.map((_, i) => cell(r[i] ?? '')).join(sep)).join('\r\n') + '\r\n'
}
