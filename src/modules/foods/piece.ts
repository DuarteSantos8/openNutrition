// "2 eggs", "10 grapes", "a coffee": which portion of a food one of it is. A count is only filled in where a portion
// plainly is one piece; anything else comes back empty and the person is asked. A cup guessed is a meal logged wrong.
import { slicesIn } from '@/lib/import/recipe'

interface Portion { id: string; label: string; quantity: number }
/** One counted thing is `1 / per` of that portion: "6 crackers" holds six. */
export interface Piece<P> { serving: P; per: number }

const word = (list: string) => new RegExp(`(?<!\\p{L})(?:${list})(?!\\p{L})`, 'iu')
const LARGE = word('large|big|gro(?:ss|ß)(?:e[nrsm]?)?|grand(?:e?s?|i)|gros(?:se)?s?')
const SMALL = word('small|little|klein(?:e[nrsm]?)?|petite?s?|piccol[aoei]|pequeñ[ao]s?|pequen[ao]s?')
const EXTRA = word('extra|jumbo|sharing|king|family|thin|thick|giant')
const MEDIUM = word('medium|regular|standard|mittel(?:gross)?(?:e[nrs]?)?|mittlere[nrs]?|moyen(?:ne)?s?|median[oa]s?|médi[oa]s?')
const MEASURE = word('cups?|tbsp|tsp|tablespoons?|teaspoons?|fl\\.? oz|oz|ounces?|lbs?|pounds?|ml|quart|pint|gallon|inch|cubic|guideline|calorie|nlea|reference')
// a bit of the food, or a size few people mean
const BIT = word('strips?|rings?|sticks?|sections?|segments?|sprigs?|leaf|leaves|chunks?|flower(?:et)?s?|florets?|claws?|legs?|kernels?|spears?|stalks?|pats?|cubes?|wedges?|halves|half|quarter|mini(?:ature)?|bite[- ]size|fun size|silver dollar|snack[- ]size|single serving|packages?|packets?|pouch|pot|jar|recipe')
const WEIGHT_ONLY = /^\s*[\d.,]+\s*(?:g|gr|kg|ml|cl|dl|l|oz|lb)\.?\s*$/i
// a number before one of these is a weight or a volume, however the packet spells it: "100 grams", "30 GRM", "8 onces"
const UNIT_WORD = /^(?:g|gr|grm|gramm?e?s?|gram[mo]i?s?|gramas?|kg|kilo\w*|ml|mlt|millilit\w*|mililit\w*|cl|dl|l|lit(?:er|re|ro)s?|litri|oz|ounces?|onces?|onzas?|oncia|onças?|fl|lbs?|pounds?|cups?|tbsp|tsp|tablespoons?|teaspoons?|tassen?|tasses?|tazz[ae]|tazas?|x[ií]caras?|chávenas?|el|tl|esslöffel|teelöffel|c|克|公克|千克|公斤|毫升|升|杯|汤匙|湯匙|茶匙)(?!\p{L})/iu
const REFERENCE = /reference serving/i

/** "a plate of", "2 Portionen", "une assiette de" */
export const PORTION = word('servings?|portion(?:en|s)?|helpings?|plates?|teller|assiettes?|porzion[ei]|piatt[oi]|raci[óo]n(?:es)?|porci[óo]n(?:es)?|platos?|por[çc](?:ão|ao|ões|oes)|pratos?')
export const BOWL = word('bowls?|schüsseln?|schalen?|bols?|ciotol[ae]|cuencos?|tigelas?')
export const HANDFUL = word('handfuls?|handvoll|poignées?|manciat[ae]|puñados?|punhados?')
// a portion the person named: then it is that one or none. `soft` ones are also just a way to count
// ("2 Stück Apfel"), and a `vessel` never holds a single berry
const NAMED: { said: RegExp; label: RegExp; soft?: boolean; vessel?: boolean }[] = [
  { said: word('sticks?'), label: word('sticks?') },
  { said: word('stalks?|ribs?|stängel|stangen?'), label: word('stalks?') },
  { said: word('heads?|kopf|köpfe|têtes?|cabezas?|cabeças?'), label: word('heads?|bulbs?') },
  { said: word('cloves?|zehen?|gousses?|spicchi?o?|dientes?|dentes?'), label: word('cloves?') },
  { said: word('cans?|tins?|dosen?|canettes?|boîtes?|lattin[ae]|latas?'), label: word('cans?|dosen?|canettes?|lattina|lata') },
  { said: word('bottles?|flaschen?|bouteilles?|bottigli[ae]|botellas?|garrafas?'), label: word('bottles?|flaschen?|bouteilles?|bottiglia|botella|garrafa') },
  { said: word('glass(?:es)?|gl(?:a|ä)s(?:er)?|mugs?|verres?|bicchier[ei]|vasos?|copas?|copos?|taças?'), label: word('glass|glas|mugs?|cup|verre|bicchiere|vaso|copa|copo|taça'), soft: true, vessel: true },
  { said: word('becher|tubs?|punnets?|pots?|barquettes?|vasett[oi]'), label: word('becher|tubs?|pots?|containers?|cup'), soft: true, vessel: true },
  { said: PORTION, label: word('servings?|portions?|portionen') },
  { said: word('tafeln?|tablettes?|tavolett[ae]|tabletas?|tabletes?'), label: word('tafel|tablette|tavoletta|tableta|tablete') },
  { said: word('squares?|carr(?:é|e)s?|quadratin[oi]|quadradinhos?'), label: word('squares?|carré|pieces?') },
  { said: word('bunch(?:es)?|bund|maços?|bottes?|mazz[oi]|manojos?'), label: word('bunch|bund') },
  { said: HANDFUL, label: word('handful|handvoll') },
  { said: word('scoops?|kugeln?|boules?|pallin[ae]|bolas?'), label: word('scoops?|kugel|boule') },
  { said: word('jars?|tarros?|bocal|bocaux|barattol[oi]'), label: word('jars?') },
  { said: word('packs?|pck|pkg|päckchen|pacotes?|paquetes?|sobres?|bustin[ae]|bags?|beutel|sachets?|packages?|packets?|packung(?:en)?|paquets?'), label: word('bags?|beutel|sachets?|packages?|packets?|packung|paquet') },
  { said: BOWL, label: word('bowls?|schüssel|schale') },
  { said: word('pieces?|st(?:ü|ue)cke?|morceaux?|pezz[oi]|piezas?|trozos?|peda(?:ç|c)os?|miếng|parts?(?=\\s+(?:de|d[\'’]))'), label: word('pieces?|st(?:ü|ue)ck|morceau|pezzo|pieza|trozo|pedaço|miếng'), soft: true },
  { said: word('bars?|riegel|barres?|barrett[ae]|barritas?'), label: word('bars?|riegel|barre|barretta|barrita'), soft: true },
]

// one in the records is twice or a quarter of what people have on their plate
const OTHER_SIZE = /^(?:fish, fish sticks|dumpling)(?!\p{L})/iu
// comes apart into pieces nobody means by "one"
const CUT_UP = /^(?:cauliflower|broccoli|celery|cabbage|lettuce|pineapple|melons?|watermelon|pumpkin|squash|fennel|leeks?)(?!\p{L})/iu

/** The label without what stands in brackets and the number it starts with. */
const bare = (label: string) => label.replace(/\([^)]*\)/g, ' ').replace(/^\s*(?:\d+\/\d+|\d+(?:[.,]\d+)?)\s*/, '').trim()
/** How many a portion holds: "10 raspberries" ten, "1 small" one, "30 g" is no count. */
function holds(label: string, fractions: boolean): number {
  const m = /^\s*(\d+)(?:\/(\d+)|[.,](\d+))?\s*(?=\p{L})/u.exec(label)
  if (!m || UNIT_WORD.test(label.slice(m[0].length))) return 1
  // "0.5 breast" of the USDA is half of one; "1/8 pizza" on a packet is what the maker calls a portion
  if (m[2] || m[3]) return fractions ? (m[2] ? Number(m[1]) / Number(m[2]) : Number(`${m[1]}.${m[3]}`)) || 1 : 1
  return Number(m[1]) || 1
}
const single = (w: string) => w.toLowerCase().replace(/ies$/, 'y').replace(/(ch|sh|x|ss|o)es$/, '$1').replace(/([^s])s$/, '$1')

export function pieceOf<P extends Portion>(food: { name: string; source: string; servings: P[] }, line: string, slices = false): Piece<P> | null {
  const all = food.servings.filter((s) => !REFERENCE.test(s.label))
  const as = (serving: P | undefined): Piece<P> | null => (serving ? { serving, per: holds(serving.label, food.source === 'usda') } : null)
  const best = (rank: (s: P) => number, from = all) => {
    const [first] = from.map((s) => ({ s, r: rank(s) })).filter((x) => x.r < 99).sort((a, b) => a.r - b.r)
    return as(first?.s)
  }
  if (slices) {
    const cut = all.filter((s) => slicesIn(s.label))
    const hit = best((s) => (MEDIUM.test(s.label) ? 0 : BIT.test(s.label) || EXTRA.test(s.label) || /not eaten/i.test(s.label) ? 2 : 1), cut)
    if (hit) return { ...hit, per: slicesIn(hit.serving.label)! }
    // a slice of pizza is called a piece
    return best((s) => (word('pieces?').test(s.label) ? (/nfs/i.test(s.label) ? 0 : 1) : 99))
  }
  const said = NAMED.find((n) => n.said.test(line))
  if (said) {
    const hit = best((s) => (said.label.test(s.label) && !word('fun size|sharing|king|mini(?:ature)?|cooked').test(s.label) ? holds(s.label, true) === 1 ? (LARGE.test(line) && LARGE.test(s.label)) || (SMALL.test(line) && SMALL.test(s.label)) ? -1 : (/nfs/i.test(s.label) || MEDIUM.test(s.label) ? 0 : LARGE.test(s.label) && !LARGE.test(line) ? 1.5 : 1) : 2 : 99))
    if (hit) return hit
    // "fish sticks", "a chocolate bar": there the word is the food's own name
    if (!said.soft && !said.said.test(food.name) && (said.said !== PORTION || food.source === 'usda')) return null
  }
  const wants = LARGE.test(line) ? LARGE : SMALL.test(line) ? SMALL : MEDIUM.test(line) ? MEDIUM : null
  if (food.source === 'usda' && !said && (OTHER_SIZE.test(food.name) || (/tortilla/i.test(line) && /^egg omelet/i.test(food.name)))) return null
  // someone's own food, or a product: its portions were put there on purpose, the first is the usual one
  if (food.source !== 'usda') return best((s) => (WEIGHT_ONLY.test(s.label) ? 5 : wants?.test(s.label) ? 0 : 1))

  // a drink comes by the cup, can or bottle
  if (all.some((s) => /^\s*1 fl\.? oz(?! of)/i.test(s.label))) {
    const size = wants && all.find((s) => wants.test(bare(s.label)) && !EXTRA.test(s.label) && !MEASURE.test(bare(s.label)) && !BIT.test(s.label))
    // the small can is the usual one of that brand
    const drink = size || (/red bull/i.test(food.name) && all.find((s) => /can.*\(8(?:\.\d+)? fl oz/i.test(s.label))) || all.find((s) => /^\s*1 (?:cup|mug|glass|can|bottle)(?!\p{L})(?! of)/iu.test(s.label))
    if (drink) return as(drink)
  }
  const own = new Set([...food.name.split(',')[0].split(/[^\p{L}]+/u), ...line.split(/[^\p{L}]+/u)].filter((w) => w.length > 2).map(single))
  const egg = /^eggs?(?!\p{L})/iu.test(food.name)
  const one = best((s) => {
    const label = bare(s.label)
    if (MEASURE.test(label) || BIT.test(label)) return 99
    const start = single(/^\p{L}+/u.exec(label)?.[0] ?? '')
    if (start === 'cherry' && !own.has('cherry')) return 99
    const many = holds(s.label, true) === 1 ? 0 : 0.5
    if (word('slices?').test(label)) return /^(bread|toast)/i.test(food.name) ? (MEDIUM.test(label) ? 1 : 3) + many : /^slice, any size/i.test(label) ? 6 : 99
    const [big, little, extra] = [LARGE.test(label), SMALL.test(label), EXTRA.test(label)]
    if (extra) return 99
    // "1 piece" of a cauliflower is a floret, of sushi or a chocolate it is the thing itself. "1 piece, small pizza" is neither
    if (word('pieces?').test(label)) return /^pieces?(?:, nfs)?$/i.test(label) && !CUT_UP.test(food.name) ? 5 + many : 99
    if (wants?.test(label)) return many
    if (!big && !little && !MEDIUM.test(label) && (own.has(start) || /^(fruit|whole|each|item|personal|bar)(?!\p{L})/iu.test(label))) return 1 + many
    // the usual size of an egg is large, of everything else medium
    if (egg ? big : MEDIUM.test(label)) return 2 + many
    if (big || little || MEDIUM.test(label)) return 3 + many
    return (/serving|portion/i.test(label) ? 6 : 4) + many
  })
  if (!one || !said) return one
  const each = one.serving.quantity / one.per
  // "a piece of pineapple" is not the pineapple, "a tub of raspberries" not one raspberry
  return (said.vessel ? each < 30 : each > 400) ? null : one
}
