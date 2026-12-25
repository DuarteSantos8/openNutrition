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
const MEDIUM = word('medium|regular')
const MEASURE = word('cups?|tbsp|tsp|tablespoons?|teaspoons?|fl\\.? oz|oz|ounces?|lbs?|pounds?|ml|quart|pint|gallon|inch|cubic|guideline|calorie|nlea|reference|yields?')
// a bit of the food, or a size few people mean
const BIT = word('strips?|rings?|sticks?|sections?|segments?|sprigs?|leaf|leaves|chunks?|flower(?:et)?s?|florets?|claws?|legs?|kernels?|spears?|stalks?|pats?|cubes?|wedges?|halves|half|quarter|mini(?:ature)?|bite[- ]size|fun size|silver dollar|snack[- ]size|single serving|packages?|packets?|pouch|pot|jar|recipe')
const WEIGHT_ONLY = /^\s*[\d.,]+\s*(?:g|gr|kg|ml|cl|dl|l|oz|lb)\.?\s*$/i
const REFERENCE = /reference serving/i

// a portion the person named: then it is that one or none. `soft` ones are also just a way to count ("2 Stück Apfel")
const NAMED: { said: RegExp; label: RegExp; soft?: boolean }[] = [
  { said: word('sticks?'), label: word('sticks?') },
  { said: word('heads?|kopf|köpfe|têtes?|cabezas?|cabeças?'), label: word('heads?|bulbs?') },
  { said: word('cloves?|zehen?|gousses?|spicchi?o?|dientes?|dentes?'), label: word('cloves?') },
  { said: word('cans?|dosen?|canettes?|boîtes?|lattin[ae]|latas?'), label: word('cans?|dosen?|canettes?|lattina|lata') },
  { said: word('bottles?|flaschen?|bouteilles?|bottigli[ae]|botellas?|garrafas?'), label: word('bottles?|flaschen?|bouteilles?|bottiglia|botella|garrafa') },
  { said: word('glass(?:es)?|gl(?:a|ä)s(?:er)?|mugs?|verres?|bicchier[ei]|vasos?|copas?|copos?|taças?'), label: word('glass|glas|mugs?|cup|verre|bicchiere|vaso|copa|copo|taça'), soft: true },
  { said: word('bunch(?:es)?|bund|bottes?|mazz[oi]|manojos?'), label: word('bunch|bund') },
  { said: word('handfuls?|handvoll|poignées?|manciat[ae]|puñados?|punhados?'), label: word('handful|handvoll') },
  { said: word('scoops?|kugeln?|boules?|pallin[ae]|bolas?'), label: word('scoops?|kugel|boule') },
  { said: word('bags?|beutel|sachets?|packages?|packets?|packung(?:en)?|paquets?'), label: word('bags?|beutel|sachets?|packages?|packets?|packung|paquet') },
  { said: word('bowls?|schüsseln?|schalen?'), label: word('bowls?|schüssel|schale') },
  { said: word('pieces?|st(?:ü|ue)cke?|morceaux?|pezz[oi]|piezas?|trozos?|peda(?:ç|c)os?|miếng'), label: word('pieces?|st(?:ü|ue)ck|morceau|pezzo|pieza|trozo|pedaço|miếng'), soft: true },
  { said: word('bars?|riegel|barres?|barrett[ae]|barritas?'), label: word('bars?|riegel|barre|barretta|barrita'), soft: true },
]

/** The label without what stands in brackets and the number it starts with. */
const bare = (label: string) => label.replace(/\([^)]*\)/g, ' ').replace(/^\s*(?:\d+\/\d+|\d+(?:[.,]\d+)?)\s*/, '').trim()
/** How many a portion holds: "10 raspberries" ten, "1 small" one, "30 g" is no count. */
function holds(label: string): number {
  if (WEIGHT_ONLY.test(label)) return 1
  const m = /^\s*(\d+)(?:\/(\d+)|[.,](\d+))?\s*(?=[\p{L}])/u.exec(label)
  if (!m || /^\s*[\d.,/]+\s*(?:g|gr|kg|ml|cl|dl|l|oz|lb|fl)\b/i.test(label)) return 1
  const n = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[3] ? `${m[1]}.${m[3]}` : m[1])
  return n > 0 ? n : 1
}
const single = (w: string) => w.toLowerCase().replace(/ies$/, 'y').replace(/(ch|sh|x|ss|o)es$/, '$1').replace(/([^s])s$/, '$1')

export function pieceOf<P extends Portion>(food: { name: string; source: string; servings: P[] }, line: string, slices = false): Piece<P> | null {
  const all = food.servings.filter((s) => !REFERENCE.test(s.label))
  const as = (serving: P | undefined): Piece<P> | null => (serving ? { serving, per: holds(serving.label) } : null)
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
    const hit = best((s) => (said.label.test(s.label) && !word('fun size|sharing|king|mini(?:ature)?|cooked').test(s.label) ? holds(s.label) === 1 ? (/nfs/i.test(s.label) || MEDIUM.test(s.label) ? 0 : 1) : 2 : 99))
    if (hit) return hit
    // "fish sticks", "a chocolate bar": there the word is the food's own name
    if (!said.soft && !said.said.test(food.name)) return null
  }
  const wants = LARGE.test(line) ? LARGE : SMALL.test(line) ? SMALL : null
  // someone's own food, or a product: its portions were put there on purpose, the first is the usual one
  if (food.source !== 'usda') return best((s) => (WEIGHT_ONLY.test(s.label) ? 5 : wants?.test(s.label) ? 0 : 1))

  // a drink comes by the cup, can or bottle
  if (all.some((s) => /^\s*1 fl\.? oz(?! \(| of)/i.test(s.label) || /^\s*1 fl\.? oz$/i.test(s.label))) {
    const size = wants && all.find((s) => wants.test(bare(s.label)) && !EXTRA.test(s.label) && !MEASURE.test(bare(s.label)) && !BIT.test(s.label))
    const drink = size || all.find((s) => /^\s*1 (?:cup|mug|glass|can|bottle)(?!\p{L})(?! of)/iu.test(s.label))
    if (drink) return as(drink)
  }
  const own = new Set([...food.name.split(',')[0].split(/[^\p{L}]+/u), ...line.split(/[^\p{L}]+/u)].filter((w) => w.length > 2).map(single))
  const egg = /^eggs?(?!\p{L})/iu.test(food.name)
  return best((s) => {
    const label = bare(s.label)
    if (MEASURE.test(label) || BIT.test(label)) return 99
    const start = single(/^\p{L}+/u.exec(label)?.[0] ?? '')
    if (start === 'cherry' && !own.has('cherry')) return 99
    const many = holds(s.label) === 1 ? 0 : 0.5
    if (word('slices?').test(label)) return /^(bread|toast)/i.test(food.name) ? (MEDIUM.test(label) ? 1 : 3) + many : 99
    const [big, little, extra] = [LARGE.test(label), SMALL.test(label), EXTRA.test(label)]
    if (extra) return 99
    if (wants?.test(label)) return many
    if (!big && !little && !MEDIUM.test(label) && (own.has(start) || /^(fruit|whole|each|item|personal)/i.test(label))) return 1 + many
    // the usual size of an egg is large, of everything else medium
    if (egg ? big : MEDIUM.test(label)) return 2 + many
    if (big || little || MEDIUM.test(label)) return 3 + many
    // "1 piece" of a cauliflower is a floret: only when a piece is what was asked for
    if (word('pieces?').test(label)) return 99
    return (/serving|portion/i.test(label) ? 5 : 4) + many
  })
}
