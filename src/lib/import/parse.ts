// Reading other apps' exports. Switching apps is the biggest reason people never start, so a
// MyFitnessPal, Cronometer, Lose It! or FatSecret CSV (or any CSV with a date and a calories column) becomes
// diary entries and weigh-ins here. Headers are matched loosely: the apps rename them between export
// paths and languages, and a column we do not recognise is simply left out (unknown, never zero).
import type { NutrientCode, NutrientMap } from '@/lib/nutrients/registry'
import { mealKind } from '@/lib/mealKind'
import { readFatSecret } from './fatsecret'

/** A file with more rows than anyone's diary has: reading stops there instead of filling the memory. */
export class TooManyRows extends Error {}
const MAX_LINES = 200_000
/** no table is this wide; what is beyond is not kept */
const MAX_COLUMNS = 200
/** nor is a name or a number this long */
const MAX_CELL = 10_000

/** The first line with something in it: the header, even under empty lines or a row of separators. */
function firstLine(src: string): string {
  const i = Math.max(src.search(/[^\s,;"]/), 0)
  const from = Math.max(src.lastIndexOf('\n', i), src.lastIndexOf('\r', i)) + 1
  let to = i
  while (to < src.length && src[to] !== '\n' && src[to] !== '\r') to++
  return src.slice(from, to)
}

/**
 * RFC 4180 CSV (also ; or tab separated), quotes and line breaks inside quotes included. Empty rows are left
 * out; `at` says which row of the spreadsheet each one is (1 is the first).
 */
export function parseRows(text: string, maxRows = MAX_LINES): { rows: string[][]; at: number[] } {
  const src = text.replace(/^\ufeff/, '')
  const first = firstLine(src)
  const sep = [',', ';', '\t'].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  const at: number[] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  const add = (text: string) => {
    if (cell.length < MAX_CELL) cell += text.slice(0, MAX_CELL)
  }
  const endCell = () => {
    if (row.length < MAX_COLUMNS) row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some((x) => x && x.trim())) {
      if (rows.length >= maxRows) throw new TooManyRows(`More than ${maxRows} rows`)
      rows.push(row)
      at.push(line)
    }
    row = []
    line++
  }
  // whole stretches at a time: a cell put together letter by letter is slow and takes many times its size
  const special = sep === ',' ? /[",\r\n]/g : sep === ';' ? /[";\r\n]/g : /["\t\r\n]/g
  let i = 0
  while (i < src.length) {
    if (quoted) {
      const q = src.indexOf('"', i)
      const end = q < 0 ? src.length : q
      if (end > i) add(src.slice(i, end))
      if (src[end + 1] === '"') add('"')
      else quoted = false
      i = end + (quoted ? 2 : 1)
      continue
    }
    let end = i
    if (src[i] !== '\n' && src[i] !== '\r' && src[i] !== sep) {
      special.lastIndex = i
      end = special.exec(src)?.index ?? src.length
    }
    if (end > i) add(src.slice(i, end))
    const c = src[end]
    i = end + 1
    if (c === '"') quoted = true
    else if (c === sep) endCell()
    else if (c !== undefined) {
      if (c === '\r' && src[i] === '\n') i++
      // an empty line costs nothing
      if (!row.length && !cell) line++
      else endRow()
    }
  }
  endRow()
  return { rows, at }
}
export const parseCsv = (text: string): string[][] => parseRows(text).rows

export type ImportApp = 'myfitnesspal' | 'cronometer' | 'loseit' | 'fatsecret' | 'lifesum' | 'generic' | 'library'

export interface FoodRow {
  date: string
  /** the other app's meal name, mapped to a slot later */
  meal: string | null
  name: string
  amount: string | null
  nutrients: NutrientMap
}
export interface WeightRow {
  date: string
  kg: number
}
/** A food or recipe of the person's own in the other app: becomes a private food here. */
export interface OwnFoodRow {
  name: string
  brand: string | null
  /** 'g': nutrients per 100 g; 'serving': per portion (a recipe) */
  basisUnit: 'g' | 'serving'
  nutrients: NutrientMap
}
export interface Parsed {
  app: ImportApp
  kind: 'food' | 'weight' | 'foods'
  foods: FoodRow[]
  weights: WeightRow[]
  ownFoods: OwnFoodRow[]
  /** the goal weight the other app kept, if its export has one */
  goalKg: number | null
  /** rows we could not read (bad date, no numbers) */
  skipped: number
  /** recognised nutrient columns, for the preview */
  columns: NutrientCode[]
}

const norm = (h: string) => h.toLowerCase().replaceAll('ß', 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9%]+/g, ' ').trim()

// header (normalised) -> nutrient and the factor from the column's unit to our canonical unit
const NUTRIENT_HEADERS: [RegExp, NutrientCode, number][] = [
  [/^(calories|calories cal|energy kcal|energy cal|energy|kcal|brennwert kcal|kalorien|kalorien kcal|energie kcal|calories kcal|calorie|calorie kcal|energia kcal|calorias|calorias kcal)$/, 'energy', 1],
  [/^(energy kj|brennwert kj|energie kj|energia kj|kj|kilojoules)$/, 'energy', 1 / 4.184],
  [/^(protein|protein g|proteins|eiweiss|eiweiss g|proteine|proteine g|proteines|proteines g|proteinas|proteinas g|proteina|proteina g)$/, 'protein', 1],
  [/^(carbohydrates|carbohydrates g|carbs|carbs g|carbohydrate|kohlenhydrate|kohlenhydrate g|net carbs g|glucides|glucides g|carboidrati|carboidrati g|carbohidratos|carbohidratos g|hidratos de carbono|hidratos de carbono g|carboidratos|carboidratos g)$/, 'carbohydrate', 1],
  [/^(fat|fats|fat g|total fat|fett|fett g|lipides|lipides g|matieres grasses|matieres grasses g|grassi|grassi g|grasas|grasas g|grasa|grasa g|gorduras|gorduras g|lipidos|lipidos g)$/, 'fat', 1],
  [/^(saturated fat|saturated fat g|saturated|sat fat g|gesattigte fettsauren|gesattigte fettsauren g|acides gras satures|acides gras satures g|grassi saturi|grassi saturi g|grasas saturadas|grasas saturadas g|gorduras saturadas|gorduras saturadas g)$/, 'saturated_fat', 1],
  [/^(polyunsaturated fat|polyunsaturated g)$/, 'polyunsaturated_fat', 1],
  [/^(monounsaturated fat|monounsaturated g)$/, 'monounsaturated_fat', 1],
  [/^(trans fat|trans fats g)$/, 'trans_fat', 1],
  [/^(fiber|fiber g|fibre|fibre g|ballaststoffe|ballaststoffe g|fibres|fibres g|fibres alimentaires|fibres alimentaires g|fibra|fibra g|fibras|fibras g)$/, 'fibre', 1],
  [/^(sugar|sugar g|sugars|sugars g|zucker|zucker g|sucres|sucres g|zuccheri|zuccheri g|azucares|azucares g|azucar|azucar g|acucares|acucares g|acucar|acucar g)$/, 'sugars', 1],
  [/^(sodium|sodium mg|natrium mg|sodio mg)$/, 'sodium', 1],
  [/^(potassium|potassium mg)$/, 'potassium', 1],
  [/^(cholesterol|cholesterol mg)$/, 'cholesterol', 1],
  // micronutrients only with a unit in the header: MyFitnessPal's plain "Calcium" is % of daily value
  [/^calcium mg$/, 'calcium', 1],
  [/^iron mg$/, 'iron', 1],
  [/^magnesium mg$/, 'magnesium', 1],
  [/^zinc mg$/, 'zinc', 1],
  [/^vitamin c mg$/, 'vitamin_c', 1],
  [/^vitamin d (ug|µg|mcg)$/, 'vitamin_d', 1],
  [/^vitamin d iu$/, 'vitamin_d', 0.025],
  [/^vitamin b12 (ug|µg|mcg)$/, 'vitamin_b12', 1],
  [/^omega 3 g$/, 'omega3_ala', 1],
  [/^(caffeine mg|caffeine)$/, 'caffeine', 1],
  [/^(alcohol g|alcohol)$/, 'alcohol', 1],
  [/^(water g|water)$/, 'water', 1],
]
const DATE_HEADERS = /^(date|day|datum|tag|jour|data|giorno|fecha|dia)$/
/** a row that sums the day up instead of being something eaten (normalised text) */
const TOTAL_ROW = /^(daily |day |days )?(total|totals|summary|sum|gesamt|summe|tagestotal|total du jour|totale|totale giornaliero|total del dia|total diario|total do dia)$/
const MEAL_HEADERS = /^(meal|group|type|mahlzeit|meal name|repas|pasto|comida|refeicao)$/
const NAME_HEADERS = /^(food name|name|food|description|lebensmittel|aliment|aliments|alimento|alimenti|alimentos|nom|nome|nombre)$/
const AMOUNT_HEADERS = /^(amount|quantity|menge|serving size|quantite|quantita|cantidad|quantidade)$/
const UNIT_HEADERS = /^(units|unit|einheit|unite|unita|unidad|unidade)$/
const WEIGHT_HEADERS = /^(weight|weight kg|weight lbs|body weight|gewicht|gewicht kg|poids|poids kg|peso|peso kg)$/
/** a table in one of these languages writes 03/04 for the 3rd of April; "tag" and "data" are English words too, so they only count as the date's own heading */
const DAY_FIRST = /^(jour|giorno|fecha|dia|datum|repas|pasto|comida|refeicao|mahlzeit|poids|peso|gewicht|aliments?|alimento|alimenti|alimentos|lebensmittel|nom|nome|nombre|menge|quantite|quantita|cantidad|quantidade|kalorien|calorias|eiweiss|kohlenhydrate|glucides|lipides|proteines|proteinas|carboidrati|carbohidratos|carboidratos|hidratos de carbono|grassi|grasas|gorduras)( kg| g| kcal)?$/
/** a column that names something eaten: a weight next to it is the food's, never the person's */
const EATEN_HEADERS = /^(food name|food|lebensmittel|aliments?|alimento|alimenti|alimentos|meal|meal name|mahlzeit|repas|pasto|comida|refeicao)$/
const ENERGY_LIKE = /^(calori|kalori|energ|kcal|kj)/

/** "2026-10-14", "10/14/2026", "14.10.2026", "14/10/2026" -> ISO, or null. */
export function parseDate(v: string, dayFirst: boolean): string | null {
  const s = v.trim().slice(0, 10)
  let y: number, m: number, d: number
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  if (r) [y, m, d] = [+r[1], +r[2], +r[3]]
  else if ((r = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s))) [d, m, y] = [+r[1], +r[2], +r[3]]
  else if ((r = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) [m, d, y] = dayFirst ? [+r[2], +r[1], +r[3]] : [+r[1], +r[2], +r[3]]
  else return null
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null
  // 31.02. does not exist: the date has to survive a round trip
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** "1,234.5", "1'234,5", "12 g" -> number, or null. */
export function parseNumber(v: string): number | null {
  let s = v.trim().replace(/[\s'’]/g, '').replace(/(g|mg|kcal|kj|kg|lbs?)$/i, '')
  if (!s || s === '-' || s === '--') return null
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '') // 1,040 is a thousand and forty
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(',', '.') // 81,9 is a decimal comma
  else s = s.replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** What the headings of a table lack to be read as a diary. */
export function diaryLacks(headings: string[]): { date: boolean; energy: boolean } {
  const head = headings.map(norm)
  const known = (h: string) => NUTRIENT_HEADERS.find(([re]) => re.test(h))?.[1]
  return { date: !head.some((h) => DATE_HEADERS.test(h)), energy: !head.some((h) => known(h) === 'energy') }
}

/** Reads one export file. Returns null when it has no date column or nothing we understand. */
export function readExport(text: string, fileName = ''): Parsed | null {
  // FatSecret's Detailed report is not a flat table: day, meal, food and amount are nested lines
  const fatsecret = readFatSecret(text)
  if (fatsecret) return fatsecret
  const rows = parseCsv(text)
  if (rows.length < 2) return null
  const head = rows[0].map(norm)
  const lifesum = readLifesum(head, rows.slice(1))
  if (lifesum !== undefined) return lifesum
  const col = (re: RegExp) => head.findIndex((h) => re.test(h))
  const date = col(DATE_HEADERS)
  if (date < 0) return null
  const body = rows.slice(1)
  // US apps write month/day. The days themselves settle it when one is above 12; else the language of the table
  const parts = body.flatMap((r) => {
    const m = /^(\d{1,2})\/(\d{1,2})\//.exec(r[date]?.trim() ?? '')
    return m ? [[+m[1], +m[2]]] : []
  })
  const dayFirst = parts.some(([a]) => a > 12) || (!parts.some(([, b]) => b > 12) && (/^(tag|data)$/.test(head[date]) || head.some((h) => DAY_FIRST.test(h))))

  // weigh-ins: a weight column, or Cronometer's biometrics (Metric = Weight, Unit, Amount)
  const metric = col(/^metric$/)
  const weightCol = col(WEIGHT_HEADERS)
  // a weight beside a food is the food's; beside nothing but the day's calories it is the person's
  const ofFood = head.some((h) => EATEN_HEADERS.test(h)) || (head.some((h) => ENERGY_LIKE.test(h)) && col(NAME_HEADERS) >= 0) || col(/^calories|^energy/) >= 0
  if (metric >= 0 || (weightCol >= 0 && !ofFood)) {
    const unitCol = col(UNIT_HEADERS)
    const amountCol = metric >= 0 ? col(/^amount$/) : weightCol
    const lbsHeader = /lbs?$/.test(head[weightCol] ?? '')
    const weights: WeightRow[] = []
    let skipped = 0
    for (const r of body) {
      if (metric >= 0 && !/weight|gewicht|poids|peso/i.test(r[metric] ?? '')) continue
      const d = parseDate(r[date] ?? '', dayFirst)
      const n = parseNumber(r[amountCol] ?? '')
      const lbs = lbsHeader || /lb/i.test(r[unitCol] ?? '')
      const kg = n === null ? null : lbs ? n * 0.45359237 : n
      if (!d || kg === null || kg < 20 || kg > 400) skipped++
      else weights.push({ date: d, kg: Math.round(kg * 10) / 10 })
    }
    if (!weights.length) return null
    return { app: metric >= 0 ? 'cronometer' : 'generic', kind: 'weight', foods: [], weights, ownFoods: [], goalKg: null, skipped, columns: [] }
  }

  const nutrientCols: { i: number; code: NutrientCode; factor: number }[] = []
  head.forEach((h, i) => {
    const hit = NUTRIENT_HEADERS.find(([re]) => re.test(h))
    if (hit && !nutrientCols.some((c) => c.code === hit[1])) nutrientCols.push({ i, code: hit[1], factor: hit[2] })
  })
  if (!nutrientCols.some((c) => c.code === 'energy')) return null
  const meal = col(MEAL_HEADERS)
  const name = col(NAME_HEADERS)
  const amount = col(AMOUNT_HEADERS)
  const unit = col(UNIT_HEADERS)
  const app: ImportApp =
    name >= 0 && head.includes('group') ? 'cronometer' : name < 0 && meal >= 0 ? 'myfitnesspal' : /lose ?it/i.test(fileName) || (head.includes('type') && unit >= 0) ? 'loseit' : 'generic'
  const foods: FoodRow[] = []
  let skipped = 0
  for (const r of body) {
    const d = parseDate(r[date] ?? '', dayFirst)
    const nutrients: NutrientMap = {}
    for (const c of nutrientCols) {
      const n = parseNumber(r[c.i] ?? '')
      if (n !== null && n >= 0) nutrients[c.code] = Math.round(n * c.factor * 100) / 100
    }
    const mealName = meal >= 0 ? r[meal]?.trim() || null : null
    // some exports add a per-day sum ("Total", "Daily Total") among the meals; importing it would count the day twice.
    // Nothing is missing without it, so it is not one of the rows that could not be read
    if (TOTAL_ROW.test(norm(mealName ?? '')) || (name >= 0 && TOTAL_ROW.test(norm(r[name] ?? '')))) continue
    if (!d || nutrients.energy === undefined) {
      skipped++
      continue
    }
    // MyFitnessPal's nutrition export has one row per meal and day, not per food
    const label = name >= 0 && r[name]?.trim() ? r[name].trim() : mealName ? `${appName(app)}: ${mealName}` : appName(app)
    const amt = [amount >= 0 ? r[amount]?.trim() : '', unit >= 0 ? r[unit]?.trim() : ''].filter(Boolean).join(' ')
    foods.push({ date: d, meal: mealName, name: label.slice(0, 200), amount: amt || null, nutrients })
  }
  if (!foods.length) return null
  return { app, kind: 'food', foods, weights: [], ownFoods: [], goalKg: null, skipped, columns: nutrientCols.map((c) => c.code) }
}

// Lifesum's data export (Settings, Account, Download my data) is a folder of CSVs with its own
// column names. Nutrients are for the logged amount in food.csv and recipes.csv (per portion) and
// per 100 g in custom_foods.csv; sodium, potassium and cholesterol are in grams, not milligrams.
const LIFESUM_NUTRIENTS: [string, NutrientCode, number][] = [
  ['calories', 'energy', 1],
  ['protein', 'protein', 1],
  ['carbs', 'carbohydrate', 1],
  ['carbs fiber', 'fibre', 1],
  ['carbs sugar', 'sugars', 1],
  ['fat', 'fat', 1],
  ['fat saturated', 'saturated_fat', 1],
  ['cholesterol', 'cholesterol', 1000],
  ['sodium', 'sodium', 1000],
  ['potassium', 'potassium', 1000],
]

/** Lifesum's export files by their columns; undefined when the file is not one of them. */
function readLifesum(head: string[], body: string[][]): Parsed | null | undefined {
  const has = (...h: string[]) => h.every((x) => head.includes(x))
  const at = (h: string) => head.indexOf(h)
  const cell = (r: string[], h: string) => (at(h) >= 0 ? (r[at(h)] ?? '').trim() : '')
  const nutrientsOf = (r: string[]) => {
    const n: NutrientMap = {}
    for (const [h, code, factor] of LIFESUM_NUTRIENTS) {
      const v = parseNumber(cell(r, h))
      if (v !== null && v >= 0) n[code] = Math.round(v * factor * 100) / 100
    }
    return n
  }
  const columns = LIFESUM_NUTRIENTS.filter(([h]) => head.includes(h)).map(([, c]) => c)
  const base = { app: 'lifesum' as const, foods: [] as FoodRow[], weights: [] as WeightRow[], ownFoods: [] as OwnFoodRow[], goalKg: null as number | null, skipped: 0, columns }

  // food.csv: the diary, one row per logged food
  if (has('date', 'meal type', 'title', 'calories', 'carbs fiber')) {
    const out: Parsed = { ...base, kind: 'food' }
    for (const r of body) {
      const d = parseDate(cell(r, 'date'), false)
      const nutrients = nutrientsOf(r)
      const title = cell(r, 'title')
      if (!d || !title || nutrients.energy === undefined) {
        out.skipped++
        continue
      }
      const brand = cell(r, 'brand')
      const name = (brand ? `${title} (${brand})` : title).slice(0, 200)
      // "1 meal serving" says nothing; anything else ("2 Slice", "150 g") is worth keeping
      const serving = cell(r, 'serving name')
      const qty = parseNumber(cell(r, 'amount'))
      const grams = parseNumber(cell(r, 'amount in grams'))
      const plain = /^meal serving$/i.test(serving) && (qty === null || qty === 1)
      const amount = [plain ? '' : [qty ?? '', serving].filter((x) => x !== '').join(' '), grams ? `${Math.round(grams)} g` : ''].filter(Boolean).join(', ')
      out.foods.push({ date: d, meal: cell(r, 'meal type') || null, name, amount: amount || null, nutrients })
    }
    return out.foods.length ? out : null
  }

  // weighins.csv: weight and the goal weight on every row
  if (has('date', 'weight kg', 'goal weight kg')) {
    const out: Parsed = { ...base, kind: 'weight', columns: [] }
    for (const r of body) {
      const d = parseDate(cell(r, 'date'), false)
      const kg = parseNumber(cell(r, 'weight kg'))
      if (!d || kg === null || kg < 20 || kg > 400) out.skipped++
      else out.weights.push({ date: d, kg: Math.round(kg * 10) / 10 })
      const goal = parseNumber(cell(r, 'goal weight kg'))
      if (goal !== null && goal >= 20 && goal <= 400) out.goalKg = Math.round(goal * 10) / 10
    }
    return out.weights.length || out.goalKg !== null ? out : null
  }

  // custom_foods.csv: the person's own foods, per 100 g
  if (has('foodid', 'title', 'calories', 'fat', 'protein', 'carbs')) {
    const out: Parsed = { ...base, kind: 'foods' }
    for (const r of body) {
      const title = cell(r, 'title')
      let n = nutrientsOf(r)
      // some old foods are stored a hundred times too large (a pita at 17300 kcal); if the
      // macros agree with the energy at a hundredth, that is what was meant
      if ((n.energy ?? 0) > 902) {
        const scaled = Object.fromEntries(Object.entries(n).map(([k, v]) => [k, Math.round((v as number) * 100) / 10000])) as NutrientMap
        n = atwaterAgrees(scaled) ? scaled : {}
      }
      if (!title || n.energy === undefined || n.energy > 902) {
        out.skipped++
        continue
      }
      out.ownFoods.push({ name: title.slice(0, 200), brand: cell(r, 'brand').slice(0, 120) || null, basisUnit: 'g', nutrients: n })
    }
    return out.ownFoods.length ? out : null
  }

  // recipes.csv: one row per ingredient, the recipe's nutrients per portion on each
  if (has('title', 'servings', 'calories', 'ingredient title')) {
    const out: Parsed = { ...base, kind: 'foods' }
    const seen = new Set<string>()
    for (const r of body) {
      const title = cell(r, 'title')
      const n = nutrientsOf(r)
      if (!title || n.energy === undefined) {
        out.skipped++
        continue
      }
      if (seen.has(title)) continue
      seen.add(title)
      out.ownFoods.push({ name: title.slice(0, 200), brand: null, basisUnit: 'serving', nutrients: n })
    }
    return out.ownFoods.length ? out : null
  }
  return undefined
}

/** Energy roughly what protein, carbs and fat add up to (4/4/9 kcal per g). */
function atwaterAgrees(n: NutrientMap): boolean {
  if (n.energy === undefined) return false
  const est = 4 * (n.protein ?? 0) + 4 * (n.carbohydrate ?? 0) + 9 * (n.fat ?? 0)
  return Math.abs(est - n.energy) <= Math.max(20, n.energy * 0.3)
}

export function appName(app: ImportApp): string {
  return app === 'myfitnesspal' ? 'MyFitnessPal' : app === 'cronometer' ? 'Cronometer' : app === 'loseit' ? 'Lose It!' : app === 'fatsecret' ? 'FatSecret' : app === 'lifesum' ? 'Lifesum' : 'Import'
}

/** Their meal name -> one of our slots: by name first, then by time of day words, else snacks. */
export function mapMeal(meal: string | null, slots: { id: string; name: string }[]): string {
  const ids = slots.map((s) => s.id)
  // the usual meal itself, or one of their own that is called like it
  const pick = (id: string) => (ids.includes(id) ? id : (slots.find((x) => mealKind(x.name) === id)?.id ?? null))
  if (meal) {
    const m = norm(meal)
    // a Chinese name has no letters norm() keeps: it is compared as it is written
    const byName = slots.find((s) => (m ? norm(s.name) === m : s.name.trim() === meal.trim()))
    if (byName) return byName.id
    const kind = mealKind(meal)
    if (kind === 'breakfast') return pick('breakfast') ?? ids[0]
    if (kind === 'lunch') return pick('lunch') ?? ids[Math.min(1, ids.length - 1)]
    if (kind === 'dinner') return pick('dinner') ?? ids[Math.min(2, ids.length - 1)]
  }
  return pick('snacks') ?? ids[ids.length - 1]
}
