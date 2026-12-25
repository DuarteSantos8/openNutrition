// "2 eggs", "160 g rolled oats", "a banana": one line of text to a food from the catalogue with an
// amount that food understands. Shared by recipe links and "describe your meal". No AI involved:
// the same search people use, so results are as good (and as fast) as typing it in.
import type { Db } from '@/db'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { parseIngredientLine, slicesIn } from '@/lib/import/recipe'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { foodDto, searchFoods, type Food, type SearchInput } from './service'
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

// what a count never means: "10 grapes" are no ten cups, "2 eggs" no two ounces
const MEASURE = /(?<!\p{L})(cups?|tbsp|tsp|tablespoons?|teaspoons?|fl\.? oz|oz|ounces?|lbs?|pounds?|ml|cl|dl|quart|pint|gallon|inch|cubic|guideline|calorie|nlea|reference|tassen?|el|tl|esslöffel|teelöffel|tasses?|cuillères?|tazz[ae]|cucchiai\w*|tazas?|cucharad\w*|xícaras?|chávenas?|colher\w*)(?!\p{L})|^\s*\d+([.,]\d+)?\s*(g|kg)\b/iu
const PART = /(?<!\p{L})(slices?|pieces?|scheiben?|tranches?|fett[ae]|rebanadas?|fatias?|wedges?|halves|half|quarter)(?!\p{L})/iu
const BIT = /(?<!\p{L})(strips?|rings?|sticks?|sections?|sprigs?|leaf|leaves|mini|miniature|bite[- ]size|silver dollar|snack[- ]size|cherry|single serving|package|pot)(?!\p{L})/iu
const LARGE = /(?<!\p{L})(large|big|gross|grosse[ns]?|große[ns]?|grande?s?)(?!\p{L})/iu
const SMALL = /(?<!\p{L})(small|little|klein|kleine[ns]?|petite?s?|piccol[aoei]|pequeñ[ao]s?|pequen[ao]s?)(?!\p{L})/iu

/** The serving one of this food is: the size that was named, else an everyday one. None: the person is asked, not a cup guessed. */
function pieceOf(hit: Food, line: string) {
  // drinks come by the cup, can or bottle
  const drink = hit.servings.some((s) => /fl\.? oz/i.test(s.label)) && hit.servings.find((s) => /^\s*1 (cup|mug|glass)(?!\p{L})(?! of)|^\s*1 (can|bottle)(?!\p{L})/iu.test(s.label))
  if (drink) return drink
  // the usual size of an egg is large, of everything else medium
  const egg = /^eggs?(?!\p{L})/iu.test(hit.name)
  const rank = (label: string) => {
    if (MEASURE.test(label)) return /container|can|bottle/i.test(label) && /oz|ml/i.test(label) ? 4 : 99
    if (BIT.test(label)) return 99
    const big = LARGE.test(label), little = SMALL.test(label), extra = /extra|jumbo|thin|thick/i.test(label)
    const size = LARGE.test(line) ? big && !extra : SMALL.test(line) ? little && !extra : egg ? big && !extra : /medium|regular|personal/i.test(label)
    return (PART.test(label) ? 5 : /serving|portion/i.test(label) ? 3 : 0) + (size ? 0 : !big && !little && !extra ? 1 : extra ? 3 : 2)
  }
  const best = hit.servings.map((s) => ({ s, r: rank(s.label) })).sort((a, b) => a.r - b.r)[0]
  return best && best.r < 99 ? best.s : undefined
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
  const found = (cooked && isMainly(cooked, p.food, opts.locale) ? cooked : undefined) ?? (await find(p.food))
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
    const piece = p.slices ? (hit.servings.find((s) => slicesIn(s.label) && /medium|regular/i.test(s.label)) ?? hit.servings.find((s) => slicesIn(s.label) && !BIT.test(s.label) && !/crust not eaten|thin/i.test(s.label)) ?? hit.servings.find((s) => slicesIn(s.label))) : pieceOf(hit, line)
    const count = p.slices && piece ? Math.round((p.amount / slicesIn(piece.label)!) * 100) / 100 : p.amount
    if (p.unit && fits(p.unit, p.amount)) [amount, unit] = [p.amount, p.unit]
    else if (!p.unit && piece && fits(`serving:${piece.id}`, count)) [amount, unit] = [count, `serving:${piece.id}`]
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
