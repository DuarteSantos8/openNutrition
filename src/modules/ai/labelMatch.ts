// Judges a catalogue food by its name in the person's own language (#155). The model names a food in
// English for the catalogue and gives a `label` in the app's language; a record that only has a French
// or a German name can be told apart by that label's own words, never by the English ones.
//
// No word lists per language beyond a few small ones: which word names the food follows from how the
// language builds a name. In French, Italian, Spanish, Portuguese and Vietnamese it comes first
// ("lentilles vertes cuites"), in German it is the noun, so the capital letter ("gekochter Reis"),
// and in Chinese the end of the word (绿扁豆).

const set = (s: string) => new Set(s.split(' '))

/** joins two nouns: "jus d'orange" has to be juice, and orange */
const JOIN = set('de d du des di del della dello dei degli do da dos das au aux a al alla alle ai aus vom von')
/** the rest is a side dish or a topping: "riz avec légumes" */
const WITH = /\s(?:avec|con|com|mit|with|and|với|in|en|em|et|e|y|und|và)\s|[,(;/]/iu
const ARTICLE = set('la le les l el il lo i gli un une uno una um uma der die das ein eine')
/** how much, not what */
const PORTION = set('tranche tranches morceau morceaux fetta fette pezzo pezzi rebanada rebanadas trozo trozos fatia fatias pedaco pedacos scheibe scheiben stuck stucke portion slice slices')
/** "alla griglia", "à la vapeur": how it was cooked, no part of the food */
const WAY = set('griglia plancha vapeur vapore vapor forno horno four parrilla chapa brasa tegamino ajillo padella poele poeles sarten frigideira grelha')
/** what an inflected word may end in where the other form ends differently: vert/vertes, uovo/uova, Ei/Eier */
const ENDINGS = set('e s es n en er ern em r m a o i x as os is te tes ne nes ta to ti')

const COOKED = /(?<!\p{L})(cuit|bouilli|vapeur|r[oô]ti|grill|cott[oaie]|bollit|cocid|hervid|cozid|gekocht|gegart|gebraten|ged[aä]mpft|lu[oộ]c|ch[ií]n(?!\p{L}))|熟|煮|蒸|炒|饭|飯|粥/iu
const CANNED = /(?<!\p{L})(conserve|bo[iî]te|scatola|lata|dose|abgetropft|[eé]goutt|sgocciolat|escurrid)|罐/iu
export const cookedWords = (s: string) => COOKED.test(s) || CANNED.test(s)

const isVi = (locale?: string) => locale === 'vi'
const HAN = /\p{Script=Han}/u
const han = (s: string) => [...s].filter((c) => HAN.test(c)).join('')

/** Lower case without accents; Vietnamese keeps its accents, they are what tells its words apart. */
function fold(s: string, locale?: string) {
  const low = s.toLowerCase().replace(/ß/g, 'ss')
  return isVi(locale) ? low.normalize('NFC') : low.normalize('NFD').replace(/\p{M}/gu, '')
}
const wordsOf = (s: string, locale?: string) => fold(s, locale).split(/[^\p{L}\p{M}]+/u).filter(Boolean)
const content = (w: string) => w.length > 1 && !JOIN.has(w) && !ARTICLE.has(w) && !PORTION.has(w)

/** The same word, whatever its ending: singular or plural, masculine or feminine. */
function same(a: string, b: string, locale?: string): boolean {
  if (a === b) return true
  if (isVi(locale)) return false
  // a pear is no pea
  if (locale === 'en') return singular(a).some((x) => singular(b).includes(x))
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  const [x, y] = [a.slice(n), b.slice(n)]
  if (n < 3 && !(n === 2 && (!x || !y))) return false
  return (!x || ENDINGS.has(x)) && (!y || ENDINGS.has(y))
}
/** German writes compounds as one word: Lachs in Lachsfilet, Brot in Vollkornbrot. */
const compound = (a: string, b: string) => {
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  return short.length >= 4 && (long.startsWith(short) || long.endsWith(short))
}

/** The words an entry must have to be this food at all. */
function required(label: string, locale?: string): string[] {
  const main = label.split(WITH)[0]
  if (locale === 'de') {
    const raw = main.split(/[^\p{L}\p{M}]+/u).filter((w) => w && content(fold(w)))
    const nouns = raw.filter((w, i) => i > 0 && /^\p{Lu}/u.test(w))
    return (nouns.length ? nouns.slice(-1) : raw.slice(0, 1)).map((w) => fold(w))
  }
  const words = wordsOf(main, locale)
  const out: string[] = []
  let next = true
  for (const w of words) {
    if (!isVi(locale) && JOIN.has(w)) next = true
    else if (next && content(w) && !WAY.has(w)) {
      out.push(w)
      next = false
    }
  }
  return out
}

/**
 * How well a name fits the label, on the scale of rank.ts (`matchScore`): about 5 for the same food in
 * other words, less for every word the label does not have; null when it is not that food.
 */
export function labelScore(label: string, name: string, locale?: string): number | null {
  if (HAN.test(label)) {
    const l = han(label)
    const n = han(name)
    if (!n) return null
    const tail = l.slice(-2)
    if (!(l.length === 1 ? n.startsWith(l) : n.includes(tail) || (n.length > 1 && l.includes(n)))) return null
    const known = [...l].filter((c) => n.includes(c)).length / l.length
    return 3 + 2 * known - Math.max(0, n.length - l.length) * 0.15
  }
  const need = required(label, locale)
  const parts = name.replace(/\(.*?\)/g, ' ').split(',').map((p) => wordsOf(p, locale).filter(content)).filter((p) => p.length)
  if (!need.length || !parts.length) return null
  const all = parts.flat()
  const de = locale === 'de'
  let s = 3
  for (const w of need) {
    if (all.some((x) => same(w, x, locale))) continue
    if (!de || !all.some((x) => compound(w, x))) return null
    s -= 1
  }
  const mine = wordsOf(label, locale).filter(content)
  const has = (x: string) => mine.some((w) => same(w, x, locale) || (de && compound(w, x)))
  s += (2 * mine.filter((w) => all.some((x) => same(w, x, locale) || (de && compound(w, x)))).length) / mine.length
  // "salade de lentilles" is a salad: another word names it, or the food only comes after the comma
  if (!parts[0].some((x) => same(need[0], x, locale) || (de && compound(need[0], x)))) s -= 1.5
  else if (!de && !same(need[0], parts[0][0], locale)) s -= 2
  parts.forEach((p, i) => (s -= p.filter((x) => !has(x)).length * (i ? 0.15 : 0.8)))
  return s
}

/** Words that differ between Swiss and High German; a model uses either, whatever the app is set to. */
const SWISS: [string, string][] = [
  ['thon', 'thunfisch'], ['poulet', 'hähnchen'], ['poulet', 'hühner'], ['poulet', 'huhn'], ['peperoni', 'paprika'], ['rüebli', 'karotten'], ['rüebli', 'möhren'], ['zucchetti', 'zucchini'], ['glace', 'eis'], ['rahm', 'sahne'],
  ['gipfeli', 'croissant'], ['nüsslisalat', 'feldsalat'], ['teigwaren', 'nudeln'], ['teigwaren', 'nudel'], ['kartoffelstock', 'kartoffelpüree'], ['weggli', 'brötchen'], ['kefen', 'zuckerschoten'], ['randen', 'rote bete'], ['randen', 'rote-bete-'],
  ['baumnuss', 'walnuss'], ['cervelat', 'wurst'], ['müesli', 'müsli'], ['hafermilch', 'haferdrink'],
]
/** also at the end of a word: Vanilleeis and Vanilleglace, but not the "eis" of Reis */
const AT_END = set('eis glace rahm sahne müsli müesli')
/** The label, and the same in the other German: "Thonsalat" is a "Thunfischsalat". */
export function sameInGerman(label: string, locale?: string): string[] {
  if (locale !== 'de') return [label]
  const out = [label]
  for (const pair of SWISS)
    for (const [a, b] of [pair, [pair[1], pair[0]]]) {
      // a short word only on its own: "Eisbergsalat" is no "Glacebergsalat"
      const re = new RegExp(`(?<!\\p{L})${a}${a.length < 4 ? '(?!\\p{L})' : ''}${AT_END.has(a) ? `|(?<=\\p{L})${a === 'eis' ? '(?<!r)' : ''}${a}(?!\\p{L})` : ''}`, 'iu')
      if (re.test(label)) out.push(label.replace(re, b[0].toUpperCase() + b.slice(1)))
    }
  return [...new Set(out)].slice(0, 5)
}

/** says how or whose, not what: "homemade", "light", "Mom's" */
const HOW = set(
  'hausgemacht hausgemachter hausgemachte hausgemachtes selbstgemacht selbstgemachter selbstgemachte natur nature naturel naturell light fettarm fettarmer fettarme mager klassisch klassischer frisch frischer frische klein kleiner kleine gross grosser grosse gekocht gekochter gekochte gekochtes gebraten gebratener gebratene gebratenes grilliert grillierter grilliertes grillierte ' +
    'oma omas opas mama mamas mein meine maison fait leger mamie fatto casa nonna casero casera abuela caseiro caseira grelhado grigliato grille grillee roti rotis ' +
    'madre padre zia zio tia tio abuelo avo mae pai papa papi papas maman mamma nonno papi tante onkel dad dads grandpa grandpas pepe mi meu minha mon ma bio organico biologico ecologico ' +
    'my mom moms mum mums grandma grandmas homemade home made plain fresh small large cooked boiled steamed fried stir grilled roasted baked braised stewed poached sliced chopped diced boneless skinless organic',
)
/** changes the food, not only how it was heated: fried rice, baked beans */
const FRIED = set('fried stir')
const OTHER_FOOD = set('fried stir baked')
const METHOD = set('cooked boiled steamed grilled roasted baked braised stewed poached')
const says = (w: string) => !HOW.has(w) && !WAY.has(w)

/** What `a` says that `b` does not: the "thon" of Thonsalat, next to a salad with pomegranate. */
function extra(a: string[], b: string[], locale?: string): string[] {
  return a.filter((w) => {
    if (!says(w) || b.some((x) => same(w, x, locale))) return false
    if (locale !== 'de') return true
    const inside = b.filter((x) => compound(w, x))
    if (inside.some((x) => x.length > w.length)) return false
    // a compound is known when all its parts are, bar the joining s or n; the "glace" may sit in "Rahmglace"
    const left = inside.reduce((r, x) => r.replace(x, ''), w)
    if (inside.length && HOW.has(left)) return false
    const rest = left.replace(/^[sn](?=.{4})/, '')
    return !inside.length || (rest.length > 2 && !(rest.length > 3 && b.some((x) => x.endsWith(rest))))
  })
}
/** What the longer words of `b` say on top of `a`: the yoghurt of "Joghurtsauce" next to "Sauce". */
const inCompounds = (b: string[], a: string[]) =>
  b.filter((x) => says(x) && !a.some((w) => same(w, x)) && a.some((w) => w.length < x.length && compound(w, x)) && a.reduce((r, w) => (w.length >= 4 ? r.replace(w, '') : r), x).length > 2)

/**
 * Two foods of the same kind that are not the same: each says something the other does not ("Thonsalat" and
 * "Salat mit Granatapfel", "red sauce" and "yoghurt sauce"). "Brot" and "Vollkornbrot" can be one food.
 */
function anotherKind(a: string[], b: string[], locale?: string): boolean {
  const more = extra(a, b, locale)
  const theirs = extra(b, a, locale)
  // fried rice next to steamed rice, baked beans next to green beans
  if (b.some((w) => FRIED.has(w) && !a.includes(w)) && a.some((w) => METHOD.has(w))) return true
  if (more.length && b.some((w) => OTHER_FOOD.has(w) && !a.includes(w))) return true
  return more.length > 0 && (theirs.length > 0 || (locale === 'de' && inCompounds(b, a).length > 0))
}

/** a cut, not the food: "filet de cabillaud" is cod */
const CUT = set('filet filets filetto filetti filete filetes file')

/** Words that name the dish when an ingredient stands next to them: "Banana bread", "Chips Paprika", "Compote pomme". */
const DISH: Record<string, Set<string>> = {
  en: set('sandwich sandwiches cookie cookies cake cakes soup salad bread pie sauce curry burger wrap toast bar bars shake smoothie cream pancake pancakes muffin muffins roll rolls bowl pasta pizza stew casserole chips crisps juice butter cheese milk yogurt yoghurt powder oil rice chicken puree paste ketchup jam pudding cereal porridge tart crumble noodles beans latte'),
  de: set('chips riegel saft sauce drink joghurt jogurt activia shake smoothie glace eis kuchen suppe salat brot tee schorle konfi konfiture marmelade pudding quark muesli musli pizza wahe waffeln'),
  other: set('compote jus sirop glace tarte sauce soupe gateau salade creme yaourt succo torta tarta sopa ensalada zumo suco bolo batido batida vitamina gelato insalata zuppa crema mermelada confiture marmellata geleia helado sorvete galette galletas biscuits barre barretta barrita chips pan pain pane jamon jambon prosciutto presunto'),
}
/**
 * Plain ingredients, in English because the model always gives that name. Dishes and products made of them have no end
 * ("Apple turnover", "Ravioli ricotta spinaci"), so for these the food has to be named first or, in English, last.
 */
const INGREDIENT = set(
  'apple pear banana orange lemon lime grapefruit mandarin clementine tangerine peach nectarine apricot plum cherry grape strawberry raspberry blueberry blackberry currant cranberry berry fig date kiwi mango pineapple papaya melon watermelon pomegranate coconut avocado olive raisin prune passionfruit lychee persimmon rhubarb quince ' +
    'tomato potato carrot onion garlic leek celery fennel cucumber zucchini courgette eggplant aubergine pepper paprika chili chilli jalapeno spinach chard kale cabbage cauliflower broccoli lettuce arugula rocket radish beet beetroot turnip parsnip pumpkin squash corn sweetcorn pea bean lentil chickpea edamame asparagus artichoke mushroom shallot ginger vegetable greens sprout okra ' +
    'basil parsley cilantro coriander mint rosemary thyme oregano sage dill chive herb cinnamon ' +
    'almond hazelnut walnut cashew pistachio peanut pecan nut chestnut seed sesame ' +
    'chicken turkey duck beef pork lamb veal ham bacon meat salami fish salmon tuna trout cod sardine anchovy herring mackerel shrimp prawn crab lobster mussel clam squid octopus seafood egg tofu ' +
    'cheese ricotta mozzarella feta parmesan honey sugar cocoa',
)
const singular = (w: string) => [w, w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y')]
const PLAIN = /^(?:natur|plain)/
/** plant milks and flavoured ones are not what "milk" on its own means */
const MILK = /(?:milk|milch|lait|latte|leche|leite)$|牛奶$/
const NOT_MILK = /coconut|kokos|coco|almond|mandel|amand|mandorl|almendr|amendoa|\boat|hafer|avoine|avena|aveia|so[jy]|soia|rice|reis|choco|schoko|ciocc|butter|cashew|hazel|hasel|vanill|strawb|erdbeer|banan|[ck]ondens|香蕉|草莓|巧克力|豆|椰|燕麦|杏仁/
/** "500ml", "20%", "1.5% fat", "No. 5", "(medium)": which size, not which food */
const bare = (s: string) =>
  s
    .replace(/\([^)]*\)|（[^）]*）/g, ' ')
    .replace(/(?<!\p{L})(?:no|nr)\.?\s*\d+/giu, ' ')
    .replace(/[x×]?\s*\d+(?:[.,]\d+)?\s*(?:(?:%|ml|cl|dl|l|g|gr|kg|oz|kcal|ct|pcs|pack|stk|stück|er)(?!\p{L}))?(?:\s*(?:fat|fett|mg|x)(?!\p{L}))?/giu, ' ')
    // salted butter is butter
    .replace(/\s(?:con|com|avec|mit|with)\s+(?:sal|sel|sale|salz|salt|zucchero|az[uú]car|a[cç][uú]car|sucre|zucker)(?!\p{L})/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Whether `name` (a food somebody saved) really is the food called `label`: the same head word, and nothing that makes it
 * another one. Which word is the head follows from the language: the end of it in German, English and Chinese
 * ("Vollkornbrot" is bread, "Apfelwähe" no apple), the first one elsewhere ("tarte aux pommes" is a tart). A brand in front
 * and a size or variety behind change nothing: "Bonne Maman Confiture de fraises", "Oat Milk Barista". `english` is the
 * model's own name for it, which tells a plain ingredient from everything else.
 */
export function sameFood(labelIn: string, nameIn: string, locale?: string, english?: string): boolean {
  const [label, name] = [bare(labelIn), bare(nameIn)]
  if (MILK.test(fold(label).trim()) && NOT_MILK.test(fold(name)) && !NOT_MILK.test(fold(label))) return false
  if (HAN.test(label) || HAN.test(name)) {
    const [l, n] = [han(label), han(name)]
    return !!l && !!n && (l === n || (n.endsWith(l) && (l.length > 2 || (n.length - l.length <= 3 && !/[炒配和拌]/.test(n.slice(0, -l.length))))) || (n.length > 1 && l.includes(n)))
  }
  const words = (s: string) => wordsOf(s, locale).filter(content)
  let a = words(label)
  const b = words(name)
  // "cheddar cheese" is Cheddar, "sourdough bread" a sourdough
  if (locale === 'en' && a.length > 1 && /^(bread|cheese)$/.test(a[a.length - 1]) && !b.includes(a[a.length - 1])) a = a.slice(0, -1)
  if (!a.length || !b.length) return false
  if (anotherKind(a, b, locale)) return false
  const kept = (all: string[]) => {
    const w = all.filter((x) => says(x) && !CUT.has(x))
    return w.length ? w : all
  }
  const first = words(name.split(WITH)[0])
  const la = kept(words(label.split(WITH)[0]).filter((x) => a.includes(x)))
  const nb = kept(first.length ? first : b)
  if (!la.length) return false
  const single = a.filter(says).length === 1
  const en = wordsOf(english ?? (locale === 'en' ? label : ''), 'en').filter((w) => content(w) && says(w))
  // "cheddar cheese" is a kind of its own, only "cheese" is the ingredient
  const strict = single && en.length > 0 && !(en.length > 1 && en[en.length - 1] === 'cheese') && singular(en[en.length - 1]).some((w) => INGREDIENT.has(w))
  // "Naturjoghurt" is not the strawberry one
  const flavoured = (at: number) => a.some((w) => PLAIN.test(w)) && !b.some((w) => PLAIN.test(w)) && nb.slice(at + 1).some((x) => !a.some((w) => same(w, x, locale)))
  if (locale === 'de') {
    const w = la[la.length - 1]
    const end = (x: string, y: string) => {
      const n = Math.min(x.length, y.length, 4)
      return n > 2 && x.slice(-n) === y.slice(-n) && (x.endsWith(y) || y.endsWith(x) || n === 4)
    }
    const head = (x: string) => same(w, x, locale) || end(w, x)
    if (!nb.some(head) && !la.some((y) => same(y, nb[0], locale))) return false
    if ((strict && !head(nb[0])) || flavoured(nb.findIndex(head))) return false
    // "Chips Paprika" are chips
    if (nb.some((x) => DISH.de.has(x) && !head(x) && !la.some((y) => same(y, x, locale) || compound(y, x)))) return false
    if (single && nb.includes('milchreis') && w === 'reis') return false
  } else if (locale === 'en') {
    const at = nb.findLastIndex((x) => same(la[la.length - 1], x, locale))
    if (at < 0 || (strict && at < nb.length - 1) || flavoured(at) || nb.slice(at + 1).some((x) => DISH.en.has(x))) return false
    // fried rice and baked beans are dishes of their own
    if (single && /\b(?:fried (?:rice|noodles?)|baked beans)\b/.test(b.join(' ')) && !a.some((w) => OTHER_FOOD.has(w))) return false
  } else {
    const at = nb.findIndex((x) => same(la[0], x, locale))
    if (at < 0 || (strict && at > 0) || flavoured(at)) return false
    // the "De" of De Cecco joins nothing
    const raw = wordsOf(name, locale).filter((w, i) => i > 0 || !JOIN.has(w))
    const ahead = raw.slice(0, raw.indexOf(nb[at]))
    // "filet de cabillaud"
    const before = ahead.some((x) => CUT.has(x)) ? ahead.filter((x) => !CUT.has(x) && !JOIN.has(x)) : ahead
    // a brand may stand in front, another dish may not
    if (isVi(locale) ? before.some((x) => !/^[a-z]+$/.test(x)) : before.some((x) => JOIN.has(x) || DISH.other.has(x))) return false
    if (isVi(locale) && a.join(' ') === 'sữa' && raw.includes('chua')) return false
  }
  // "Kaffee" is not "Kaffee mit Milch", "lait" not "lait d'amande"
  if (!single) return true
  const tail = locale === 'de' || locale === 'en' ? words(name.split(WITH).slice(1).join(' ')) : isVi(locale) ? [] : afterJoin(name, locale)
  // "Bread, whole wheat": behind a comma it only says which
  return /,/.test(name) || !tail.some((x) => says(x) && !a.some((w) => same(w, x, locale)))
}
/** the words behind the first "de", "aux" or "con" of a name */
function afterJoin(name: string, locale?: string): string[] {
  const [head, ...rest] = name.split(WITH)
  const w = wordsOf(head, locale)
  const i = w.findIndex((x, n) => n > 0 && JOIN.has(x))
  return [...(i < 0 ? [] : w.slice(i + 1)), ...wordsOf(rest.join(' '), locale)].filter(content)
}
/** "Jus d'orange" is not an English name whose last word says what it is. */
export const notEnglish = (name: string, locale?: string) => !!locale && /^(fr|it|es|pt)/.test(locale) && (WITH.test(name) || wordsOf(name, locale).some((w, i) => i > 0 && JOIN.has(w)))
/** What to search for besides the whole label: "Zucchine alla griglia" are saved as "Zucchine". */
export function foodWords(label: string): string {
  const w = bare(label).split(WITH)[0].split(/\s+/).filter((x) => says(fold(x)))
  while (w.length && JOIN.has(fold(w[w.length - 1]))) w.pop()
  return w.join(' ')
}
