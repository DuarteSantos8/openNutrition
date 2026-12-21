// Which units the user can pick for a food, in the order they appear.
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import type { T } from '@/i18n'

export interface UnitOption {
  value: string
  label: string
}

// USDA and Open Food Facts describe portions in English ("1 cup", "1 reference serving"); in a
// German or Portuguese UI these words read as noise. Whole words only, so brand names stay as they are.
const DE_WORDS: [RegExp, string][] = [
  [/\breference serving\b/gi, 'Referenzportion'], [/\bservings?\b/gi, 'Portion'], [/\bcups?\b/gi, 'Tasse'], [/\btbsp\b|\btablespoons?\b/gi, 'EL'],
  [/\btsp\b|\bteaspoons?\b/gi, 'TL'], [/\bfl oz\b/gi, 'fl oz'], [/\bslices?\b/gi, 'Scheibe'], [/\bpieces?\b|\bpcs?\b/gi, 'Stück'], [/\bextra large\b/gi, 'sehr gross'], [/\blarge\b/gi, 'gross'],
  [/\bmedium\b/gi, 'mittel'], [/\bsmall\b/gi, 'klein'], [/\bwhole\b/gi, 'ganz'], [/\bcontainer\b/gi, 'Becher'], [/\bpackage\b|\bpackets?\b/gi, 'Packung'],
  [/\bbars?\b/gi, 'Riegel'], [/\bscoops?\b/gi, 'Messlöffel'], [/\bcapsules?\b/gi, 'Kapsel'], [/\bsoftgels?\b/gi, 'Weichkapsel'], [/\btablets?\b/gi, 'Tablette'], [/\bgumm(y|ies)\b/gi, 'Gummi'],
  [/\bcans?\b/gi, 'Dose'], [/\bbottles?\b/gi, 'Flasche'], [/\bglass(es)?\b/gi, 'Glas'], [/\bbowls?\b/gi, 'Schale'], [/\bstalks?\b/gi, 'Stange'], [/\bleaf|leaves\b/gi, 'Blatt'],
  [/\bclove\b/gi, 'Zehe'], [/\bfruit\b/gi, 'Frucht'], [/\begg\b/gi, 'Ei'], [/\bchopped\b/gi, 'gehackt'], [/\bsliced\b/gi, 'geschnitten'], [/\bdiced\b/gi, 'gewürfelt'], [/\bcooked\b/gi, 'gekocht'],
]

// Portuguese, both variants. Gender and number are settled while the label is still English, where a
// plural is plain to see ("cups" vs "cup"): an abbreviation like xíc. has no plural to tell it by.
// Cup, tablespoon and teaspoon take each country's recipe words (xíc., col. sopa in Brazil; chávena,
// c. sopa in Portugal); they are the same 240, 15 and 5 ml as in the USDA data, so only the words change.
interface PtNoun {
  en: [singular: string[], plural: string[]]
  br: [singular: string, plural: string]
  pt?: [singular: string, plural: string]
  feminine: boolean
  ptFeminine?: boolean
}
const PT_NOUNS: PtNoun[] = [
  { en: [['reference serving'], ['reference servings']], br: ['porção de referência', 'porções de referência'], feminine: true },
  { en: [['serving'], ['servings']], br: ['porção', 'porções'], feminine: true },
  { en: [['cup'], ['cups']], br: ['xíc.', 'xíc.'], pt: ['chávena', 'chávenas'], feminine: true },
  { en: [['tbsp', 'tablespoon'], ['tablespoons']], br: ['col. sopa', 'col. sopa'], pt: ['c. sopa', 'c. sopa'], feminine: true },
  { en: [['tsp', 'teaspoon'], ['teaspoons']], br: ['col. chá', 'col. chá'], pt: ['c. chá', 'c. chá'], feminine: true },
  { en: [['slice'], ['slices']], br: ['fatia', 'fatias'], feminine: true },
  { en: [['piece', 'pc'], ['pieces', 'pcs']], br: ['pedaço', 'pedaços'], feminine: false },
  { en: [['container'], ['containers']], br: ['pote', 'potes'], pt: ['embalagem', 'embalagens'], feminine: false, ptFeminine: true },
  { en: [['package', 'packet'], ['packages', 'packets']], br: ['pacote', 'pacotes'], pt: ['embalagem', 'embalagens'], feminine: false, ptFeminine: true },
  { en: [['bar'], ['bars']], br: ['barra', 'barras'], feminine: true },
  { en: [['scoop'], ['scoops']], br: ['medida', 'medidas'], feminine: true },
  { en: [['capsule'], ['capsules']], br: ['cápsula', 'cápsulas'], feminine: true },
  { en: [['softgel'], ['softgels']], br: ['cápsula gelatinosa', 'cápsulas gelatinosas'], pt: ['cápsula mole', 'cápsulas moles'], feminine: true },
  { en: [['tablet'], ['tablets']], br: ['comprimido', 'comprimidos'], feminine: false },
  { en: [['gummy'], ['gummies']], br: ['goma', 'gomas'], feminine: true },
  { en: [['can'], ['cans']], br: ['lata', 'latas'], feminine: true },
  { en: [['bottle'], ['bottles']], br: ['garrafa', 'garrafas'], feminine: true },
  { en: [['glass'], ['glasses']], br: ['copo', 'copos'], feminine: false },
  { en: [['bowl'], ['bowls']], br: ['tigela', 'tigelas'], pt: ['taça', 'taças'], feminine: true },
  { en: [['stalk'], ['stalks']], br: ['talo', 'talos'], feminine: false },
  { en: [['leaf'], ['leaves']], br: ['folha', 'folhas'], feminine: true },
  { en: [['clove'], ['cloves']], br: ['dente', 'dentes'], feminine: false },
  { en: [['fruit'], ['fruits']], br: ['fruta', 'frutas'], feminine: true },
  { en: [['egg'], ['eggs']], br: ['ovo', 'ovos'], feminine: false },
]
// masculine singular, feminine singular, masculine plural, feminine plural
const PT_SIZES: Record<string, [string, string, string, string]> = {
  'extra large': ['muito grande', 'muito grande', 'muito grandes', 'muito grandes'],
  large: ['grande', 'grande', 'grandes', 'grandes'],
  medium: ['médio', 'média', 'médios', 'médias'],
  small: ['pequeno', 'pequena', 'pequenos', 'pequenas'],
  whole: ['inteiro', 'inteira', 'inteiros', 'inteiras'],
}
const PT_OTHER: [RegExp, string][] = [
  [/\bfl oz\b/gi, 'fl oz'], [/\bchopped\b/gi, 'picado'], [/\bsliced\b/gi, 'fatiado'], [/\bdiced\b/gi, 'em cubos'], [/\bcooked\b/gi, 'cozido'],
]

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// every English form of a noun, longest first, so "reference servings" wins over "servings" and "serving"
const PT_FORMS = PT_NOUNS.flatMap((n) => [...n.en[1].map((f) => ({ f, n, plural: true })), ...n.en[0].map((f) => ({ f, n, plural: false }))]).sort((a, b) => b.f.length - a.f.length)
const PT_FORM_OF = new Map(PT_FORMS.map((x) => [x.f, x]))
const PT_NOUN_RE = new RegExp(`\\b(${PT_FORMS.map((x) => escapeRe(x.f)).join('|')})\\b`, 'gi')
// an optional amount in front: "2 large tbsp" is plural, though tbsp is the same word for one and for two.
// Whole numbers, decimals, fractions and mixed numbers: 2, 1,5, 3/2, 1 1/2, 1½, 1 ½
const PT_VULGAR: Record<string, number> = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅐': 1 / 7, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅑': 1 / 9, '⅒': 1 / 10 }
const V = `[${Object.keys(PT_VULGAR).join('')}]`
const PT_AMOUNT = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*${V}|\d+(?:[.,]\d+)?|${V}`
const PT_SIZE_NOUN_RE = new RegExp(`(?:(?<![\\d/.,])(${PT_AMOUNT})\\s+)?\\b(${Object.keys(PT_SIZES).join('|')})\\s+(${PT_FORMS.map((x) => escapeRe(x.f)).join('|')})\\b`, 'gi')
/** The value of an amount as PT_AMOUNT reads it: "1 1/2", "3/2", "1½", "1 ½" and "1,5" are all 1.5. */
function amountValue(a: string): number {
  return (a.match(/\d+\/\d+|\d+(?:[.,]\d+)?|./gu) ?? []).reduce((sum, part) => {
    if (PT_VULGAR[part]) return sum + PT_VULGAR[part]
    const [n, d] = part.split('/')
    const v = d ? Number(n) / Number(d) : Number(n.replace(',', '.'))
    return Number.isFinite(v) ? sum + v : sum
  }, 0)
}
// English abbreviations without a plural form of their own: their number is the amount's
const PT_SAME_IN_PLURAL = new Set(['tbsp', 'tsp'])
const PT_SIZE_RE = new RegExp(`\\b(${Object.keys(PT_SIZES).join('|')})\\b`, 'gi')

function portuguese(label: string, brazil: boolean): string {
  const noun = (form: string) => {
    const x = PT_FORM_OF.get(form.toLowerCase())!
    const words = (!brazil && x.n.pt) || x.n.br
    const feminine = !brazil && x.n.ptFeminine !== undefined ? x.n.ptFeminine : x.n.feminine
    return { word: words[x.plural ? 1 : 0], feminine, plural: x.plural }
  }
  // "1 large egg" -> "1 ovo grande", "2 small cups" -> "2 xíc. pequenas": the size goes after the noun, in its gender and number
  let out = label.replace(PT_SIZE_NOUN_RE, (_, amount: string | undefined, size: string, form: string) => {
    const n = noun(form)
    const plural = PT_SAME_IN_PLURAL.has(form.toLowerCase()) ? !!amount && amountValue(amount) > 1 : n.plural
    return `${amount ? amount + ' ' : ''}${n.word} ${PT_SIZES[size.toLowerCase()][(plural ? 2 : 0) + (n.feminine ? 1 : 0)]}`
  })
  out = out.replace(PT_NOUN_RE, (form: string) => noun(form).word)
  // a size on its own ("1 medium (182g)") keeps its place, in the masculine
  out = out.replace(PT_SIZE_RE, (size: string) => PT_SIZES[size.toLowerCase()][0])
  for (const [re, w] of PT_OTHER) out = out.replace(re, w)
  return out
}

const UNIT_NAMES: Partial<Record<string, Record<string, string>>> = {
  de: { fl_oz: 'fl oz', tbsp: 'EL', tsp: 'TL', cup: 'Tasse' },
  pt: { fl_oz: 'fl oz', tbsp: 'c. sopa', tsp: 'c. chá', cup: 'chávena' },
  'pt-BR': { fl_oz: 'fl oz', tbsp: 'col. sopa', tsp: 'col. chá', cup: 'xíc.' },
}

/** A portion label in the user's language: "1 cup" -> "1 Tasse" in German, "1 large egg" -> "1 ovo grande" in Portuguese. */
export function unitWord(label: string, t: T): string {
  const locale = t('meta.locale')
  if (locale === 'pt' || locale === 'pt-BR') return portuguese(label, locale === 'pt-BR')
  if (locale !== 'de') return label
  let out = label
  for (const [re, w] of DE_WORDS) out = out.replace(re, w)
  return out
}

export function unitOptions(b: NutritionBasis, t: T, imperial: boolean): UnitOption[] {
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
  const names: Record<string, string> = UNIT_NAMES[t('meta.locale')] ?? { fl_oz: 'fl oz', tbsp: 'tbsp', tsp: 'tsp' }
  const first: UnitOption[] = []
  if (b.basisUnit !== 'ml' && mass) massUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  if (vol) volUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  if (b.basisUnit === 'ml' && mass) massUnits.forEach((u) => first.push({ value: u, label: names[u] ?? u }))
  return b.basisUnit === 'serving' ? [...out, ...first] : [...first, ...out]
}

function round(n: number) {
  return Math.round(n * 10) / 10
}

/**
 * Where the sheet starts when this food was never logged: the product's own label serving ("1 bar"),
 * otherwise 100 g or ml. People who train weigh their food, so a catalogue's generic portion
 * ("1 reference serving (114 g)", "1 cup") is never the default.
 */
/** "1 egg", "1 medium banana", "1 slice": one countable piece, not a measure (cup, tbsp, oz, a reference serving) */
export function isPiece(label: string): boolean {
  const l = label.trim().toLowerCase()
  if (!/^1\s/.test(l)) return false
  if (/\b(cup|cups|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|fl|lb|pounds?|g|grams?|kg|ml|l|liters?|litres?|quarts?|pints?|reference|serving|nlea|container|package|pkg|can|bottle|portion|scoop)\b/.test(l)) return false
  return true
}

export function defaultAmount(b: NutritionBasis, imperial: boolean): { amount: number; unit: string } {
  const s = b.defaultServingId ? (b.servings ?? []).find((x) => x.id === b.defaultServingId) : undefined
  // USDA's measured portions ("p123": "1 cup", "1 reference serving") describe the food, not a pack
  const catalogue = s && (/^p\d+$/.test(s.id) || /\breference serving\b/i.test(s.label))
  if (s && !catalogue) return { amount: 1, unit: `serving:${s.id}` }
  // a catalogue portion that is one countable piece ("1 egg whole", "1 Banana Peeled", "1 slice"):
  // people log eggs and toast by the piece, not as 100 g (Discord: "I have no idea how many ounces an egg is")
  const piece = (b.servings ?? []).find((x) => /^p\d+$/.test(x.id) && isPiece(x.label))
  if (piece) return { amount: 1, unit: `serving:${piece.id}` }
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
export function stepFor(unit: string): number {
  if (unit === 'g' || unit === 'ml') return 10
  if (unit === 'kg' || unit === 'l') return 0.1
  if (unit.startsWith('serving:') || unit === 'package') return 0.5
  return 0.5
}

/** One-tap amounts for the chosen unit. */
export function quickAmounts(unit: string): number[] {
  if (unit === 'g') return [50, 100, 150, 200, 300]
  if (unit === 'ml') return [100, 200, 250, 330, 500]
  if (unit.startsWith('serving:') || unit === 'package') return [0.5, 1, 1.5, 2, 3]
  if (unit === 'oz' || unit === 'fl_oz') return [1, 2, 4, 8, 12]
  return []
}

/**
 * The portion a food is logged with when there is no sheet to adjust it (several picked at once):
 * the last portion if its unit still exists for this food, else the usual default.
 */
export function portionFor(b: NutritionBasis, last: { amount: number; unit: string } | null | undefined, imperial: boolean): { amount: number; unit: string } {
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
  return defaultAmount(b, imperial)
}
