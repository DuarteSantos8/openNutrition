// Ranks catalogue entries for one food from a photo: plain, generic foods first; mixed dishes,
// other products made from the food and branded entries lower. The weights were tuned on 212 test
// photos (#69); tests/unit/ai-rank.test.ts pins down the cases that matter.

export interface Guess {
  name: string
  searchTerms: string[]
}

export interface Entry {
  name: string
  source: string
  kcal: number | null
}

/** A score below this means the entry is not the food at all. */
export const NO_MATCH = -50
/** The score of an entry that can never be the food. */
const NEVER = -99
/** From about this score an entry names the food itself rather than only sharing a word with it. */
export const GOOD_MATCH = 3

const wordSet = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

/** Words the catalogue writes differently, mapped to its word. */
const SAME: Record<string, string> = {
  aubergine: 'eggplant',
  courgette: 'zucchini',
  rocket: 'arugula',
  prawn: 'shrimp',
  minced: 'ground',
  mince: 'ground',
  beetroot: 'beet',
  capsicum: 'pepper',
  coriander: 'cilantro',
  grated: 'shredded',
  rasher: 'slice',
  yoghurt: 'yogurt',
  omelette: 'omelet',
  sauteed: 'cooked',
  steamed: 'cooked',
  mayo: 'mayonnaise',
  bun: 'roll',
  chilli: 'chili',
  roast: 'roasted',
  lasagne: 'lasagna',
  wholemeal: 'wheat',
  wholegrain: 'wheat',
}

/** Shape and serving words: they never name the food. */
const FORM = wordSet('slice sliced piece chunk cube cubed diced chopped shredded strip wedge half halved floret leaf spear stick kernel fillet portion small large medium whole fresh plain mixed baby crispy seasoned thin thick of the a an and or some cut')
const COOK = wordSet('cooked boiled fried stir grilled roasted baked braised stewed poached scrambled toasted pan seared broiled prepared heated')
const DRY = wordSet('raw dry uncooked')
const READY = wordSet('canned drained jarred')
/**
 * Filler in catalogue names ("NFS", "regular", "commercially prepared", "Includes foods for USDA's
 * Food Distribution Program"). Every other word the model did not say costs an entry a little;
 * these cost nothing.
 */
const NEUTRAL = wordSet('nfs ns as to fat type form only year round average all variety commercial commercially regular unenriched enriched salt added no not without with meat lean separable trimmed choice select grade cut skin eaten from includes for usda food distribution program method ripe red style made home recipe broiler fryer broilers fryers edible part nature unspecified in')
/** First words of a catalogue name that are a category, so the food is the next part ("Nuts, almonds"). */
const CATEGORY = wordSet('nut seed fish cheese oil melon spice crustacean mollusk game bread roll salad dressing sauce vegetable fruit bean squash pepper lettuce onion potato mushroom berry sausage pork beef cereal')
/** Categories that are a product of their own: "Bread, vegetable" is bread. */
const PRODUCT = wordSet('bread roll sauce dressing sausage cereal')
/** Words that turn the food into another product ("Apple juice", "Potato chips"): they cost an entry a lot, unless the model said them too. */
const OTHER = wordSet('deli prepackaged luncheon corned cured free imitation bao hut domino school babyfood infant juice nectar chip powder dehydrated dried flour sauce soup pie cake cookie candy snack bar drink beverage smoothie shake whey protein flavor flavored flavour oil butter syrup jam spread dip pizza pasta macaroni noodle sandwich salad casserole meatless vegetarian breaded coated creamed pickled sweetened concentrate cracklings pepperoni seed skin gravy cream cheese bread croissant cracker granola cereal yogurt chocolate pudding burger stuffed filled glazed candied frozen liver giblet gizzard heart tongue kidney feet tail ear')
/** Eaten cooked; the dry entry weighs about a third as much. */
const STAPLES = wordSet('rice pasta spaghetti macaroni noodle quinoa couscous bulgur barley millet lentil chickpea oatmeal porridge farro buckwheat penne bean')
const ANIMAL = wordSet('chicken beef pork steak turkey lamb fish salmon tuna cod mackerel egg bacon sausage meat patty duck veal shrimp tilapia')

function singular(w: string) {
  if (w.length < 4) return w
  if (w.endsWith('oes')) return w.slice(0, -2)
  if (w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (w === 'leaves') return 'leaf'
  if (w === 'halves') return 'half'
  if (/(sh|ch|x|ss)es$/.test(w)) return w.slice(0, -2)
  if (/[^su]s$/.test(w)) return w.slice(0, -1)
  return w
}

function words(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/)
    .filter((w) => w.length > 1)
    .map(singular)
    .map((w) => (Object.hasOwn(SAME, w) ? SAME[w] : w))
}

const describes = (w: string) => FORM.has(w) || COOK.has(w) || DRY.has(w)

/** "sliced cherry tomatoes with basil": naming words [cherry, tomato], head word "tomato". */
function core(name: string) {
  const main = name.replace(/\(.*?\)/g, ' ').split(/,|\bwith\b|\bin\b|\bon\b|\btopped\b|\//i)[0]
  const mainWords = words(main)
  const naming = mainWords.filter((w) => !describes(w))
  return {
    all: new Set(words(name)),
    main: new Set(mainWords),
    naming,
    head: naming.at(-1) ?? mainWords.at(-1) ?? '',
  }
}

/** What to search for: the full name, its naming words, its head word and the first search terms. */
export function queriesFor(g: Guess): string[] {
  const c = core(g.name)
  const queries = [g.name, c.naming.join(' '), c.head, ...g.searchTerms.slice(0, 3)].map((q) => q.trim().toLowerCase())
  return [...new Set(queries.filter((q) => q.length > 1))]
}

/** How well one name the model gave fits a catalogue entry. */
function fit(name: string, entry: string): number {
  const c = core(name)
  if (!c.head) return NEVER
  // "Nuts, almonds, dry roasted" -> [[nut], [almond], [dry, roasted]]
  const parts = entry.replace(/\(.*?\)/g, ' ').split(',').map(words).filter((p) => p.length)
  if (!parts.length) return NEVER
  const all = new Set(parts.flat())
  if (!all.has(c.head)) return NEVER

  let s = 0
  // skip leading category parts to the part that names the food
  let at = 0
  while (at < parts.length - 1 && parts[at].every((w) => CATEGORY.has(w)) && !parts[at].includes(c.head)) at++
  if (parts.slice(0, at).flat().some((w) => PRODUCT.has(w) && !c.main.has(w))) s -= 2

  if (parts[at].includes(c.head)) {
    s += 3
    // "tomato sauce" is sauce: the last naming word of the part is the food
    const named = parts[at].filter((w) => !describes(w) && !NEUTRAL.has(w))
    const last = named.at(-1)
    if (last && last !== c.head && !c.main.has(last)) s -= 2
    s -= named.filter((w) => !c.all.has(w)).length * 0.8
  } else s += 0.3

  s += (2 * c.naming.filter((w) => all.has(w)).length) / Math.max(1, c.naming.length)

  for (const w of all) {
    if (c.all.has(w)) continue
    if (OTHER.has(w) && !(at > 0 && parts[0].includes(w))) s -= 1.5
    else if (!NEUTRAL.has(w) && !describes(w)) s -= 0.15
  }

  // "pizza, no cheese" is not a cheese pizza, and an egg with meat is not an egg
  for (const m of entry.toLowerCase().matchAll(/\b(?:no|without) (\w+)/g)) if (c.all.has(singular(m[1]))) s -= 3
  for (const m of entry.toLowerCase().matchAll(/\bwith (meat|cheese|sauce|gravy|chicken|bacon|sausage|egg|beans|nuts|chocolate|fruit)\b/g)) if (!c.all.has(singular(m[1]))) s -= 1

  // cooked or dry: a staple on a plate is cooked, meat is usually cooked, the rest follows the name
  const said = [...c.all]
  const saysDry = said.some((w) => DRY.has(w))
  const saysCooked = !saysDry && said.some((w) => COOK.has(w))
  const cooked = [...all].some((w) => COOK.has(w))
  const dry = [...all].some((w) => DRY.has(w))
  const ready = [...all].some((w) => READY.has(w))
  if (!saysDry && c.naming.some((w) => STAPLES.has(w)) && !/green bean/.test(name)) s += cooked || ready ? 1 : -3
  else if (saysCooked || (!saysDry && c.naming.some((w) => ANIMAL.has(w)))) s += cooked ? 1 : dry ? -0.8 : 0
  else s += dry ? 0.5 : cooked ? -0.3 : 0

  // the same way of cooking
  s += said.filter((w) => COOK.has(w) && w !== 'cooked' && all.has(w)).length * 0.4
  if (all.has('fried') && !c.all.has('fried')) s -= 0.7
  // gravy, soup and pudding on a plate are prepared, not powder
  if (!saysDry && /\bdry\b(?! (roasted|grated|heat))/i.test(entry)) s -= 1.5
  return s
}

/**
 * How well a catalogue entry matches one food from the photo. Higher is better; below NO_MATCH
 * the entry is not the food, and an entry without calories never matches.
 *
 * The entry is scored against the model's name and against its first search terms. A search term
 * may find an entry the name misses, but costs 1.5, so an equally good match on the name wins.
 * Entries from Open Food Facts cost 1.5: they are packaged products, and a photo of a plate rarely
 * shows which one. The user's own foods get 1 extra.
 *
 * For "roasted sweet potato", USDA's "Sweet potato, cooked, baked in skin, flesh, without salt"
 * ranks high. Herr's "Fire roasted sweet corn potato chips" (Open Food Facts) shares the words but
 * loses points for "chip" (another product) and for its source, so it ends up far lower.
 */
export function matchScore(g: Guess, e: Entry): number {
  if (e.kcal === null || e.kcal === undefined) return NEVER
  const own = fit(g.name, e.name)
  const other = Math.max(NEVER, ...g.searchTerms.slice(0, 3).map((t) => fit(t, e.name)))
  const source = e.source === 'off' ? -1.5 : e.source === 'user' ? 1 : 0
  return Math.max(own, other - 1.5) + source
}
