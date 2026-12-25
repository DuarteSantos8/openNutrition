// "2 eggs", "160 g rolled oats", "a banana": one line of text to a food from the catalogue with an
// amount that food understands. Shared by recipe links and "describe your meal". No AI involved:
// the same search people use, so results are as good (and as fast) as typing it in.
import type { Db } from '@/db'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { parseIngredientLine } from '@/lib/import/recipe'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { foodDto, searchFoods, type Food, type SearchInput } from './service'
import { pieceOf } from './piece'
import { englishFor } from './terms'
import { searchKey } from './text'

// On a plate these are cooked; "150 g rice" in a described meal is never 150 g of dry rice.
const EATEN_COOKED = /\b(rice|reis|pasta|spaghetti|noodles?|nudeln|teigwaren|quinoa|couscous|bulgur|lentils?|linsen|beans|bohnen|potato(es)?|kartoffeln?|barley|millet|chickpeas?|kichererbsen)\b/i
const NOT_BOILED = /\b(fries|chips|flour|bread|salad|mashed|brown)\b/i
const SAYS_RAW = /(?<!\p{L})(raw|dry|dried|uncooked|roh|rohe|trocken|ungekocht|cru|crue?s|crus|crudo|crudi|cruda|crudos|crudas|crua|sec|secs|secos?|secas?|secchi|secco)(?!\p{L})/iu
/** The same in every language: "150 g feijão" are cooked beans as well. */
const eatenCooked = (food: string, locale?: string) => {
  if (EATEN_COOKED.test(food)) return true
  const key = searchKey(food)
  const en = [key, ...key.split(' ')].map((w) => englishFor(w, locale)[0]).find(Boolean)
  return !!en && EATEN_COOKED.test(en) && !NOT_BOILED.test(en)
}

/** `plate`: the line describes food as eaten (describe your meal), not a recipe ingredient. `mine`: only the person's own foods. */
export async function matchLine(db: Db, userId: string, line: string, opts: { plate?: boolean; locale?: string; mine?: boolean } = {}) {
  const p = parseIngredientLine(line)
  // one Chinese character is a whole word (蛋, 饭, 茶); one Latin letter is not. The ranges are the
  // ones searchKey keeps, so a character it would fold away cannot trigger a one-character search.
  const find = async (q: string) => (q.length >= 2 || /[々㐀-䶿一-鿿豈-﫿]/.test(q) ? (await searchFoods(db, userId, { q, page: 1, pageSize: 1, complete: false, mine: opts.mine } as SearchInput, opts.locale)).items[0] : undefined)
  const cookedFirst = opts.plate && eatenCooked(p.food, opts.locale) && !SAYS_RAW.test(line)
  const cooked = cookedFirst ? await find(`${p.food} cooked`) : undefined
  // without cooked rice in the catalogue, that finds a cooked steak
  let found = cooked && isMainly(cooked, p.food, opts.locale) ? cooked : undefined
  // "1 potato": cooked potato "as ingredient" has no piece, the potato itself does
  if (!found || (p.amount !== null && !p.unit && !pieceOf(found, line, p.slices))) {
    const plain = await find(p.food)
    if (!found || (plain && isMainly(plain, p.food, opts.locale) && pieceOf(plain, line, p.slices))) found = plain
  }
  const hit = found && reliable(found, p.food) ? found : undefined
  let amount: number | null = null
  let unit = 'g'
  if (hit && p.amount !== null) {
    const basis = basisFromSnapshot(snapshotFromFood(hit))
    const fits = (u: string, a: number) => {
      try {
        nutrientsFor(basis, { amount: a, unit: u })
        return true
      } catch {
        return false
      }
    }
    // "3 eggs": a count means the food's own piece, if it has one
    const piece = p.unit ? null : pieceOf(hit, line, p.slices)
    const count = piece ? Math.round((p.amount / piece.per) * 100) / 100 : p.amount
    // "1 cup of milk" where a cup is one of its portions
    const cup = p.unit === 'cup' ? (hit.servings.find((s) => /^\s*1 cup\s*(, cooked|\(.*\))?$/i.test(s.label)) ?? null) : null
    const kcal = piece ? ((hit.nutrients.energy ?? 0) * piece.serving.quantity * count) / 100 : 0
    if (p.unit && fits(p.unit, p.amount)) [amount, unit] = [p.amount, p.unit]
    else if (cup && fits(`serving:${cup.id}`, p.amount)) [amount, unit] = [p.amount, `serving:${cup.id}`]
    // more than a meal: rather the wrong food or portion, or a whole pie where a slice was meant, so the person is asked
    else if (piece && !(hit.basisUnit !== 'serving' && kcal > (p.amount > 1 ? 1200 : 3000)) && fits(`serving:${piece.serving.id}`, count)) [amount, unit] = [count, `serving:${piece.serving.id}`]
    else if (!p.unit && !p.slices && hit.basisUnit === 'serving' && hit.servings[0]) [amount, unit] = [p.amount, `serving:${hit.servings[0].id}`]
  }
  return { line, query: p.food, food: hit ? foodDto(hit) : null, amount, unit }
}

/** Whether the food itself is what was typed, not something that goes with it: what stands before the first comma. */
function isMainly(hit: Food, query: string, locale?: string): boolean {
  const one = (w: string) => w.replace(/(es|s|n)$/, '')
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).map(one)
  const first = new Set(words(hit.name.split(',')[0]))
  return words(query).some((w) => first.has(w)) || [...query.toLowerCase().split(/\s+/), searchKey(query), ...searchKey(query).split(' ')].some((w) => englishFor(w, locale).some((en) => words(en).every((x) => first.has(x))))
}

const ONE_HAN = /^[々㐀-䶿一-鿿豈-﫿]$/
/**
 * One Chinese character is a short query whose English word is often part of a longer one: 蛋 is egg,
 * and "egg" is also in "eggplant". Such a hit counts only when its key has the character itself or the
 * English word as a whole word; anything else stays unplaced rather than logged as the wrong food.
 */
function reliable(hit: Food, query: string): boolean {
  if (!ONE_HAN.test(query) || hit.searchText.includes(query)) return true
  // compared without a plural ending on either side: the word list says "mushrooms", a key may say "mushroom"
  const one = (w: string) => w.replace(/(es|s)$/, '')
  const words = new Set(hit.searchText.replace(/,/g, ' ').split(' ').flatMap((w) => [w, one(w)]))
  const has = (w: string) => words.has(w) || words.has(one(w))
  return englishFor(query, 'zh').some((en) => en.split(' ').every(has))
}
