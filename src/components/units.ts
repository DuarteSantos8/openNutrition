// Which units the user can pick for a food, in the order they appear.
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import type { T } from '@/i18n'

export interface UnitOption {
  value: string
  label: string
}

// USDA and Open Food Facts describe portions in English ("1 cup", "1 reference serving"); in any
// other language these words read as noise. Whole words only, so brand names stay as they are.
const DE_WORDS: [RegExp, string][] = [
  [/\bwithout shell\b/gi, 'ohne Schale'],
  [/\blarge eggs\b/gi, 'grosse Eier'], [/\beggs\b/gi, 'Eier'], [/\binch(es)?\b/gi, 'Zoll'],
  [/\breference serving\b/gi, 'Referenzportion'], [/\bservings?\b|\bportions?\b/gi, 'Portion'], [/\bcups?\b/gi, 'Tasse'], [/\btbsp\b|\btablespoons?\b/gi, 'EL'],
  [/\btsp\b|\bteaspoons?\b/gi, 'TL'], [/\bfl oz\b/gi, 'fl oz'], [/\bslices?\b/gi, 'Scheibe'], [/\bpieces?\b|\bpcs?\b/gi, 'Stück'], [/\bextra large\b/gi, 'sehr gross'], [/\blarge\b/gi, 'gross'],
  [/\bmedium\b/gi, 'mittel'], [/\bsmall\b/gi, 'klein'], [/\bwhole\b/gi, 'ganz'], [/\bcontainer\b/gi, 'Becher'], [/\bpackage\b|\bpackets?\b/gi, 'Packung'],
  [/\bbars?\b/gi, 'Riegel'], [/\bscoops?\b/gi, 'Messlöffel'], [/\bcapsules?\b/gi, 'Kapsel'], [/\bsoftgels?\b/gi, 'Weichkapsel'], [/\btablets?\b/gi, 'Tablette'], [/\bgumm(y|ies)\b/gi, 'Gummi'],
  [/\bcans?\b/gi, 'Dose'], [/\bbottles?\b/gi, 'Flasche'], [/\bglass(es)?\b/gi, 'Glas'], [/\bbowls?\b/gi, 'Schale'], [/\bstalks?\b/gi, 'Stange'], [/\bleaf|leaves\b/gi, 'Blatt'],
  [/\bclove\b/gi, 'Zehe'], [/\bfruit\b/gi, 'Frucht'], [/\begg\b/gi, 'Ei'], [/\bchopped\b/gi, 'gehackt'], [/\bsliced\b/gi, 'geschnitten'], [/\bdiced\b/gi, 'gewürfelt'], [/\bcooked\b/gi, 'gekocht'],
]
// the same for the other languages, in the order of WORD_LANGS
const WORD_LANGS = ['fr', 'it', 'es', 'pt', 'vi', 'zh-Hans', 'zh-Hant']
const WORDS: [RegExp, ...string[]][] = [
  [/\breference serving\b/gi, 'portion de référence', 'porzione di riferimento', 'porción de referencia', 'porção de referência', 'khẩu phần chuẩn', '参考份', '參考份'],
  [/\bservings?\b|\bportions?\b/gi, 'portion', 'porzione', 'porción', 'porção', 'khẩu phần', '份', '份'],
  [/\bcups?\b/gi, 'tasse', 'tazza', 'taza', 'chávena', 'cốc', '杯', '杯'],
  [/\btbsp\b|\btablespoons?\b/gi, 'c. à s.', 'cucchiaio', 'cda', 'c. sopa', 'muỗng canh', '汤匙', '湯匙'],
  [/\btsp\b|\bteaspoons?\b/gi, 'c. à c.', 'cucchiaino', 'cdta', 'c. chá', 'muỗng cà phê', '茶匙', '茶匙'],
  [/\bslices?\b/gi, 'tranche', 'fetta', 'rebanada', 'fatia', 'lát', '片', '片'],
  [/\bpieces?\b|\bpcs?\b/gi, 'pièce', 'pezzo', 'pieza', 'unidade', 'miếng', '块', '塊'],
  [/\bextra large\b/gi, 'très grand', 'molto grande', 'muy grande', 'muito grande', 'rất lớn', '特大', '特大'],
  [/\blarge\b/gi, 'grand', 'grande', 'grande', 'grande', 'lớn', '大', '大'],
  [/\bmedium\b/gi, 'moyen', 'medio', 'mediano', 'médio', 'vừa', '中等', '中等'],
  [/\bsmall\b/gi, 'petit', 'piccolo', 'pequeño', 'pequeno', 'nhỏ', '小', '小'],
  [/\bcontainer\b/gi, 'pot', 'vasetto', 'envase', 'embalagem', 'hộp', '盒', '盒'],
  [/\bpackage\b|\bpackets?\b/gi, 'paquet', 'confezione', 'paquete', 'pacote', 'gói', '包', '包'],
  [/\bbars?\b/gi, 'barre', 'barretta', 'barrita', 'barra', 'thanh', '条', '條'],
  [/\bscoops?\b/gi, 'dose', 'misurino', 'cacito', 'medida', 'muỗng đong', '勺', '勺'],
  [/\bcapsules?\b/gi, 'gélule', 'capsula', 'cápsula', 'cápsula', 'viên nang', '胶囊', '膠囊'],
  [/\bsoftgels?\b/gi, 'capsule molle', 'capsula molle', 'cápsula blanda', 'cápsula mole', 'viên nang mềm', '软胶囊', '軟膠囊'],
  [/\btablets?\b/gi, 'comprimé', 'compressa', 'comprimido', 'comprimido', 'viên nén', '片', '錠'],
  [/\bgumm(y|ies)\b/gi, 'gomme', 'caramella gommosa', 'gominola', 'goma', 'kẹo dẻo', '软糖', '軟糖'],
  [/\bcans?\b/gi, 'boîte', 'lattina', 'lata', 'lata', 'lon', '罐', '罐'],
  [/\bbottles?\b/gi, 'bouteille', 'bottiglia', 'botella', 'garrafa', 'chai', '瓶', '瓶'],
  [/\bglass(es)?\b/gi, 'verre', 'bicchiere', 'vaso', 'copo', 'ly', '杯', '杯'],
  [/\bbowls?\b/gi, 'bol', 'ciotola', 'bol', 'tigela', 'bát', '碗', '碗'],
  [/\bchopped\b/gi, 'haché', 'tritato', 'picado', 'picado', 'thái nhỏ', '切碎', '切碎'],
  [/\bsliced\b/gi, 'en tranches', 'a fette', 'en rodajas', 'às fatias', 'cắt lát', '切片', '切片'],
  [/\bdiced\b/gi, 'en dés', 'a cubetti', 'en cubos', 'em cubos', 'cắt hạt lựu', '切丁', '切丁'],
  [/\bcloves?\b/gi, 'gousse', 'spicchio', 'diente', 'dente', 'tép', '瓣', '瓣'],
  [/\b(leaf|leaves)\b/gi, 'feuille', 'foglia', 'hoja', 'folha', 'lá', '片叶', '片葉'],
  [/\bstalks?\b/gi, 'branche', 'gambo', 'tallo', 'talo', 'cọng', '根', '根'],
  [/\bfruit\b/gi, 'fruit', 'frutto', 'fruta', 'fruta', 'quả', '个', '個'],
  [/\bwithout shell\b/gi, 'sans coquille', 'senza guscio', 'sin cáscara', 'sem casca', 'không vỏ', '去壳', '去殼'],
  [/\bwhole\b/gi, 'entier', 'intero', 'entero', 'inteiro', 'nguyên', '整', '整'],
  [/\beggs?\b/gi, 'œuf', 'uovo', 'huevo', 'ovo', 'trứng', '蛋', '蛋'],
  [/\bcooked\b/gi, 'cuit', 'cotto', 'cocido', 'cozido', 'đã nấu', '熟', '熟'],
]

/** A portion label in the user's language: "1 cup" -> "1 Tasse" in German. */
export function unitWord(label: string, t: T): string {
  const lang = t('meta.locale')
  let out = label
  if (lang === 'de') for (const [re, de] of DE_WORDS) out = out.replace(re, de)
  const i = WORD_LANGS.indexOf(lang)
  if (i >= 0) for (const [re, ...words] of WORDS) out = out.replace(re, words[i])
  return out
}

/** Some of a portion, with what they weigh together: "2 × egg (101 g)", not "2 × 1 egg (50.3 g)". */
export function countOf(n: string, label: string, total?: string): string {
  const one = label.replace(/^1\s+(?![\d½¼¾⅓⅔⅛\s])/, '')
  // "1 bar (30 g)": the weight of one, next to that of all
  return `${n} × ${total ? one.replace(/(\S)\s*\([\d.,]+\s*(g|ml)\)$/i, '$1') : one}${total ? ` (${total})` : ''}`
}

export function unitOptions(b: NutritionBasis, t: T, imperial: boolean): UnitOption[] {
  const out: UnitOption[] = []
  for (const s of b.servings ?? []) {
    // a quick entry is one portion of itself
    if (s.id === 'entry') { out.push({ value: 'serving:entry', label: t('common.serving') }); continue }
    const label = s.unit === 'serving' ? unitWord(s.label, t) : `${unitWord(s.label, t)} (${round(s.quantity)} ${s.unit})`
    out.push({ value: `serving:${s.id}`, label })
  }
  if (b.packageQuantity) out.push({ value: 'package', label: `${t('food.packageUnit')} (${round(b.packageQuantity.quantity)} ${b.packageQuantity.unit})` })
  const mass = b.basisUnit === 'g' || (b.basisUnit === 'ml' && b.density) || (b.basisUnit === 'serving' && b.servings?.some((s) => s.unit === 'g'))
  const vol = b.basisUnit === 'ml' || (b.basisUnit === 'g' && b.density) || (b.basisUnit === 'serving' && b.servings?.some((s) => s.unit === 'ml'))
  const massUnits = imperial ? ['oz', 'lb', 'g'] : ['g', 'kg', 'oz']
  const volUnits = imperial ? ['fl_oz', 'cup', 'tbsp', 'tsp', 'ml'] : ['ml', 'l', 'cup', 'tbsp', 'tsp', 'fl_oz']
  const names: Record<string, string> = { fl_oz: 'fl oz', tbsp: unitWord('tbsp', t), tsp: unitWord('tsp', t), cup: unitWord('cup', t) }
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
