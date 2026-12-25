// The library file: your own recipes and foods as one CSV (docs/library-import.md, #163). Every row says
// "this much of this", and its numbers are for that amount. A row with a recipe's name on it is one of that
// recipe's ingredients; a row without is a food of your own.
import { parseDecimal } from '@/lib/decimal'
import { nutrientsFor, scaleNutrients, type NutritionBasis } from '@/lib/nutrients/calc'
import { NUTRIENT_BY_CODE, type NutrientCode, type NutrientFlags, type NutrientMap } from '@/lib/nutrients/registry'
import { convertNutrientMass, isMassUnit, isVolumeUnit, KJ_PER_KCAL, MASS_UNITS, SODIUM_TO_SALT, VOLUME_UNITS } from '@/lib/nutrients/units'
import { nutrientField } from '@/modules/sources/csv'
import { MANY, type LibraryFood, type LibraryLine, type LibraryRecipe, type UnreadReason, type UnreadRow } from './library-plan'
import { diaryLacks, parseDate, parseRows } from './parse'
import { readUnit } from './recipe'

export const MAX_RECIPE_LINES = 200
/** rows of one file; more is refused while reading */
export const MAX_LIBRARY_ROWS = 50_000

export interface Library {
  recipes: (LibraryRecipe & { row: number })[]
  foods: (LibraryFood & { row: number })[]
  /** what a line's own numbers say about its ingredient, and what they add up to in kcal, by line id */
  bases: Record<string, NutritionBasis>
  /** the grams, ml or hundredths of a portion those numbers were given for: how much their rounding can hide */
  given: Record<string, number>
  lineEnergy: Record<string, number>
  /** headers nothing is read from */
  ignored: string[]
  /** an energy column without a unit, and how it was read */
  energyAs?: { name: string; unit: 'kcal' | 'kJ' }
  unread: UnreadRow[]
}
/** `rows`: the numbers the file gives for an ingredient, by item key; `rowGiven`: the amount they were given for */
export type MergedLibrary = Library & { rows: Record<string, NutritionBasis>; rowGiven: Record<string, number> }

const LONG = 180
/** The same name whatever its case and spaces. Never empty for a name, and never the name of something every object has. */
export function nameKey(name: string, brand?: string | null): string {
  const one = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
  const full = brand?.trim() ? `${one(name)}\t${one(brand)}` : one(name)
  if (full in {}) return `${full}\t`
  if (full.length <= LONG * 2) return full
  // too long to carry around: its start, and a sum over all of it that tells two of them apart
  let a = 5381
  let b = 52711
  for (let i = 0; i < full.length; i++) {
    a = (a * 33) ^ full.charCodeAt(i)
    b = (b * 31) ^ full.charCodeAt(i)
  }
  return `${full.slice(0, LONG)}\t${full.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

/** Lower case, no accents, every letter of any script kept: "Quantità" -> "quantita", "số lượng" -> "so_luong" */
const slug = (h: string) => h.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/đ/g, 'd').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')
const table = <V extends string>(rows: Record<V, string>) => new Map((Object.entries(rows) as [V, string][]).flatMap(([v, words]) => words.split(' ').map((w) => [w, v] as const)))

type Column = 'recipe' | 'portions' | 'cooked' | 'name' | 'brand' | 'amount' | 'unit' | 'grams'
// as slug() writes them; the words people use in the app's languages
const COLUMNS = table<Column>({
  recipe: 'recipe recipe_name rezept recette ricetta receta receita cong_thuc 食谱 食譜 菜谱',
  portions: 'portions servings portion_count portionen porzioni porciones porcoes khau_phan 份数 份數',
  cooked: 'cooked_weight_g cooked_weight',
  name: 'name food food_name ingredient ingredient_name zutat lebensmittel nom aliment nome ingrediente alimento nombre ten thuc_pham nguyen_lieu 名称 名稱 食物 食材',
  brand: 'brand marke marque marca thuong_hieu 品牌',
  amount: 'amount quantity menge quantite quantita cantidad quantidade so_luong 数量 數量',
  unit: 'unit units einheit unite unita unidad unidade don_vi 单位 單位',
  grams: 'grams weight_g weight gram gramm grammes grammi gramos gramas gewicht poids peso trong_luong 重量',
})
type What = NutrientCode | 'salt'
const NUTRIENT_WORDS = table<'energy' | 'protein' | 'carbohydrate' | 'fat' | 'fibre' | 'sugars' | 'saturated_fat' | 'salt' | 'sodium'>({
  energy: 'energie kalorien brennwert energia calorie calorias nang_luong calo 热量 熱量 能量 卡路里',
  protein: 'eiweiss proteine proteines proteina proteinas dam chat_dam 蛋白质 蛋白質',
  carbohydrate: 'kohlenhydrate kohlenhydrat glucides carboidrati hidratos_de_carbono hidratos carbohidratos carboidratos 碳水化合物 碳水',
  fat: 'fett lipides matieres_grasses grassi grasas grasa lipidos gorduras gordura chat_beo 脂肪',
  fibre: 'ballaststoffe fibres fibra fibras chat_xo 膳食纤维 膳食纖維 纤维 纖維',
  sugars: 'zucker sucres sucre zuccheri zucchero azucares azucar acucares acucar duong 糖',
  saturated_fat: 'gesattigte_fettsauren gesattigtes_fett acides_gras_satures graisses_saturees grassi_saturi acidi_grassi_saturi grasas_saturadas gorduras_saturadas lipidos_saturados chat_beo_bao_hoa 饱和脂肪 飽和脂肪',
  salt: 'salz sel sale sal muoi 盐 鹽 食盐 食鹽',
  sodium: 'natrium sodio natri 钠 鈉',
})

type Mass = 'g' | 'mg' | 'µg'
type NutrientUnit = Mass | 'kcal' | 'kj' | 'iu'
function nutrientUnit(raw: string): NutrientUnit | null {
  const u = raw.trim().toLowerCase().replace(/\.$/, '')
  if (/^(g|grams?|gramm|克)$/.test(u)) return 'g'
  if (/^(mg|毫克)$/.test(u)) return 'mg'
  if (/^([µμ]g|mcg|ug|微克)$/.test(u)) return 'µg'
  if (/^(kcal|cal|千卡|大卡)$/.test(u) || /^(calor(ie|ia)s?|kalorien?)$/.test(slug(u))) return 'kcal'
  if (/^(kj|千焦)$/.test(u)) return 'kj'
  if (/^(iu|ie|ui|i\.e|i\.u)$/.test(u)) return 'iu'
  return null
}
/** What one of `unit` is in the unit the app stores `what` in, or null when that is not certain. */
function factorOf(what: What, unit: NutrientUnit): number | null {
  if (what === 'energy') return unit === 'kcal' ? 1 : unit === 'kj' ? 1 / KJ_PER_KCAL : null
  // international units weigh something different for every vitamin, and only vitamin D has one form
  if (unit === 'iu') return what === 'vitamin_d' ? 0.025 : null
  if (unit === 'kcal' || unit === 'kj') return null
  if (what === 'salt') return convertNutrientMass(1, unit, 'mg') / SODIUM_TO_SALT
  return convertNutrientMass(1, unit, NUTRIENT_BY_CODE[what].unit as Mass)
}
// a plain "Calcium" is as often a percentage as milligrams; these four are not
const PLAIN = new Set<What>(['sodium', 'potassium', 'cholesterol', 'caffeine'])

interface NutrientColumn {
  i: number
  what: What
  /** null: "Energy (kJ/kcal)", the cells say which */
  unit: NutrientUnit | null
  /** the numbers are per 100 g or ml, not for the row's amount */
  per: 'g' | 'ml' | null
  /** "Energie": kcal or kJ, nobody knows until the macros are looked at */
  plain?: boolean
}
const PER_100 = /(?:\/|每|(?<!\p{L})(?:per|pro|je|pour|por|cada|su|tren|trên|moi|mỗi)|^|[\s(-])\s*100\s*(毫升|ml|克|gr?)(?!\p{L})/iu
function nutrientColumn(header: string): Omit<NutrientColumn, 'i'> | null {
  let h = header.replace(/_/g, ' ')
  const p = PER_100.exec(h)
  const per = p ? (/ml|毫升/i.test(p[1]) ? ('ml' as const) : ('g' as const)) : null
  if (p) h = h.replace(PER_100, (m) => (m.startsWith('(') ? ' (' : ' '))
  const units: string[] = []
  h = h.replace(/[([（]([^)\]）]*)[)\]）]?/g, (_, x: string) => {
    if (x.trim() && !/^(total|gesamt)$/i.test(x.trim())) units.push(x.trim())
    return ' '
  })
  const words = h.split(/[\s,;:/]+/).filter(Boolean)
  while (words.length && nutrientUnit(words[words.length - 1])) {
    units.push(words.pop()!)
    if (/^in$/i.test(words[words.length - 1] ?? '')) words.pop()
  }
  const both = units.length === 1 && /^(kj\s*[/|]\s*kcal|kcal\s*[/|]\s*kj)$/i.test(units[0])
  const read = both ? [] : units.map(nutrientUnit)
  if (read.some((u) => u === null || u !== read[0])) return null
  const k = slug(words.join(' '))
  if (/%/.test(h) || k in {}) return null
  const known = NUTRIENT_WORDS.get(k) ?? (k ? nutrientField(k.replace(/_/g, ' ')) : read[0] === 'kcal' || read[0] === 'kj' || both ? 'energy' : undefined)
  if (!known) return null
  const what: What = known === 'energyKj' ? 'energy' : known
  if (both) return what === 'energy' ? { what, unit: null, per } : null
  const canon = what === 'salt' ? 'g' : NUTRIENT_BY_CODE[what].unit
  const unit = read[0] ?? (known === 'energyKj' ? 'kj' : canon)
  if (!read.length && (canon === 'mg' || canon === 'µg') && !PLAIN.has(what)) return null
  return factorOf(what, unit) === null ? null : { what, unit, per, plain: what === 'energy' && !read.length && /^(energ|brennwert|nang_luong|能量|热量|熱量)/.test(k) }
}

const FRACTIONS: Record<string, number> = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8 }
interface Quantity {
  n: number | null
  word: string
  /** something is there, but not one number and a word: "3-4", "2 x 150 g" */
  bad: boolean
}
/** a header that names its unit: "Menge (g)", "amount_ml" */
function unitInHeader(header: string): { column: Column; unit: string } | null {
  const m = /^(.*?)[\s_,]*[([]?\s*([^\s()[\]_,]+)\s*[)\]]?$/.exec(header.trim())
  const column = m && COLUMNS.get(slug(m[1]))
  const u = column && readUnit(m[2])
  if (!u || !column || (column !== 'amount' && !((column === 'grams' || column === 'cooked') && isMassUnit(u.unit)))) return null
  return { column, unit: m[2] }
}
// "Sale" is Italian salt and an English price, "sel" and "sal" are short enough to be anything
const SHORT_SALT = /^(sale|sal|sel)$/
const ROMANCE: Record<string, RegExp> = {
  sel: /^(recette|nom|marque|quantite|unite|poids|energie|proteines?|glucides|lipides|fibres|sucres?)(_|$)/,
  sale: /^(ricetta|nome|marca|quantita|unita|peso|energia|proteine|carboidrati|grassi|zuccheri|fibre)(_|$)/,
  sal: /^(receta|receita|nombre|nome|marca|cantidad|quantidade|unidade?|peso|energia|calorias|proteinas?|carboidratos|carbohidratos|hidratos|grasas?|gorduras?|fibras?)(_|$)/,
}
// a day under a header nobody knows is a diary when the header speaks of eating, or is only the word "day"
const DIARY_HEADER = /(^|_)(meal|eaten|logged|mahlzeit|gegessen|repas|mange|pasto|mangiato|comida|comido|refeicao|bua_an)(_|$)|^(date|day|datum|tag|jour|fecha|giorno|data|dia|ngay|日期)$/

/** "150 g", "1/2", "1½", "1.2E+3" -> the number and the word behind it. */
function quantity(raw: string, locale: string): Quantity {
  const s = raw.trim().replace(/^(ca\.?|circa|approx\.?|about|etwa|env\.?|[~≈])\s*(?=\d)/i, '')
  const out = (n: number | null | undefined, word = ''): Quantity => {
    const w = word.trim()
    const ok = n !== null && n !== undefined && Number.isFinite(n) && !/\d|^[-–—~+%/]/.test(w)
    return ok ? { n, word: w, bad: false } : { n: null, word: '', bad: s !== '' }
  }
  if (/^\d+(?:[.,]\d+)?e[+-]?\d{1,3}$/i.test(s)) return out(Number(s.replace(',', '.')))
  const vulgar = /^(\d*)\s*([½⅓⅔¼¾⅕⅛⅜⅝⅞])(.*)$/.exec(s)
  if (vulgar) return out(Number(vulgar[1] || 0) + FRACTIONS[vulgar[2]], vulgar[3])
  const frac = /^(?:(\d+)\s+)?(\d+)\s*[/⁄]\s*([1-9]\d*)(?!\d)(.*)$/.exec(s)
  if (frac) return out(Number(frac[1] ?? 0) + Number(frac[2]) / Number(frac[3]), frac[4])
  const m = /^(\d[\d.,'’\s]*)(.*)$/.exec(s)
  if (!m) return out(null)
  const num = m[1].trim()
  // a space or an apostrophe stands between thousands, or it is two numbers
  if (/[\s'’]/.test(num) && !/^\d{1,3}(?:[\s'’]\d{3})+(?:[.,]\d+)?$/.test(num)) return out(null)
  return out(parseDecimal(num, locale), m[2])
}
/** A weight in grams: "1450", "1,45 kg". */
function weight(raw: string, locale: string, unit = 'g'): { g: number | null; bad: boolean } {
  const q = quantity(raw, locale)
  if (q.n === null) return { g: null, bad: q.bad }
  const u = readUnit(q.word || unit)
  return u && isMassUnit(u.unit) ? { g: q.n * u.factor * MASS_UNITS[u.unit], bad: false } : { g: null, bad: true }
}
// how tables write "not known"; a trace is not a number either
const UNKNOWN = /^(|[-–—?.]+|n\/?a\.?|k\.?\s?a\.?|unknown|unbekannt|tr\.?|traces?|spuren)$/i
/** One nutrient cell in the app's unit; null when it is empty, 'bad' when it cannot be read. */
function nutrientValue(raw: string, c: NutrientColumn, locale: string): number | null | 'bad' {
  let s = raw.trim()
  if (UNKNOWN.test(s)) return null
  if (c.what === 'energy') {
    // "800 kJ / 190 kcal": one energy, said twice
    const pair = /^([^a-z]+)(kj|kcal)[\s/|,;(]+([^a-z]+)(kj|kcal)\s*\)?$/i.exec(s)
    if (pair && pair[2].toLowerCase() !== pair[4].toLowerCase()) s = pair[2].toLowerCase() === 'kcal' ? pair[1] + pair[2] : pair[3] + pair[4]
  }
  const q = quantity(s, locale)
  const unit = q.word ? nutrientUnit(q.word) : c.unit
  const f = unit && factorOf(c.what, unit)
  return q.n === null || !f ? 'bad' : q.n * f
}

const round = (n: number) => Math.round(n * 1000) / 1000
const roundAll = (n: NutrientMap) => Object.fromEntries(Object.entries(n).map(([k, v]) => [k, round(v as number)])) as NutrientMap

type Amount = Pick<LibraryLine, 'amount' | 'unit' | 'word' | 'grams'>
const millilitres = (q: Amount) => (q.unit && q.amount && isVolumeUnit(q.unit) ? q.amount * VOLUME_UNITS[q.unit] : null)
const saidGrams = (q: Amount) => (q.unit && q.amount && isMassUnit(q.unit) ? q.amount * MASS_UNITS[q.unit] : null)
/** honey and syrup weigh 1.4 times their volume, and hardly any food more */
const MAX_DENSITY = 1.7

/** Numbers per 100 g or ml, if a food can have them. `of`: the amount they were given for, whose rounding is forgiven. */
function plausible(basis: NutritionBasis, of: number): NutritionBasis | UnreadReason {
  const nutrients = roundAll(basis.nutrients)
  if (basis.basisUnit === 'serving') return { ...basis, nutrients }
  // pure fat is 900 kcal per 100 g: more than that is a weight or a number in the wrong place
  const over = nutrients.energy! - 902
  if (over > 0) {
    // a spoon of oil rounded to whole numbers gets there too
    if ((over * of) / 100 > 5 && !(of <= 30 && over <= 90)) return 'tooHigh'
    nutrients.energy = 902
  }
  // and 100 g cannot hold more than 100 g of anything (100 ml of syrup can)
  const most = basis.basisUnit === 'g' ? 100 : 100 * MAX_DENSITY
  for (const [code, v] of Object.entries(nutrients) as [NutrientCode, number][]) {
    if (code === 'energy') continue
    const unit = NUTRIENT_BY_CODE[code].unit as Mass
    const g = convertNutrientMass(v, unit, 'g')
    if (g <= most) continue
    if (((g - most) * of) / 100 > 0.5) return 'tooMuch'
    nutrients[code] = convertNutrientMass(most, 'g', unit)
  }
  return { ...basis, nutrients }
}

/** A row's numbers as a food: per 100 g or ml when the row says how much that is, else per portion. */
function asFood(q: Amount, n: NutrientMap): NutritionBasis | UnreadReason {
  if (!Object.keys(n).length) return 'numbers'
  if (n.energy === undefined) return 'energy'
  if (!q.unit && !q.word && (q.amount ?? 0) >= MANY && q.grams !== q.amount) return 'unit'
  const serving = (quantity: number, unit: 'g' | 'ml' | 'serving', label: string) => ({ servings: [{ id: 's1', label: label.slice(0, 80), quantity: round(quantity), unit }], defaultServingId: 's1' })
  const ml = millilitres(q)
  if (ml) return plausible({ basisUnit: 'ml', nutrients: scaleNutrients(n, 100 / ml), density: q.grams ? round(q.grams / ml) : null, ...(round(ml) === 100 ? {} : serving(ml, 'ml', `${round(ml)} ml`)) }, ml)
  const said = q.unit && q.amount ? nutrientsFor({ basisUnit: 'g', nutrients: {} }, { amount: q.amount, unit: q.unit }).basisQuantity : null
  // "100 g" with other grams beside it: the numbers are for the 100 g, the grams are what one portion weighs
  if (said) return plausible({ basisUnit: 'g', nutrients: scaleNutrients(n, 100 / said), ...(round(q.grams ?? said) === 100 ? {} : serving(q.grams ?? said, 'g', `${round(q.grams ?? said)} g`)) }, said)
  // a count ("2 slices, 60 g"): the food per 100 g, with one slice as its portion
  if (q.grams) return plausible({ basisUnit: 'g', nutrients: scaleNutrients(n, 100 / q.grams), ...serving(q.grams / (q.amount ?? 1), 'g', q.word || 'portion') }, q.grams)
  return plausible({ basisUnit: 'serving', nutrients: scaleNutrients(n, 1 / (q.amount ?? 1)), ...serving(1, 'serving', q.word || 'portion') }, 1)
}

const TOTAL = /^(total|totals|gesamt|summe|sum)$/i
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trim()}…` : s)

interface Totals {
  row: number
  q: Amount
  n: NutrientMap
  /** what the row gives per 100 g */
  n100: NutrientMap
}
interface Body {
  recipes: Library['recipes']
  foods: Library['foods']
  bases: Library['bases']
  given: Library['given']
  energyAs?: Library['energyAs']
  lineEnergy: Library['lineEnergy']
  unread: UnreadRow[]
  /** rows with more in them than a food can hold: the numbers were read the wrong way, or are wrong */
  impossible: number
}

/** Reads one library file; null when the columns are not those of one. `file` keeps the rows of several files apart. */
export function readLibrary(text: string, file = 0): Library | null {
  // Excel writes the separator on a line of its own when asked to
  const src = text.replace(/^\ufeff?sep=.\r?\n/i, '')
  const { rows, at } = parseRows(src, MAX_LIBRARY_ROWS + 1)
  if (!rows.length) return null
  const [head, ...body] = rows
  const cols: Partial<Record<Column, number>> = {}
  const units: Partial<Record<Column, string>> = {}
  let nutrients: NutrientColumn[] = []
  const unused: number[] = []
  head.forEach((h, i) => {
    if (!h.trim()) return
    const c = COLUMNS.get(slug(h))
    const w = c ? null : unitInHeader(h)
    const short = SHORT_SALT.exec(slug(h))
    const n = c || w || (short && !head.some((x) => ROMANCE[short[0]].test(slug(x)))) ? null : nutrientColumn(h)
    if (c && cols[c] === undefined) cols[c] = i
    else if (w && cols[w.column] === undefined) {
      cols[w.column] = i
      units[w.column] = w.unit
    }
    else if (n) nutrients.push({ i, ...n })
    else unused.push(i)
  })
  if (cols.name === undefined || (cols.recipe === undefined && !nutrients.some((c) => c.what === 'energy'))) return null
  // one column for each nutrient and unit, and an energy that says its unit before one that does not
  const sure = nutrients.some((c) => c.what === 'energy' && !c.plain)
  const taken = new Set<string>()
  nutrients = nutrients.filter((c) => {
    const k = `${c.what} ${c.unit} ${c.per}`
    if (!taken.has(k) && !(c.plain && sure)) return taken.add(k)
    unused.push(c.i)
    return false
  })
  unused.sort((a, b) => a - b)
  // days in a column under a name nobody knows: a diary is not a list of foods
  if (cols.recipe === undefined)
    for (const i of unused) {
      const seen = body.slice(0, 50).map((r) => (r[i] ?? '').trim()).filter(Boolean)
      if (seen.length && seen.filter((v) => parseDate(v, true) ?? parseDate(v, false)).length > seen.length / 2 && (DIARY_HEADER.test(slug(head[i])) || repeats(body, cols.name, i))) {
        // say which column needs another name, and what it is called now
        const lacks = diaryLacks(head)
        const energy = nutrients.find((c) => c.what === 'energy')
        // energy per 100 g is not what was eaten: renaming that column would bring in wrong numbers
        const only: UnreadReason = lacks.date === lacks.energy || !energy || (lacks.energy && energy.per) ? 'diary' : lacks.date ? 'diaryDate' : 'diaryEnergy'
        const column = only === 'diaryEnergy' && energy ? energy.i : i
        return { recipes: [], foods: [], bases: {}, given: {}, lineEnergy: {}, ignored: [], unread: [{ row: at[0], name: cut(head[column].trim(), 60), reason: only }] }
      }
    }
  const ignored = unused.map((i) => cut(head[i].trim(), 60))
  if (!body.length) return { recipes: [], foods: [], bases: {}, given: {}, lineEnergy: {}, ignored, unread: [{ row: at[0], name: '', reason: 'noRows' }] }
  // kcal before kJ, sodium before salt, when a file has both
  const rank = (c: NutrientColumn) => (c.what === 'salt' || (c.what === 'energy' && c.unit !== 'kcal') ? 1 : 0) + (c.per ? 2 : 0)
  nutrients.sort((a, b) => rank(a) - rank(b))

  // is 1,234 a thousand or one and a bit? A number that can only be read one way settles it for the file
  const numeric = [...nutrients.map((c) => c.i), ...(['amount', 'grams', 'cooked', 'portions'] as const).flatMap((c) => cols[c] ?? [])]
  const has = (re: RegExp) => body.some((r) => numeric.some((i) => re.test((r[i] ?? '').trim())))
  const comma = has(/^(\d+,(\d{1,2}|\d{4,})|0,\d+|\d{1,3}(\.\d{3})+,\d+)(\D|$)/)
  const dot = has(/^(\d+\.(\d{1,2}|\d{4,})|0\.\d+|\d{1,3}(,\d{3})+\.\d+)(\D|$)/)
  const locale = comma !== dot ? (comma ? 'de' : 'en') : /^[^\r\n]*[;\t]/.test(src.trimStart()) ? 'de' : 'en'
  let read = readBody(body, at.slice(1), cols, units, nutrients, locale, file)
  // nothing settled it: then the reading that leaves fewer impossible foods is the right one
  if (comma === dot && read.impossible) {
    const other = readBody(body, at.slice(1), cols, units, nutrients, locale === 'de' ? 'en' : 'de', file)
    if (other.impossible < read.impossible) read = other
  }
  const { impossible: _, ...out } = read
  return { ...out, energyAs: out.energyAs && { ...out.energyAs, name: cut(head[nutrients.find((c) => c.plain)!.i].trim(), 60) }, ignored }
}

/** The same food on more than one day: something eaten, not a list of foods. */
function repeats(body: string[][], name: number, date: number): boolean {
  const days = new Map<string, string>()
  return body.some((r) => {
    const [n, d] = [nameKey(r[name] ?? ''), (r[date] ?? '').trim()]
    if (!n || !d) return false
    const before = days.get(n)
    days.set(n, before ?? d)
    return before !== undefined && before !== d
  })
}

/** Whether an energy column without a unit is in kJ: its numbers are four times what the macros add up to, not about the same. */
function looksLikeKj(body: string[][], energy: NutrientColumn, nutrients: NutrientColumn[], locale: string): boolean {
  const macro = (what: What) => nutrients.find((c) => c.what === what && c.per === energy.per)
  const macros = [[macro('protein'), 4], [macro('carbohydrate'), 4], [macro('fat'), 9]] as const
  let kj = 0
  let kcal = 0
  for (const r of body) {
    const e = quantity(r[energy.i] ?? '', locale)
    if (e.n === null || e.word) continue
    let sum = 0
    for (const [c, f] of macros) {
      const v = c ? nutrientValue(r[c.i] ?? '', c, locale) : null
      sum += typeof v === 'number' ? v * f : NaN
    }
    const ratio = e.n / sum
    if (ratio >= 3 && ratio <= 5.6) kj++
    else if (ratio >= 0.6 && ratio <= 1.7) kcal++
  }
  return kj > kcal
}

/** "1 cup (240 ml)", "2 slices (50 g)": what stands in the brackets, when it says how much the rest is. */
function inBrackets(text: string, locale: string): { rest: string; g: number | null; ml: number | null } | null {
  const m = /^([^()]*\p{L}[^()]*)\(([^()]*\d[^()]*)\)$/u.exec(text)
  const q = m && quantity(m[2], locale)
  const u = q?.n && q.word ? readUnit(q.word) : null
  if (!m || !q?.n || !u) return null
  return { rest: m[1].trim(), g: isMassUnit(u.unit) ? q.n * u.factor * MASS_UNITS[u.unit] : null, ml: isVolumeUnit(u.unit) ? q.n * u.factor * VOLUME_UNITS[u.unit] : null }
}

function readBody(body: string[][], at: number[], cols: Partial<Record<Column, number>>, units: Partial<Record<Column, string>>, nutrients: NutrientColumn[], locale: string, file: number): Body {
  const cell = (r: string[], c: Column) => (cols[c] === undefined ? '' : (r[cols[c]!] ?? '').trim())
  const out: Body = { recipes: [], foods: [], bases: {}, given: {}, lineEnergy: {}, unread: [], impossible: 0 }
  const plain = nutrients.find((c) => c.plain)
  if (plain) {
    const kj = looksLikeKj(body, plain, nutrients, locale)
    out.energyAs = { name: '', unit: kj ? 'kJ' : 'kcal' }
    if (kj) nutrients = nutrients.map((c) => (c.plain ? { ...c, unit: 'kj' as const } : c))
  }
  const recipes = new Map<string, LibraryRecipe & { row: number; portionsText: string | null; totals: Totals | null }>()
  const foodKeys = new Set<string>()
  const checked = (b: NutritionBasis | UnreadReason) => {
    if (b === 'tooHigh' || b === 'tooMuch') out.impossible++
    return b
  }
  body.forEach((r, i) => {
    const row = at[i]
    const recipeName = cell(r, 'recipe')
    const fullName = cell(r, 'name')
    const fullBrand = cell(r, 'brand')
    const name = cut(fullName, 200)
    const brand = cut(fullBrand, 120) || null
    const bad = (reason: UnreadReason, text?: string) => out.unread.push({ row, name: name || cut(recipeName, 120), reason, ...(text ? { cell: cut(text, 40) } : {}) })
    // cells that are not one number: what they would have said stays unknown
    const cells: string[] = []

    const aside = inBrackets(cell(r, 'amount'), locale) ?? inBrackets(cell(r, 'unit'), locale)
    const amountCell = aside && cell(r, 'amount').endsWith(')') ? aside.rest : cell(r, 'amount')
    const unitCell = aside && cell(r, 'unit').endsWith(')') ? aside.rest : cell(r, 'unit')
    const a = quantity(amountCell, locale)
    // "1 kg" with "g" beside it, or "2 piece" under "Amount (g)"
    const said = [unitCell, a.word, a.n ? (units.amount ?? '') : ''].filter(Boolean)
    const u = readUnit(said[0] ?? '')
    const same = (x: ReturnType<typeof readUnit>) => x?.unit === u?.unit && x?.factor === u?.factor
    const clash = said.slice(1).some((x) => !!readUnit(x) && !same(readUnit(x)))
    const badAmount = a.bad || clash
    const w = weight(cell(r, 'grams'), locale, units.grams)
    if (w.bad) cells.push(cell(r, 'grams'))
    const q: Amount = badAmount
      ? { amount: null, unit: null, word: [cell(r, 'amount'), unitCell].filter(Boolean).join(' ').slice(0, 60), grams: w.g || null }
      : { amount: a.n ? round(a.n * (u?.factor ?? 1)) || null : null, unit: u?.unit ?? null, word: u ? '' : (unitCell || a.word).slice(0, 60), grams: w.g || null }
    if (aside && !badAmount && !(q.unit && isMassUnit(q.unit))) {
      if (aside.g) q.grams ??= round(aside.g)
      if (aside.ml) Object.assign(q, { amount: round(aside.ml), unit: 'ml', word: '' })
    }
    const ml = millilitres(q)
    if (ml && q.grams && q.grams / ml > MAX_DENSITY) {
      cells.push(cell(r, 'grams'))
      q.grams = null
    }

    const n: NutrientMap = {}
    const n100: NutrientMap = {}
    let per: 'g' | 'ml' = 'g'
    let badEnergy: string | null = null
    for (const c of nutrients) {
      const code = c.what === 'salt' ? 'sodium' : c.what
      if (n[code] !== undefined || n100[code] !== undefined) continue
      const text = r[c.i] ?? ''
      const v = nutrientValue(text, c, locale)
      if (v === 'bad') {
        if (code === 'energy') badEnergy ??= text.trim()
        else cells.push(text.trim())
      } else if (v !== null) {
        const amount = c.per === 'ml' ? ml : c.per === 'g' ? (saidGrams(q) ?? q.grams) : 100
        if (amount) n[code] = round((v * amount) / 100)
        else {
          n100[code] = v
          per = c.per!
        }
      }
    }
    if (n.energy !== undefined || n100.energy !== undefined) badEnergy = null
    // per 100 g is a food whatever the row's amount is; numbers for two different amounts are not
    const food = (): NutritionBasis | UnreadReason => {
      if (!Object.keys(n100).length) return checked(asFood(q, n))
      if (Object.keys(n).length) return 'unit'
      return n100.energy === undefined ? 'energy' : checked(plausible({ basisUnit: per, nutrients: n100 }, 100))
    }

    if (!recipeName) {
      if (!name) return void bad('name')
      if (badAmount) return void bad('cell', cell(r, 'amount'))
      if (badEnergy !== null) return void bad('cell', badEnergy)
      const basis = food()
      if (typeof basis === 'string') return void bad(basis)
      const key = nameKey(fullName, fullBrand)
      if (foodKeys.has(key)) return void bad('twice')
      foodKeys.add(key)
      for (const c of cells.slice(0, 3)) bad('part', c)
      return void out.foods.push({ row, key, name, brand, basis })
    }

    if (badEnergy !== null) cells.push(badEnergy)
    const key = nameKey(recipeName)
    let rec = recipes.get(key)
    if (!rec) recipes.set(key, (rec = { row, key, name: cut(recipeName, 120), portions: 1, portionsText: null, cookedWeightG: null, lines: [], whole: null, totals: null }))
    rec.portionsText ??= cell(r, 'portions') || null
    const cooked = weight(cell(r, 'cooked'), locale, units.cooked)
    if (cooked.bad) cells.push(cell(r, 'cooked'))
    rec.cookedWeightG ??= cooked.g ? round(cooked.g) : null
    for (const c of cells.slice(0, 3)) bad('part', c)
    if (!name || TOTAL.test(name)) {
      if (Object.keys(n).length || Object.keys(n100).length) rec.totals ??= { row, q, n, n100 }
      return
    }
    const line: LibraryLine = { id: `${file}:${row}`, row, item: nameKey(fullName, fullBrand), name, brand, ...q }
    rec.lines.push(line)
    if (n.energy !== undefined) out.lineEnergy[line.id] = n.energy
    const basis = q.amount || q.grams || Object.keys(n100).length ? food() : 'numbers'
    if (typeof basis !== 'string') {
      out.bases[line.id] = basis
      out.given[line.id] = Object.keys(n100).length ? Infinity : (ml ?? saidGrams(q) ?? q.grams ?? (q.amount ?? 1) * 100)
    }
  })

  for (const { portionsText, totals, ...rec } of recipes.values()) {
    const bad = (reason: UnreadReason, at = rec.row) => out.unread.push({ row: at, name: rec.name, reason })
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
      const { q } = totals
      const portionG = rec.cookedWeightG ? rec.cookedWeightG / rec.portions : null
      const per100 = Object.keys(totals.n100).length > 0
      const grams = saidGrams(q)
      const count = per100 || (q.amount === null && !q.word) ? rec.portions : q.unit === null ? q.amount : grams && portionG ? grams / portionG : null
      const n = !per100 ? totals.n : rec.cookedWeightG && !Object.keys(totals.n).length ? scaleNutrients(totals.n100, rec.cookedWeightG / 100) : null
      const whole = count && n ? checked(asFood({ amount: count, unit: null, word: 'portion', grams: portionG ? portionG * count : null }, n)) : 'totals'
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
  return out
}

/**
 * Two sets of numbers that are not the same food: dry rice and cooked rice. `ofA`, `ofB`: the amounts they were given
 * for. Whole numbers hide half a gram and a few kcal, which is little in a plate and everything in a pinch.
 */
export function disagree(a: NutritionBasis, b: NutritionBasis, ofA = Infinity, ofB = Infinity): boolean {
  if (a.basisUnit !== b.basisUnit) return true
  const hidden = 100 / ofA + 100 / ofB
  const far = (x: number | undefined, y: number | undefined, least: number, rounding: number) =>
    x !== undefined && y !== undefined && Math.abs(x - y) > Math.max(least, 0.25 * Math.max(x, y), rounding * hidden)
  return far(a.nutrients.energy, b.nutrients.energy, 25, 3) || (['protein', 'carbohydrate', 'fat'] as const).some((c) => far(a.nutrients[c], b.nutrients[c], 5, 0.5))
}

/**
 * Several files as one library; a recipe or food that was in an earlier one counts once. Rows of one name whose
 * numbers disagree are different ingredients: each gets its own item, so none is given another one's numbers.
 */
export function mergeLibraries(list: Library[]): MergedLibrary {
  const out: MergedLibrary = { recipes: [], foods: [], bases: {}, given: {}, lineEnergy: {}, ignored: [...new Set(list.flatMap((l) => l.ignored))], energyAs: list.find((l) => l.energyAs)?.energyAs, unread: [], rows: {}, rowGiven: {} }
  const recipes = new Set<string>()
  const foods = new Set<string>()
  for (const l of list) {
    for (const u of l.unread) out.unread.push(u)
    const first = <X extends { key: string; row: number; name: string }>(seen: Set<string>, x: X) => {
      if (seen.has(x.key)) return void out.unread.push({ row: x.row, name: x.name, reason: 'twice' })
      seen.add(x.key)
      return x
    }
    for (const r of l.recipes) if (first(recipes, r)) out.recipes.push(r)
    for (const f of l.foods) if (first(foods, f)) out.foods.push(f)
    Object.assign(out.bases, l.bases)
    Object.assign(out.given, l.given)
    Object.assign(out.lineEnergy, l.lineEnergy)
  }
  const kinds = new Map<string, { basis: NutritionBasis; of: number }[]>()
  const kindOf = new Map<string, number>()
  // the biggest amounts first: their numbers are the exact ones, and a pinch goes with whatever it is closest to
  const known = out.recipes.flatMap((r) => r.lines.filter((l) => out.bases[l.id])).sort((a, b) => (out.given[a.id] === out.given[b.id] ? 0 : out.given[b.id] - out.given[a.id]))
  for (const l of known) {
    const [basis, of] = [out.bases[l.id], out.given[l.id]]
    let list = kinds.get(l.item)
    if (!list) kinds.set(l.item, (list = []))
    let best = -1
    let gap = Infinity
    // past a few dozen nobody means one food any more, and comparing them all would take forever
    if (list.length < 50)
      list.forEach((k, i) => {
        const d = Math.abs((k.basis.nutrients.energy ?? 0) - (basis.nutrients.energy ?? 0))
        if (d < gap && !disagree(k.basis, basis, k.of, of)) [best, gap] = [i, d]
      })
    kindOf.set(l.id, best < 0 ? list.push({ basis, of }) - 1 : best)
  }
  out.recipes = out.recipes.map((r) => ({
    ...r,
    lines: r.lines.map((l) => {
      const known = kinds.get(l.item)
      if (!known) return l
      const kind = kindOf.get(l.id) ?? (known.length === 1 ? 0 : null)
      // several kinds, and this line does not say which one it is
      if (kind === null) return l
      const item = known.length === 1 ? l.item : `${l.item}\t\t${kind + 1}`
      out.rows[item] = known[kind].basis
      out.rowGiven[item] = known[kind].of
      return { ...l, item }
    }),
  }))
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
