// "2 eggs", "160 g rolled oats", "a banana": one line of text to a food from the catalogue with an
// amount that food understands. Shared by recipe links and "describe your meal". No AI involved:
// the same search people use, so results are as good (and as fast) as typing it in.
import type { Db } from '@/db'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { isVolumeUnit, VOLUME_UNITS, type VolumeUnit } from '@/lib/nutrients/units'
import { onlyAmount, parseIngredientLine } from '@/lib/import/recipe'
import { basisFromSnapshot, snapshotFromFood } from '../diary/snapshot'
import { foodDto, searchFoods, type Food, type SearchInput } from './service'
import { BOWL, HANDFUL, pieceOf, PORTION } from './piece'
import { englishFor } from './terms'
import { searchKey } from './text'

// On a plate these are cooked; "150 g rice" in a described meal is never 150 g of dry rice.
const EATEN_COOKED = /\b(rice|reis|pasta|spaghetti|noodles?|nudeln|teigwaren|quinoa|couscous|bulgur|lentils?|linsen|beans|bohnen|potato(es)?|kartoffeln?|barley|millet|chickpeas?|kichererbsen)\b/i
const NOT_BOILED = /\b(fries|chips|flour|bread|salad|mashed|brown|omelet|pudding|scalloped|soup|stew|dumpling)\b/i
const SAYS_RAW = /(?<!\p{L})(raw|dry|dried|uncooked|roh|rohe|trocken|trockene|ungekocht|ungekochte|cru|crue?s|crus|crudo|crudi|cruda|crudos|crudas|crua|sec|secs|secos?|secas?|secch[ie]|secc[oa]|s[eè]ches?)(?!\p{L})|生米|(?<!\p{L})gạo(?!\p{L})/iu
/** The same in every language: "150 g feijão" are cooked beans as well. */
const eatenCooked = (food: string, locale?: string) => {
  if (EATEN_COOKED.test(food)) return true
  const key = searchKey(food)
  const en = [key, ...key.split(' ')].map((w) => englishFor(w, locale)[0]).find(Boolean)
  return !!en && EATEN_COOKED.test(en) && !NOT_BOILED.test(en)
}

const SPOONFUL: Record<string, VolumeUnit> = { cup: 'cup', tbsp: 'tbsp', tablespoon: 'tbsp', tsp: 'tsp', teaspoon: 'tsp', 'fl oz': 'fl_oz' }
/**
 * What a volume of this food weighs, read from a portion of its own: "1 cup = 244 g" of milk makes 150 ml 155 g. A cup
 * that says how it was filled only counts when nothing changed its weight ("1 cup, whipped" is mostly air).
 */
function weighed(food: Food, amount: number, unit: string): number | null {
  if (food.basisUnit !== 'g' || !isVolumeUnit(unit)) return null
  // a cup of chocolate is a drink, not a cup full of candy
  if (/^(?:candies|candy|chocolate candy)\b/i.test(food.name)) return null
  // half a litre of broth is not half a litre of the powder
  if (amount * VOLUME_UNITS[unit] >= 50 && /\b(?:soup|broth|bouillon)\b.*\b(?:dry|powder|cubes?|cubed|condensed)\b/i.test(food.name)) return null
  let best: { rank: number; perMl: number } | null = null
  for (const s of food.servings) {
    const m = /^\s*1 (cup|tbsp|tablespoon|tsp|teaspoon|fl oz)(?![\p{L}])\s*(.*)$/iu.exec(s.label)
    if (!m || s.unit !== 'g' || !(s.quantity > 0)) continue
    const is = SPOONFUL[m[1].toLowerCase()]
    const how = m[2].replace(/^[,(\s]+|[)\s]+$/g, '').toLowerCase()
    const plain = !how
    if (!plain && !/^(?:cooked$|nfs$|no ice$|fluid|chopped|sliced|diced|grated|shredded|ground|packed|spooned|unsifted)/.test(how)) continue
    const rank = (plain ? 2 : 0) + (is === unit ? 1 : 0)
    if (!best || rank > best.rank) best = { rank, perMl: s.quantity / VOLUME_UNITS[is] }
  }
  if (!best) return null
  const g = amount * VOLUME_UNITS[unit] * best.perMl
  return g < 10 ? Math.round(g * 100) / 100 : Math.round(g)
}

const SAYS_COOKED = /(?<!\p{L})(?:(?:pre-?)?cooked|boiled|leftover|(?:vor)?gekochte?[nrsm]?|cuite?s?|cott[aoie]|cocid[ao]s?|cozid[ao]s?)(?!\p{L})|熟|煮好/iu
const SAYS_FRESH = /(?<!\p{L})(?:fresh|frische?[nrsm]?|fra[iî]che?s?|fresc[aohi]e?s?)(?!\p{L})|新鲜|新鮮/iu
const NOT_COOKED = new RegExp(`(?<!\\p{L})(?:not|nicht|noch nicht|non|pas|no|sin|não|nao|sem)\\s+(?:yet\\s+|precooked\\s+)?${SAYS_COOKED.source.split('|熟')[0]}|(?<!\\p{L})(?:sin (?:cocer|cocinar)|sem cozinhar|zum kochen)(?!\\p{L})|未煮|没煮|沒煮|未熟`, 'iu')
// how to cook it, not that it is: "8 oz spaghetti, cooked according to package directions"
const TO_COOK = /according|as directed|per (?:the )?(?:package|packet|box)|package (?:directions|instructions)|(?:nach|laut) (?:packung|anleitung)|al dente|bissfest|selon|secondo|según|conforme/iu
const AND = new RegExp(`\\s(?:with|mit|avec|con|com|(?:and|und|et|e|y)(?!\\s+(?:${SAYS_COOKED.source.split('|熟')[0]})\\s*(?:,|$)))\\s`, 'iu')
/** What the line says about this food: up to "with", and behind a comma only what is no second food with its own amount. */
function aboutIt(line: string): string[] {
  // "drained and cooked" is still the pasta, "and cooked ham" is not
  const [first, ...more] = line.replace(/(\d),(\d)/g, '$1.$2').split(AND)[0].split(',')
  return [first, ...more.filter((x) => !/^\s*\d/.test(x))]
}
function saysCooked(line: string): boolean {
  // what stands in brackets is the other weight ("300 g cooked pasta (4 oz dry)"), and only asked when nothing else says it
  const bare = line.replace(/\([^)]*\)/g, ' ')
  const said = (s: string) => SAYS_COOKED.test(s) || SAYS_RAW.test(s)
  const it = aboutIt(said(bare) ? bare : line.replace(/\([^)]*\d[^)]*\)/g, ' ')).join(',')
  return SAYS_COOKED.test(it) && !SAYS_RAW.test(it) && !NOT_COOKED.test(it) && !TO_COOK.test(line)
}
/** "500 g frische Tagliatelle", "500 g tagliatelle, fresh", but not "200 g pasta, fresh basil" or "fresh or dried pasta". */
function saysFresh(line: string): boolean {
  const [first, ...more] = aboutIt(line)
  return !SAYS_RAW.test(line) && (SAYS_FRESH.test(first) || more.some((x) => SAYS_FRESH.test(x) && !x.replace(SAYS_FRESH, '').trim()))
}
const COOKED_FIRST = new RegExp(`^${SAYS_COOKED.source.split('|熟')[0]}`, 'iu')
/** Pasta and pudding rice by weight are dry in a recipe, unless its line says something else ("250 g Nudeln, gekocht"). */
function recipeWord(food: string, line: string, locale?: string): string {
  if (/^milchreis(?!\p{L})/iu.test(food)) return saysCooked(line) ? food : 'Reis'
  const bare = searchKey(food.replace(SAYS_FRESH, ' ').replace(NOT_COOKED, ' ').replace(SAYS_COOKED, ' ').replace(SAYS_RAW, ' ').replace(/(?<!\p{L})(?:or|oder|ou|al dente|bissfest)(?!\p{L})/giu, ' ')).replace(/^(?:de|di|d) /, '').trim()
  const pasta = /^pasta( whole grain)?$/.exec(englishFor(bare, locale)[0] ?? bare)
  if (!pasta) return food
  // "cooked spaghetti, al dente" is cooked, "spaghetti, cooked al dente" is how to do it
  if (saysCooked(line) || (COOKED_FIRST.test(food) && !SAYS_RAW.test(food))) return `${pasta[0]} cooked`
  if (pasta[1]) return 'pasta whole grain dry'
  return saysFresh(line) ? 'pasta fresh-refrigerated plain as purchased' : 'pasta dry enriched'
}

const JOINED = 'with|and|mit|und|avec|et|con|e|y|com|an|n|a|al|alla|allo|ai|agli|ao|aos|au|aux'
const ONLY_BEFORE = new RegExp(` (?:${JOINED}|without|no|ohne|sans|senza|sin|sem|di|in|kein|keine)(?: |$)`)
const ONLY_AFTER = new RegExp(`^(?:${JOINED}) `)
/** A food the person made that only goes with what was typed: "Müesli ohne Zucker" is no sugar, "Poulet mit Reis" neither rice nor just the chicken. */
function onlyWith(food: Food, name: string, locale?: string): boolean {
  // "&", "+" and "/" are gone from a key. "Brot, Käse" is no cheese, but "Käse, mild" is
  const key = ` ${searchKey(food.name.replace(/[&+/]/g, ' and ').replace(/[,(](?=(.*))/g, (_m, rest: string) => (` ${searchKey(rest)} `.includes(` ${name} `) ? ' and ' : ' ')))} `
  const at = key.indexOf(` ${name} `)
  // there the dish comes first: "Omelette fromage", "Ensalada de queso"
  if (at > 0 && /^(?:fr|it|es|pt|vi)$/.test(locale ?? '')) return true
  return at >= 0 && (ONLY_BEFORE.test(key.slice(0, at + 1)) || ONLY_AFTER.test(key.slice(at + name.length + 2)))
}

const SUGAR_FREE = /(?<!\p{L})(?:unsweetened|sugar[- ]?free|(?:without|no|zero) (?:added )?sugar|ungesüsst(?:e[nrsm]?)?|ungesüßt(?:e[nrsm]?)?|zuckerfrei(?:e[nrsm]?)?|ohne zucker|(?:sans|non) sucr(?:e|é|ée)s?(?: ajoutés?)?|senza zuccher[oi]|non zuccherat[oa]|sin az[uú]car|sem a[çc][uú]car|không đường)(?!\p{L})|无糖|無糖/iu
/** Without the "no sugar", which is never the food: coffee and tea have none anyway, a cola is the diet one. */
function sugarFree(food: string, locale?: string): string {
  const rest = food.replace(SUGAR_FREE, ' ').replace(/\s+/g, ' ').trim()
  if (!rest || rest === food) return food
  const en = englishFor(searchKey(rest), locale)[0] ?? searchKey(rest)
  if (/\bcola\b/.test(en)) return 'soft drink cola diet'
  return /^(?:coffee|tea|yogurt)\b/.test(en) ? rest : food
}

const GLASS = /(?<!\p{L})(?:glass(?:es)?|gl(?:a|ä)s(?:er)?|verres?|bicchier[ei]|vasos?|copos?|cốc|ly)(?!\p{L})|杯/iu
const UNKNOWN_PACK = /(?<!\p{L})(?:loaf|loaves|laibe?|tüten?)(?!\p{L})/iu
const PART_OF = /(?<!\p{L})(?:slices?|balls?|cupcakes?|wedges?|pieces?)(?!\p{L})/iu
// a box of mix, milk powder or dry beans: nobody eats a portion of that
const UNPREPARED = /(?<!trail )\bmix\b|\b(?:uncooked|unprepared|powder|powdered)\b|\bdry\b(?! roast)|\b(?:beans|lentils|peas|rice)\b.*\braw\b/i

/** `plate`: the line describes food as eaten (describe your meal), not a recipe ingredient. `mine`: only the person's own foods. */
export async function matchLine(db: Db, userId: string, line: string, opts: { plate?: boolean; locale?: string; mine?: boolean } = {}) {
  const p = parseIngredientLine(line, opts.locale)
  const asked = p.food
  // "200 g de riz" is what the person calls "Riz"
  p.food = p.food.replace(/^(?:de|di|du|d)\s+(?=\S)/i, '')
  const name = searchKey(p.food)
  // a food the person made and called this is what they mean, however it is cooked
  const mine = name.length > 1 ? (await searchFoods(db, userId, { q: p.food, page: 1, pageSize: 10, complete: false, mine: true } as SearchInput, opts.locale)).items : []
  const own = mine.find((f) => searchKey(f.name) === name)
  if (!own) p.food = sugarFree(p.food.replace(NOT_COOKED, ' ').trim() || p.food, opts.locale)
  const raw = SAYS_RAW.test(line) || NOT_COOKED.test(line)
  if (!own && (!opts.plate || raw)) p.food = recipeWord(p.food, line, opts.locale)
  // one Chinese character is a whole word (蛋, 饭, 茶); one Latin letter is not. The ranges are the
  // ones searchKey keeps, so a character it would fold away cannot trigger a one-character search.
  const find = async (q: string) => (q.length >= 2 || /[々㐀-䶿一-鿿豈-﫿]/.test(q) ? (await searchFoods(db, userId, { q, page: 1, pageSize: opts.mine ? 1 : 10, complete: false, mine: opts.mine } as SearchInput, opts.locale)).items.find((f) => opts.mine || !f.createdBy || !onlyWith(f, name, opts.locale)) : undefined)
  // the spirit, which the catalogue does not have, is no cherry
  if ((!own && /^kirsch$/i.test(p.food)) || onlyAmount(p)) return { line, query: asked, food: null, amount: null, unit: 'g' }
  const cookedFirst = !own && (opts.plate ? !raw : saysCooked(line)) && eatenCooked(p.food, opts.locale) && !/ cooked$/.test(p.food)
  const cooked = cookedFirst ? await find(`${p.food} cooked`) : undefined
  // without cooked rice in the catalogue, that finds a cooked steak
  let found = own ?? (cooked && isMainly(cooked, p.food, opts.locale) ? cooked : undefined)
  // "1 potato": cooked potato "as ingredient" has no piece, the potato itself does
  if (!found || (!own && p.amount !== null && !p.unit && !pieceOf(found, line, p.slices))) {
    const plain = await find(p.food)
    if (!found || (plain && isMainly(plain, p.food, opts.locale) && pieceOf(plain, line, p.slices))) found = plain
  }
  let hit = found && reliable(found, p.food) ? found : undefined
  // "300毫升无糖豆浆": found by its "unsweetened" alone, that is an iced tea
  if (hit && SUGAR_FREE.test(p.food) && !own) {
    const rest = searchKey(p.food.replace(SUGAR_FREE, ' '))
    const en = englishFor(rest, opts.locale)[0] ?? rest
    const about = (f: Food) => en.split(' ').some((w) => searchKey(f.name).includes(w))
    if (!about(hit)) {
      const other = await find(`${en} unsweetened`)
      hit = other && about(other) && SUGAR_FREE.test(other.name) ? other : undefined
    }
  }
  // out of a tin: the canned one, if there is one. Dried pulses weigh a third of what is in it, so then the person is asked
  let dry = false
  if (hit && p.tin && !hit.createdBy && !/\bcanned\b/i.test(hit.name)) {
    const en = englishFor(searchKey(p.food), opts.locale)[0] ?? searchKey(p.food)
    const list = (await searchFoods(db, userId, { q: `${en} canned`, page: 1, pageSize: 30, complete: false, mine: opts.mine } as SearchInput, 'en')).items.filter((f) => /\bcanned\b/i.test(f.name) && sameKind(f, en, 'en'))
    const canned = list.find((f) => !/\b(?:fat added|syrup|soup|stew|reduced|low)\b/i.test(f.name)) ?? list[0]
    if (canned) hit = canned
    else dry = /\b(?:beans?|chickpeas?|lentils?|peas)\b/i.test(hit.name)
  }
  // "2 tbsp olive oil": the first olive oil may not say what a spoon weighs, the next one does
  if (hit && p.unit && isVolumeUnit(p.unit) && hit.basisUnit === 'g' && !hit.density && !hit.createdBy && weighed(hit, 1, p.unit) === null) {
    const first = hit
    const kcal = first.nutrients.energy ?? 0
    const more = (await searchFoods(db, userId, { q: p.food, page: 1, pageSize: 40, complete: false, mine: opts.mine } as SearchInput, opts.locale)).items
    hit = more.find((f) => weighed(f, 1, p.unit!) !== null && reliable(f, p.food) && sameKind(f, p.food, opts.locale) && Math.abs((f.nutrients.energy ?? 0) - kcal) <= Math.max(5, kcal * 0.1)) ?? first
  }
  // an own olive oil that says nothing about spoons: a spoon of it weighs what a spoon of any olive oil does
  let like: Food | undefined
  if (own && hit === own && p.unit && isVolumeUnit(p.unit) && own.basisUnit === 'g' && !own.density && weighed(own, 1, p.unit) === null) {
    const kcal = own.nutrients.energy ?? 0
    const more = (await searchFoods(db, userId, { q: p.food, page: 1, pageSize: 40, complete: false } as SearchInput, opts.locale)).items
    like = more.find((f) => !f.createdBy && weighed(f, 1, p.unit!) !== null && sameKind(f, p.food, opts.locale) && Math.abs((f.nutrients.energy ?? 0) - kcal) <= Math.max(5, kcal * 0.1))
  }
  // two decilitres of syrup in a glass are mostly water, and the catalogue only has it undiluted
  if (opts.plate && hit && p.amount && (/^(?:sweetener, )?syrups?\b/i.test(hit.name) || /^syrups?\b/.test(englishFor(name, opts.locale)[0] ?? name))) {
    const ml = p.unit && isVolumeUnit(p.unit) ? p.amount * VOLUME_UNITS[p.unit] : 0
    if (ml >= 50 || (!p.unit && GLASS.test(line))) [like, hit] = [undefined, hit.createdBy ? hit : undefined]
  }
  let amount: number | null = null
  let unit = 'g'
  if (hit && p.amount !== null && !dry) {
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
    let piece = p.unit ? null : pieceOf(hit, line, p.slices)
    // half a loaf, half a cake or a bag of crisps is no half slice, no half cupcake and not one crisp
    if (piece && !p.slices && hit.source === 'usda' && (UNKNOWN_PACK.test(line) || (p.amount < 1 && PART_OF.test(piece.serving.label)))) piece = null
    const count = piece ? Math.round((p.amount / piece.per) * 100) / 100 : p.amount
    // "1 cup of milk" where a cup is one of its portions
    const cup = p.unit === 'cup' && !/^(?:candies|candy|chocolate candy)\b/i.test(hit.name) ? (hit.servings.find((s) => /^\s*1 cup\s*(, cooked|\(.*\))?$/i.test(s.label)) ?? null) : null
    const kcal = piece ? ((hit.nutrients.energy ?? 0) * piece.serving.quantity * count) / 100 : 0
    if (p.unit && fits(p.unit, p.amount)) [amount, unit] = [p.amount, p.unit]
    else if (cup && fits(`serving:${cup.id}`, p.amount)) [amount, unit] = [p.amount, `serving:${cup.id}`]
    else if (p.unit && weighed(hit, p.amount, p.unit) !== null) [amount, unit] = [weighed(hit, p.amount, p.unit)!, 'g']
    else if (like && p.unit) [amount, unit] = [weighed(like, p.amount, p.unit)!, 'g']
    // more than a meal: rather the wrong food or portion, or a whole pie where a slice was meant, so the person is asked
    else if (piece && !(hit.basisUnit !== 'serving' && kcal > (p.amount > 1 ? 1200 : 3000)) && fits(`serving:${piece.serving.id}`, count)) [amount, unit] = [count, `serving:${piece.serving.id}`]
    else if (!p.unit && !p.slices && hit.basisUnit === 'serving' && hit.servings[0]) [amount, unit] = [p.amount, `serving:${hit.servings[0].id}`]
  }
  // nobody knows what is on a plate: a cup of it for each to begin with, and the person is told it is assumed
  let assume: { amount: number; unit: string } | null = null
  const many = p.amount ?? 1
  if (hit && opts.plate && amount === null && !p.unit && many <= 10 && hit.basisUnit !== 'serving' && !UNPREPARED.test(hit.name)) {
    const bowl = BOWL.test(line) || /碗|(?<!\p{L})(?:bát|chén|tô)(?!\p{L})/iu.test(line)
    const plate = bowl || PORTION.test(line) || /[盘盤碟份]|(?<!\p{L})(?:đĩa|phần|suất)(?!\p{L})/iu.test(line)
    const cup = plate ? hit.servings.find((s) => /^\s*1 cup\s*(?:,\s*(?:cooked|nfs|hot)|\([^)]*\))?\s*$/i.test(s.label)) : undefined
    const per100 = hit.nutrients.energy ?? 0
    // nobody has a cup of butter, honey or almonds: a spoon of what is spread or poured, a handful of the rest
    const tooMuch = !!cup && (cup.quantity * per100) / 100 > 500
    const rich = plate && hit.basisUnit === 'g' && per100 >= 300 && (!cup || tooMuch)
    // cake, pie and quiche come by the slice, and theirs is known
    const slice = plate && hit.basisUnit === 'g' && (rich || tooMuch) ? hit.servings.find((s) => /^\s*1 (?:regular |medium )?(?:piece|slice)(?!\p{L})(?!.*(?:thin|small|large|bite|mini))/iu.test(s.label) && s.quantity >= 20 && (s.quantity * per100) / 100 <= 800) : undefined
    const spoon = rich && !bowl ? hit.servings.find((s) => /^\s*1 (?:tbsp|tablespoon)\s*$/i.test(s.label)) : undefined
    if (slice) assume = { amount: many, unit: `serving:${slice.id}` }
    else if (cup && !rich) assume = { amount: many, unit: `serving:${cup.id}` }
    else if (spoon) assume = { amount: many, unit: `serving:${spoon.id}` }
    else if ((rich && cup) || (HANDFUL.test(line) && hit.basisUnit === 'g')) assume = { amount: Math.round(many * 30), unit: 'g' }
  }
  return { line, query: asked, food: hit ? foodDto(hit) : null, amount, unit, ...(assume ? { assume } : {}) }
}

/** Whether a food has every word of what was typed, or of its translation: buckwheat flour is no stand-in for flour. */
function sameKind(hit: Food, query: string, locale?: string): boolean {
  const words = new Set(searchKey(hit.name).split(/[^\p{L}]+/u))
  const key = searchKey(query)
  const en = englishFor(key, locale)[0] ?? key
  // rolled or not, oats weigh the same by the cup
  const said = en.split(/[^\p{L}]+/u).filter((w) => w && w !== 'rolled')
  // "Fish, tuna, ..." and "Nuts, coconut milk, ...": the food comes after the group
  const parts = hit.name.split(',')
  const main = searchKey(parts.slice(0, /^(?:fish|nuts|seeds|spices|beans)$/i.test(parts[0]) ? 2 : 1).join(' ')).split(/[^\p{L}]+/u)
  const asked = new Set([...said, ...key.split(' ')])
  // a dish or a paste made of it is another food
  if ([...words].some((w) => /^(?:with|creamed|mashed|butter|spread|style|fried|juice)$/.test(w) && !asked.has(w)) || /fat added/i.test(hit.name)) return false
  if (!main.filter(Boolean).every((w) => asked.has(w) || asked.has(w.replace(/s$/, '')) || asked.has(w + 's') || /^(?:products?|nuts?|seeds?|spices?|fish|beans)$/.test(w))) return false
  return said.some((w) => main.includes(w) || main.includes(w + 's')) && said.every((w) => words.has(w) || words.has(w + 's') || words.has(w.replace(/s$/, '')))
}

/** Whether the food itself is what was typed, not something that goes with it: what stands before the first comma. */
function isMainly(hit: Food, query: string, locale?: string): boolean {
  const one = (w: string) => w.replace(/(es|s|n)$/, '')
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).map(one)
  const first = new Set(words(hit.name.split(',')[0]))
  // a plate of spaghetti is not the squash
  if (first.has('squash') && /^spaghett/i.test(query) && !/squash|k(?:ü|ue)rbis|courge|zucca|calabaza|ab(?:ó|o)bora/i.test(query)) return false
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
