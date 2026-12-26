// What someone typed about a meal, taken apart without a search and without AI. Used by the server and by the
// search field, which offers to log "2 eggs and toast" as what it is.
import { onlyAmount, parseIngredientLine } from './import/recipe'

/** "2 eggs, a banana and 200 g skyr" -> ["2 eggs", "a banana", "200 g skyr"] (and the same words in the other app languages). */
// "com" is Portuguese for "with" but also unaccented Vietnamese "cơm" (rice), so Vietnamese gets its own list
const SEPARATOR = /\n|;|,(?!\d)|\s+(?:and|und|with|mit|plus|et|avec|e|con|y|com|và|với|\+|&)\s+/i
const SEPARATOR_VI = /\n|;|,(?!\d)|\s+(?:and|with|plus|và|với|\+|&)\s+/i
// Chinese puts no spaces around a word, so the fullwidth marks carry the break. 和 / 与 / 跟 are
// conjunctions too, but 和牛 (wagyu), 和面 (dough) and 和风 (Japanese style) keep theirs; splitMeal
// protects those words before splitting and restores them. One character is a whole food ("鱼", "蛋").
const SEPARATOR_ZH = /\n|;|；|,(?!\d)|，|、|。|以及|还有|還有|外加|[和与與跟]|\s+(?:and|und|with|mit|plus|et|avec|e|con|y|com|và|với|\+|&)\s+/i
// "鸡蛋和牛奶" is two foods, not 和牛 + 奶: only protect 和牛 when 奶 does not follow.
// The same in Traditional characters: 和麵 (dough) and 和風.
const ZH_KEEP = /和牛(?!奶)|和面(?!包|粉|团|条|筋|饼|食|糊|酱)|和麵(?!包|粉|團|條|筋|餅|食|糊|醬)|和[风風]/g
const isChinese = (locale?: string) => !!locale && /^zh(-|$)/i.test(locale)
/** "milk, 1 cup" is one food with its amount behind it. */
function amountAfter(parts: string[], part: string): string[] {
  const last = parts.at(-1)
  if (last && onlyAmount(parseIngredientLine(part)) && parseIngredientLine(last).amount === null) return [...parts.slice(0, -1), `${part} ${last}`]
  return [...parts, part]
}
export function splitMeal(text: string, locale?: string): string[] {
  if (isChinese(locale)) {
    const keep: string[] = []
    const marked = text.replace(ZH_KEEP, (m) => `\u0000${keep.push(m) - 1}\u0000`)
    return marked
      .split(SEPARATOR_ZH)
      .map((s) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]).trim())
      .filter((s) => s.length >= 1)
      .reduce(amountAfter, [])
      .slice(0, 20)
  }
  return text
    .split(locale === 'vi' ? SEPARATOR_VI : SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .reduce(amountAfter, [])
    .slice(0, 20)
}

export interface TypedMeal {
  /** its foods, to log as they stand; null when it is not clear enough for that */
  parts: string[] | null
  /** the plain name to search for: "200 g rice" is a search for rice */
  search: string
}

// names that begin with a number or with something that looks like an amount
const NAME = /^\s*(?:\d+(?:[.,]\d+)?\s*%|\d+\s*(?:up|in|grains?|korn|seeds?|guys|musketeers|layer|minute|formaggi|fromages|quesos|queijos|leches|inch)\b|\d+\s*cheese\s+(?:pizza|blend|sauce|mix)\b|\d+\s*(?:cup|minute|pot)\s+(?:noodles?|ramen)\b)/i
const HAS_NUMBER = /\d|[½⅓⅔¼¾⅛]|[一二两兩三四五六七八九十半]/

/** "2 eggs and toast", "200 g rice": something with an amount in it, or null for an ordinary search. */
export function typedMeal(text: string, locale?: string): TypedMeal | null {
  const parts = splitMeal(text, locale)
  const read = parts.map((l) => parseIngredientLine(l))
  const counted = (p: (typeof read)[number]) => p.amount !== null && p.amount > 0 && !onlyAmount(p) && p.food.length >= (/[㐀-鿿豈-﫿]/.test(p.food) ? 1 : 2) && !NAME.test(p.line)
  // a number word alone is no sign of an amount: "one pot pasta", "half fat milk", "media luna", "un café con leche"
  if (!read.some((p) => counted(p) && HAS_NUMBER.test(p.line))) return null
  if (read.length === 1) return { parts, search: read[0].unit || read[0].slices ? read[0].food : text }
  // "200 g mac and cheese", "200 g arroz con pollo": one dish or two foods, nobody can tell from here. The plain search it is
  const whole = parseIngredientLine(text)
  const withUnit = read.filter((p) => p.amount !== null)
  if (withUnit.length === 1 && withUnit[0].unit && (withUnit[0] === read[0] || withUnit[0] === read.at(-1)) && whole.unit && !/[,;，；、\n]/.test(text)) return { parts: null, search: whole.food || text }
  return { parts, search: text }
}
