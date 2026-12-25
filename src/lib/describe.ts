// What someone typed about a meal, taken apart without a search and without AI. Used by the server and by the
// search field, which offers to log "2 eggs and toast" as what it is.
import { parseIngredientLine } from './import/recipe'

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
export function splitMeal(text: string, locale?: string): string[] {
  if (isChinese(locale)) {
    const keep: string[] = []
    const marked = text.replace(ZH_KEEP, (m) => `\u0000${keep.push(m) - 1}\u0000`)
    return marked
      .split(SEPARATOR_ZH)
      .map((s) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]).trim())
      .filter((s) => s.length >= 1)
      .slice(0, 20)
  }
  return text
    .split(locale === 'vi' ? SEPARATOR_VI : SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2)
    .slice(0, 20)
}

/** A search that says more than a food's name: its foods, and the plain name to search for. */
export interface TypedMeal {
  parts: string[]
  /** "200 g rice" is a search for rice. Not for a bare number: "7 up" is a name. */
  search: string
}

/** "2 eggs and toast", "200 g rice": something with an amount in it, or null for an ordinary search. */
export function typedMeal(text: string, locale?: string): TypedMeal | null {
  const parts = splitMeal(text, locale)
  const read = parts.map(parseIngredientLine)
  // "2% milk" is a kind of milk; "7 up" and a number still being typed are not amounts of something either
  const counted = read.some((p) => p.amount !== null && p.amount > 0 && p.food.length >= (/[㐀-鿿豈-﫿]/.test(p.food) ? 1 : 3) && !/^\s*\d+(?:[.,]\d+)?\s*%/.test(p.line))
  if (!counted) return null
  const one = read.length === 1 ? read[0] : null
  return { parts, search: one && (one.unit || one.slices) ? one.food : text }
}
