// Recipe pages: nearly every recipe site embeds a schema.org Recipe as JSON-LD for search engines.
// We read its name, yield and ingredient lines, then split each line into amount, unit and food.

export interface RecipeDraft {
  name: string
  servings: number | null
  ingredients: string[]
  url: string | null
}

function findRecipe(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n)
      if (r) return r
    }
    return null
  }
  const o = node as Record<string, unknown>
  const type = o['@type']
  if (type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'))) return o
  return findRecipe(o['@graph']) ?? findRecipe(o.mainEntity) ?? null
}

const decode = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#039;/g, "'").replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()

/** The schema.org Recipe in an HTML page, or null. */
export function recipeFromHtml(html: string, url: string | null = null): RecipeDraft | null {
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) ?? []
  for (const b of blocks) {
    const json = b.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '')
    let data: unknown
    try {
      data = JSON.parse(json)
    } catch {
      continue
    }
    const r = findRecipe(data)
    if (!r) continue
    const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : Array.isArray(r.ingredients) ? r.ingredients : []).filter((x): x is string => typeof x === 'string').map(decode).filter(Boolean).slice(0, 60)
    if (!ingredients.length) continue
    const y = Array.isArray(r.recipeYield) ? r.recipeYield[0] : r.recipeYield
    const servings = typeof y === 'number' ? y : typeof y === 'string' ? Number(/\d+/.exec(y)?.[0]) || null : null
    return { name: decode(String(r.name ?? '')).slice(0, 120) || 'Recipe', servings: servings && servings > 0 && servings <= 100 ? servings : null, ingredients, url }
  }
  return null
}

export interface ParsedLine {
  line: string
  amount: number | null
  /** our unit id (g, ml, cup, tbsp, ...) or null for a count ("3 eggs") */
  unit: string | null
  /** what to search for */
  food: string
  /** counted in slices ("3 slices of bread"): only a portion of the food that is a slice fits */
  slices?: boolean
  /** out of a tin: chickpeas that are cooked, coconut milk that is no drink */
  tin?: boolean
}

const FRACTIONS: Record<string, number> = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 }
const UNITS: [RegExp, string, number][] = [
  [/^(g|gr|grams?|gramm)$/i, 'g', 1],
  [/^(kg|kilograms?|kilogramm|kilos?)$/i, 'g', 1000],
  [/^(pfund|pfd|livres?)$/i, 'g', 500],
  [/^(mg)$/i, 'g', 0.001],
  [/^(ml|milliliters?|millilitres?)$/i, 'ml', 1],
  [/^(cl)$/i, 'ml', 10],
  [/^(dl)$/i, 'ml', 100],
  [/^(l|liters?|litres?|litr[io]|litros?)$/i, 'ml', 1000],
  [/^(cups?|tassen?|c)$/i, 'cup', 1],
  [/^(tbsp|tbs|tablespoons?|el|essl(ö|oe)ffel?)\.?$/i, 'tbsp', 1],
  [/^(tsp|teaspoons?|tl|teel(ö|oe)ffel?)\.?$/i, 'tsp', 1],
  [/^(oz|ounces?)$/i, 'oz', 1],
  [/^pints?$/i, 'ml', 473],
  [/^quarts?$/i, 'ml', 946],
  [/^gallons?$/i, 'ml', 3785],
  [/^(lbs?|pounds?)$/i, 'lb', 1],
]
// Vietnamese: units are often two words ("thìa canh") and a count takes a classifier ("2 quả trứng",
// "1 tô phở"). The classifier is not part of the food's name, so it is dropped and the count stays a count.
const VI_UNITS: [RegExp, string][] = [
  [/^(?:thìa|muỗng)\s+(?:canh|to)\s+/i, 'tbsp'],
  [/^(?:thìa|muỗng)\s+(?:cà\s+phê|nhỏ|cafe)\s+/i, 'tsp'],
  [/^(?:cốc|ly)\s+/i, 'cup'],
]
// Spoons and cups that take more than one word, or a "de" behind them: "2 cuillères à soupe d'huile", "1 colher (sopa) de óleo"
const OF_UNIT = "(?:\\s+(?:de|di|du|of)\\s+|\\s+d['’]\\s*|\\s+)(?=\\S)"
const OR_ALONE = `(?:${OF_UNIT}|\\s*$)`
const SPOONS: [RegExp, string][] = [
  [new RegExp(`^(?:cuill(?:è|e)res?\\s+(?:à|a)\\s+(?:caf(?:é|e)|th(?:é|e))|c\\.?\\s*(?:à|a)\\.?\\s*c(?:af(?:é|e))?\\.?|cac|cucchiain[oi]|cucharaditas?|cdtas?\\.?|colher(?:es|inhas?)?\\s*(?:\\(|de\\s+)?ch(?:á|a)\\)?)${OR_ALONE}`, 'i'), 'tsp'],
  [new RegExp(`^(?:cuill(?:è|e)res?(?:\\s+(?:à|a)\\s+soupe|(?!\\s+(?:à|a)\\s))|c\\.?\\s*(?:à|a)\\.?\\s*s(?:oupe)?\\.?|cas|cs|cucchiai[o]?|cucharadas?|cdas?\\.?|colher(?:es)?(?:\\s*(?:\\(|de\\s+)?sopa\\)?)?)${OR_ALONE}`, 'i'), 'tbsp'],
  [new RegExp(`^(?:tasses?|tazz[ae]|tazas?|x(?:í|i)caras?(?:\\s+de\\s+ch(?:á|a)(?=\\s+de\\s))?)${OR_ALONE}`, 'i'), 'cup'],
]
// "1 (14 oz) can chickpeas", "2 Dosen (à 400 g) Tomaten", "2 cups (250 g) flour"
const TIN = /^(?:cans?|tins?|dosen?|boîtes?|latt[ae]|latas?|scatol[ae]|barattol[oi]|botes?)$/iu
const BRACKET = /^\s*(\d[\d.,/\s½⅓⅔¼¾⅛]*?|[½⅓⅔¼¾⅛])\s*(?!\d)([^()\d]{0,40}?)\s*\(\s*(?:(à|je|each|cada|de)\s+|(?:ca|circa|env|environ|about|approx|etwa|rund|unos|cerca de)\.?\s*|~\s*)?(\d+(?:[.,]\d+)?)[\s-]*(g|gr|kg|ml|cl|dl|l|oz|lbs?|grams?|gramm|ounces?)\.?(\s+(?:each|je|cada|chacune?|cadauno))?\s*\)\s*/iu
const PACK = /^(?:cans?|tins?|jars?|packs?|packages?|packets?|pck\.?|pkg\.?|bags?|bottles?|dosen?|gläser|glas|packung(?:en)?|päckchen|beutel|flaschen?|boîtes?|bocaux|bocal|sachets?|paquets?|latt[ae]|lattin[ae]|scatol[ae]|barattol[oi]|vasett[oi]|bustin[ae]|latas?|botes?|tarros?|paquetes?|pacotes?|potes?)$/iu
const POT = /^(?:becher|pots?|tubs?|blocks?|bricks?|briques?|brik|confezion[ei]|caixas?|tafeln?|tablettes?|barquettes?|würfel|cartons?)$/iu
// these come in pots: "2 yaourts (125 g)" are two of 125 g, while "3 Kartoffeln (600 g)" are 600 g together
const IN_POTS = /^(?:yaourts?|yogh?urts?|jogh?urts?|yogures?|iogurtes?|mozzarell[ae]|fetas?)$/iu
/**
 * What an amount in brackets means. Of a can it is what one holds, so it counts as often as there are cans. Behind a cup
 * or a spoon it is the same amount, only weighed, so it is the better one. Behind a weight it says nothing new, and behind
 * something counted it is what that weighs together.
 */
function bracketed(all: string, n: string, word: string, each: string | undefined, q: string, unit: string, eachAfter: string | undefined): string {
  const whole = /^\d+$/.test(n)
  if (!word || PACK.test(word) || POT.test(word)) return whole ? `${n} x ${q} ${unit} ${TIN.test(word) ? `${word} ` : ''}` : `${n} ${word} `
  const known = UNITS.find(([re]) => re.test(word))?.[1]
  if (SPOONS.some(([re]) => re.test(word)) || /^(?:cup|tbsp|tsp)$/.test(known ?? '')) return each || eachAfter ? `${n} ${word} ` : `${q} ${unit} `
  if (known) return `${n} ${word} `
  if (!whole) return all.replace(/\([^)]*\)/, ' ')
  const food = ONLY_COUNTED.test(word) ? '' : `${word} `
  return each || eachAfter || IN_POTS.test(word) ? `${n} x ${q} ${unit} ${food}` : `${q} ${unit} ${food}`
}
/** A pinch is a sixteenth of a teaspoon. */
const PINCH = new RegExp(`^(?:pinch(?:es)?|dash(?:es)?|prisen?|messerspitzen?|msp\\.?|pinc(?:é|e)es?|pizzic(?:o|hi)|pizcas?|pitadas?)${OF_UNIT}`, 'i')
/** What a recipe counts or buys it in. After a number only: "1 can chickpeas", "1 Pck. Backpulver", "3 stalks celery". */
const BOUGHT = new RegExp(`^(?:cans?|tins?|jars?|heads?(?!\\s+cheese)|stalks?|ribs?(?!\\s+(?:eye|roast|steak|with))|sprigs?|bunch(?:es)?|cloves?|packets?|packages?|pck\\.?|pkg\\.?|päckchen|packung(?:en)?|packs?(?!\\s+cho[iy])|beutel|würfel|bund|stängel|stangen?|zweige?|blatt|blätter|sachets?|bottes?|branches?|brins?|cubes?(?!\\s+steak)|bustin[ae]|mazz[oi]|ramett[oi]|cubett[oi]|sobres?|manojos?|ramitas?|pacotes?|maços?|ramos?|envelopes?)${OF_UNIT}`, 'iu')
// Only after a count, and not where the word starts a food's own name ("trái cây" fruit, "củ cải" radish,
// "củ sen" lotus root): "2 kg trái cây" keeps "trái cây", "2 quả trứng" becomes "trứng".
const VI_CLASSIFIER = /^(?:quả|trái(?!\s+cây)|cái|con|miếng|lát|củ(?!\s+(?:cải|sen|đậu|kiệu|hành|dền|năng|từ))|hộp|gói|lon|chai|tô|bát|chén|đĩa|suất|phần|cuốn|ổ|viên|bịch|nắm|khúc)\s+/i
// Chinese: the unit follows the number with no space between them ("200克鸡胸肉", "2汤匙橄榄油"), and a count
// takes a classifier ("2个鸡蛋") that is not part of the food's name. 两 is both a count word and a 50 g unit,
// which is why the number words are folded in before the unit is read.
const ZH_UNITS: [RegExp, string, number][] = [
  [/^\s*(?:千克|公斤)\s*/, 'g', 1000],
  [/^\s*(?:毫克)\s*/, 'g', 0.001],
  [/^\s*(?:克|公克)\s*/, 'g', 1],
  [/^\s*(?:毫升|c\.c\.|cc(?![a-z]))\s*/i, 'ml', 1],
  [/^\s*(?:分升)\s*/, 'ml', 100],
  [/^\s*(?:升|公升)\s*/, 'ml', 1000],
  [/^\s*(?:汤匙|湯匙|大匙|大勺)\s*/, 'tbsp', 1],
  [/^\s*(?:茶匙|小匙|小勺)\s*/, 'tsp', 1],
  [/^\s*(?:勺)\s*/, 'tbsp', 1],
  [/^\s*(?:杯)\s*/, 'cup', 1],
  [/^\s*(?:盎司)\s*/, 'oz', 1],
  [/^\s*(?:磅)\s*/, 'lb', 1],
  [/^\s*(?:斤)\s*/, 'g', 500],
  [/^\s*(?:两)\s*/, 'g', 50],
]
// 杯 is a unit and stays out of here; 两 is a unit too. Traditional (Taiwan) forms sit next to the
// Simplified ones; there 兩 is only the number two, never the old 50 g unit.
const ZH_CLASSIFIER = /^(?:个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎)\s*/
const ZH_NUMBER: Record<string, string> = { 一: '1', 二: '2', 两: '2', 兩: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10', 半: '0.5' }
// 十二 is 12 and 三十 is 30: a ten with a digit word before or after it is one number
const ZH_COUNT = /^([一二两兩三四五六七八九]?十[一二三四五六七八九]?|一|二|两|兩|三|四|五|六|七|八|九|半)(?=(?:个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎|杯|克|升|斤|两|公克|公斤|千克|毫克|毫升|分升|公升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|盎司|磅))/
function zhCount(w: string): string {
  const ten = w.indexOf('十')
  if (ten < 0) return ZH_NUMBER[w]
  return String((ten ? Number(ZH_NUMBER[w[0]]) : 1) * 10 + (w[ten + 1] ? Number(ZH_NUMBER[w[ten + 1]]) : 0))
}
// "一个半", "一杯半": the half after the classifier or unit adds to the count; 半熟蛋, 半糖, 半肥瘦肉 or
// 半脫脂牛奶 is a name
const ZH_HALF_AFTER = /^半(?!熟|糖|生|筋|成品|肥|瘦|脫|脱|乾|干|硬|軟|软|脂|透明)\s*/
const ZH_NOISE = /适量|適量|少许|少許|可选|可選|若干|少量|切碎|切丁|切丝|切絲|切片|去皮|去骨|去核|新鲜|新鮮|大号|大號|小号|小號|中号|中號|按口味|装饰用|裝飾用|备用|備用/g
// Number-prefixed dish names are names, not amounts: 三杯鸡 is a dish, not three cups of chicken.
// The prefix form also protects 三杯鸡翅 and keeps the tail amount in "三杯鸡 500克".
const ZH_DISH = /^(?:三杯鸡|三杯雞|三杯鸭|三杯鴨|三杯鱼|三杯魚|三杯豆腐|三杯杏鲍菇|三杯杏鮑菇|三杯茄子|三杯兔|三杯虾|三杯蝦|三杯中卷|三杯小卷|三杯透抽|三杯鱿鱼|三杯魷魚|三杯百页豆腐|三杯百頁豆腐|三杯田鸡|三杯田雞|三杯猴头菇|三杯猴頭菇)/
// A unit means the rest is the food: 200克包菜 keeps 包菜, even though 包 is also a classifier.
const ZH_NAME_PREFIX = /^(?:包菜|杯面|杯麵|碗面|碗麵|罐头|罐頭|盒饭|盒飯|袋装|袋裝|瓶装|瓶裝|罐装|罐裝)/
// A parenthetical that carries a quantity is kept (chicken (200 g)); a note such as （大） is dropped.
const QTY_IN_PARENS = /(?:\d|半|一|二|两|兩|三|四|五|六|七|八|九|十)\s*(?:千克|公斤|毫克|克|公克|毫升|分升|公升|升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|勺|杯|盎司|磅|斤|两|g|kg|mg|ml|cl|dl|l|oz|lb|cups?|tbsp|tsp)/i
// Chinese recipes put the amount after the food too ("鸡胸肉 200克", "鸡蛋 2个").
const ZH_TAIL = /(?:约|約|大约|大約)?\s*(\d+(?:[.,]\d+)?)\s*(千克|公斤|毫克|克|公克|毫升|分升|公升|升|汤匙|湯匙|大匙|大勺|茶匙|小匙|小勺|勺|杯|盎司|磅|斤|两|c\.c\.|cc|g|kg|mg|ml|cl|dl|l|oz|lb|cups?|tbsp|tsp|个|個|只|隻|条|條|片|块|塊|根|颗|顆|粒|枚|把|碗|盘|盤|份|袋|包|瓶|罐|盒|串|头|頭|尾|张|張|朵|瓣|段|撮|支|扎)\s*(?:左右|上下)?\s*$/i
function unitInfo(word: string): { unit: string; factor: number } | null {
  for (const [re, unit, factor] of ZH_UNITS) if (re.test(word)) return { unit, factor }
  for (const [re, unit, factor] of UNITS) if (re.test(word)) return { unit, factor }
  return null
}
/** A unit on its own ("g", "EL", "dl") as one of ours and how many of it that is, or null for a count ("Stück", "slice"). */
export function readUnit(word: string): { unit: string; factor: number } | null {
  const w = word.trim()
  if (/^fl\.?[ _]?oz\.?$/i.test(w)) return { unit: 'fl_oz', factor: 1 }
  // the Chinese patterns look at the start of a line; here the whole word has to be the unit
  for (const [re, unit, factor] of ZH_UNITS) if (re.test(w) && !w.replace(re, '')) return { unit, factor }
  for (const [re, unit, factor] of UNITS) if (re.test(w)) return { unit, factor }
  return null
}
// "3 slices of bread", "2 Scheiben Brot": what is counted, not part of the food's name. Only after a number.
const HOW = '(?:thick|thin|large|small|big|medium|dicken?|dünnen?|grossen?|kleinen?|fines?|(?:é|e)paisses?|grandes?|petites?|spesse|sottili|grandi|piccole|finas?|gruesas?|grossas?|pequeñas?|pequenas?)'
const OF = "(?:\\s+(?:of|von|de|di|du)\\s+|\\s+d['’]\\s*)"
// "2 fette spesse di pane", but "2 slices thin crust pizza": behind the slice such a word is only about it before an "of".
// And "fette biscottate" are rusks
const PIECE = new RegExp(`^(?:(?:${HOW}\\s+)?(slices?|scheiben?|tranches?|rebanadas?|fatias?|fett[ae](?!\\s+biscottat))(?:\\s+${HOW}${OF}|${OF}|\\s+)|(?:pieces?|st(?:ü|ue)cke?|morceaux?|pezz[oi]|piezas?|trozos?|peda(?:ç|c)os?|parts?(?=\\s+(?:de\\s|d['’])))(?:${OF}|\\s+))(?=\\S)`, 'i')
// "a bottle of beer", "1 Glas Wein", "un verre de vin": what it comes in is not its name either. "glass noodles" are, so
// English needs its "of"
const VESSEL = /^(?:(?:glass(?:es)?|bottles?|cans?|bowls?|mugs?|handfuls?|heads?|bunch(?:es)?|scoops?|cloves?|bars?|packets?|bags?|loaf|loaves)\s+of\s+|(?:tüten?|laibe?|gl(?:a|ä)s(?:er)?|flaschen?|dosen?|schalen?|schüsseln?|becher|handvoll|kugeln?|riegel|zehen?|tafeln?)\s+|(?:tablettes?|tavolett[ae]|tabletas?|tabletes?|verres?|bouteilles?|canettes?|boîtes?|bols?|poignées?|boules?|gousses?|bicchier[ei]|bottigli[ae]|lattin[ae]|ciotol[ae]|manciat[ae]|pallin[ae]|spicchi?o?|vasos?|copas?|botellas?|latas?|cuenco|puñados?|dientes?|copos?|garrafas?|tigelas?|punhados?|dentes?|taças?)(?:\s+(?:de|di|du)\s+|\s+d['’]\s*))(?=\S)/iu
// "1 Portion Gulasch", "una ración de paella", "a plate of pasta": neither is that
const PORTION = new RegExp(`^(?:${HOW}\\s+)?(?:(?:servings?|portions?|plates?|helpings?)\\s+of\\s+|(?:portion(?:en)?|teller)\\s+(?!(?:of|de|di|du)\\s|d['’])|(?:portions?|assiettes?|porzion[ei]|piatt[oi]|raci(?:ó|o)n(?:es)?|porci(?:ó|o)n(?:es)?|platos?|por(?:ç|c)(?:ão|ao|ões|oes)|pratos?)${OF})(?=\\S)`, 'iu')
// "a small bowl of rice", "ein grosser Teller Suppe": the size is the bowl's, not the food's
const SIZED = /^(?:large|small|big|little|gro(?:ss|ß)e?[nrsm]?|kleine?[nrsm]?|grande?s?|petite?s?|piccol[aoei]|grandi|pequeñ[ao]s?|pequen[ao]s?)\s+(?=(?:bowls?|plates?|portions?|servings?|helpings?|glass(?:es)?|mugs?|handfuls?|teller|portion(?:en)?|schüsseln?|schalen?|gl(?:a|ä)s(?:er)?|becher|tassen?|handvoll|assiettes?|bols?|verres?|tasses?|poignées?|piatt[oi]|porzion[ei]|ciotol[ae]|bicchier[ei]|tazz[ae]|platos?|raci(?:ó|o)n(?:es)?|porci(?:ó|o)n(?:es)?|cuencos?|vasos?|tazas?|pratos?|por(?:ç|c)(?:ão|ao|ões|oes)|tigelas?|copos?)\s)/iu
// "un plato pequeño de arroz", "un copo grande de leite"
const SIZED_AFTER = /^(assiettes?|bols?|verres?|tasses?|piatt[oi]|porzion[ei]|ciotol[ae]|bicchier[ei]|tazz[ae]|platos?|raci(?:ó|o)n(?:es)?|cuencos?|vasos?|tazas?|pratos?|por(?:ç|c)(?:ão|ao|ões|oes)|tigelas?|copos?)\s+(?:grande?s?|grandi|piccol[aoei]|pequeñ[ao]s?|pequen[ao]s?)(?=\s+(?:de|di)\s)/iu
/** The same where the count takes a word anyway: "3 lát bánh mì", "3片面包", but 片 can also start a name. */
const SLICE_CLASSIFIER = /^(?:lát\s+|片\s*(?=\S))/i
const ONLY_COUNTED = /^(?:slices?|scheiben?|tranches?|fett[ae]|rebanadas?|fatias?|pieces?|st(?:ü|ue)cke?|morceaux?|pezz[oi]|piezas?|trozos?|peda(?:ç|c)os?|servings?|portion(?:en|s)?|helpings?|plates?|teller|assiettes?|porzion[ei]|piatt[oi]|raci[óo]n(?:es)?|porci[óo]n(?:es)?|platos?|por[çc](?:ão|ao|ões|oes)|pratos?|lát|miếng|片|个|個|块|塊)$/i
/** "2 cups", "200 g", "3 slices": how much, but not of what. */
export function onlyAmount(p: ParsedLine): boolean {
  return p.amount !== null && (!p.food || !!readUnit(p.food) || ONLY_COUNTED.test(p.food))
}
/**
 * How many slices a portion of that name is, or null when it is not counted in slices: "1 slice (40 g)", "2 large
 * slices", "Scheibe", "1 lát", "2片". Not "1 cup slices", and not 薯片.
 */
export function slicesIn(label: string): number | null {
  const m = /^\s*(?:(\d+(?:[.,]\d+)?)\s*(?!\/))?(?:(?:(?:or|thin|thick|small|medium|large|regular|dünne|dicke|kleine|grosse|fine|petite|grande)\s+){0,3}(?:slices?|scheiben?|tranches?|fett[ae]|rebanadas?|fatias?)(?![\p{L}])|lát(?![\p{L}])|片)/iu.exec(label)
  if (!m) return null
  const n = m[1] ? Number(m[1].replace(',', '.')) : 1
  return n > 0 ? n : null
}
const DOZENS = [/^(an?|one|eine?|une|una|uma)$/, /^(two|zwei|deux|due|dos|duas)$/, /^(three|drei|trois|tre|tres|três)$/, /^(four|vier|quatre|quattro|cuatro|quatro)$/]
const NOISE = /\b(to taste|softened|melted|(?:finely |freshly )?(?:grated|shredded|crushed(?! tomato))|gehackte[mnrs]?(?! (?:rind|schwein|kalb|poulet|fleisch|lamm|puten))|geriebene[mnrs]?|weiche[mnrs]?|festkochend(?:e[nrs]?)?|mehlig ?kochend(?:e[nrs]?)?|gemahlene[mnrs]?|geschmolzene[mnrs]?|hach(?:é|e)e?s?|r(?:â|a)p(?:é|e)e?s?|tritat[oaei]|grattugiat[oaei]|(?<!carne )picad[oa]s?|(?<!pan )rallad[oa]s?|(?<!p[ãa]o )ralad[oa]s?|nach belieben|optional|for serving|zum servieren|finely|fein|chopped|gehackt|diced|gewürfelt|sliced|geschnitten|minced|fresh|frisch|large|gross(?:e[nrs]?)?|small|klein(?:e[nrs]?)?|medium|mittel(?:gross(?:e[nrs]?)?)?|mittlere[nrs]?|gro(?:ß|ss)e[mnrs]?|median[oa]s?|moyen(?:ne)?s?|médi[oa]s?|extra[- ](?:large|small)|jumbo|grand(?:e?s?|i)(?! marnier)|gros(?:ses?)?|petite?s?(?! (?:pois|pains?|beurres?|suisses?|d[ée]jeuner|[ée]peautre|sal[ée]))|piccol[aoei]|peque[ñn][ao]s?|about|etwa|of)\b|\bca\./gi

/** `locale`: in French "cc" is the small spoon, elsewhere the cubic centimetre. */
export function parseIngredientLine(line: string, locale?: string): ParsedLine {
  // whitespace folded first: a long run of it cannot make the patterns below backtrack for long
  let s = line
    .replace(/\s+/g, ' ')
    // "salt and pepper to taste": the salt
    .replace(/^\s*(salt|salz|sel|sale|sal)\s+(?:and|&|und|et|e|y)\s+(?:\p{L}+\s+)?(?:pepper|pfeffer|poivre|pepe|pimienta|pimenta)(?!\p{L}).*$/iu, '$1')
    // "1 colher (chá) de sal" is a teaspoon, and brackets are dropped further down
    .replace(/(colher(?:es)?)\s*\(\s*(?:de\s+)?(sopa|ch[áa])\s*\)/giu, '$1 de $2')
    .replace(/\bunsalted butter\b/i, 'butter')
    .replace(BRACKET, bracketed)
    // "1 litre (4 cups) stock", "1 cup (packed) sugar": the amount stands already
    .replace(/^(\s*\d[\d.,/\s½⅓⅔¼¾⅛]*(\p{L}+)\.?\s*)\([^)]*\)/u, (all, front: string, w: string) => (UNITS.some(([re]) => re.test(w)) ? `${front} ` : all))
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\(([^)]*)\)/g, (_m, inner: string) => (QTY_IN_PARENS.test(inner) ? ` ${inner} ` : ' '))
    .replace(/,(\s.*)?$/, '') // "0,5 kg" keeps its decimal comma
    .trim()
    .replace(/^(?:约|約|大约|大約)\s*/, '')
  for (const [k, v] of Object.entries(FRACTIONS)) s = s.replace(new RegExp(`(\\d)\\s*${k}`), (_m, d) => String(Number(d) + v)).replace(k, String(v))
  // "两个鸡蛋", "半杯牛奶": the count is a character, with no space after it
  if (!ZH_DISH.test(s)) s = s.replace(ZH_COUNT, (c) => `${zhCount(c)} `)
  // "2 x 200 g" is 400 g; "1,000 g" is a thousand (a single gram is never written like that)
  s = s.replace(/^(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)(?=\s*(?:g|gr|kg|ml|cl|dl|l|oz|lbs?|grams?|gramm|ounces?)\b)/i, (_m, n: string, each: string) => String(Number(n) * Number(each.replace(',', '.'))))
  s = s.replace(/^(\d+)\s*[x×]\s+(?=\p{L})/iu, '$1 ')
  s = s.replace(/^([1-9]\d{0,2}),(\d{3})(?=\s*(?:g|ml)\b)/i, '$1$2')
  // "a dozen eggs", "2 Dutzend Eier", "une demi-douzaine d'œufs"
  s = s.replace(/^(?:(half(?: an?)?|ein halbes|une demie?|mezza|media|meia|\d+(?:[.,]\d+)?(?:\/\d+)?|\p{L}+)[\s-]+)?(?:dozens?|dutzend|douzaines?|dozzin[ae]|docenas?|d[úu]zias?)\s+(?:(?:of|de|di)\s+|d['’]\s*)?/iu, (all, n?: string) => {
    const w = (n ?? '1').toLowerCase()
    const [a, b] = w.split('/').map((x) => Number(x.replace(',', '.')))
    const times = /^\d/.test(w) ? a / (b || 1) : /^(half|ein halbes|une demi|mezza|media|meia)/.test(w) ? 0.5 : DOZENS.findIndex((d) => d.test(w)) + 1
    return times ? `${times * 12} ` : all
  })
  // "eine halbe Avocado", "half a bowl of rice", "une demi-assiette de riz"; half and half is cream
  s = s.replace(/^(?:(?:an?|eine?[nr]?|une?|una|uma)\s+)?(?:(?:half|halbe?[nrsm]?|demie?|mezz[ao]|medi[ao]|mei[ao])\s+(?!and\s)(?:of\s+)?(?:an?\s+)?|demi-(?!(?:sel|(?:é|e)cr(?:é|e)m(?:é|e)e?|glace|sec)(?!\p{L})))(?=\p{L})/iu, '0.5 ')
  // "a banana", "two eggs", "zwei Eier": number words count too
  const words = /^(a|an|one|ein|eine|einen|two|zwei|three|drei|four|vier|five|fünf|half(?! and )|halbe?n?|un|une|deux|trois|uno|una|due|tre|dos|tres|três|um|uma|dois|duas|mezzo|mezza|medio|media|meio|meia|demi|demie|một|hai|nửa|(?:ba|bốn|năm)(?=\s+(?:quả|trái|cái|lát|miếng|chén|bát|ly|cốc|hộp|lon)\s))\s+/i.exec(s)
  if (words) {
    const n: Record<string, number> = { a: 1, an: 1, one: 1, ein: 1, eine: 1, einen: 1, two: 2, zwei: 2, three: 3, drei: 3, four: 4, vier: 4, five: 5, fünf: 5, half: 0.5, halb: 0.5, halbe: 0.5, halben: 0.5, un: 1, une: 1, deux: 2, trois: 3, uno: 1, una: 1, due: 2, tre: 3, dos: 2, tres: 3, três: 3, um: 1, uma: 1, dois: 2, duas: 2, mezzo: 0.5, mezza: 0.5, medio: 0.5, media: 0.5, meio: 0.5, meia: 0.5, demi: 0.5, demie: 0.5, một: 1, hai: 2, ba: 3, bốn: 4, năm: 5, nửa: 0.5 }
    s = `${n[words[1].toLowerCase()] ?? 1} ${s.slice(words[0].length)}`
  }
  let amount: number | null = null
  let unit: string | null = null
  let slices = false
  const m = /^(\d+(?:[.,]\d+)?)(?!\/)(?:\s*(?:-|–|to|bis)\s*\d+(?:[.,]\d+)?)?(?:\s+(\d+)\/(\d+))?|^(\d+)\/(\d+)/.exec(s)
  if (m) {
    if (m[4]) amount = Number(m[4]) / Number(m[5])
    else {
      amount = Number(m[1].replace(',', '.'))
      if (m[2]) amount += Number(m[2]) / Number(m[3])
    }
    s = s.slice(m[0].length).trim()
  }
  // "鸡胸肉 200克", "鸡蛋 2个": the amount can follow the food too.
  let tailUnit = false
  if (amount === null) {
    // only the end of the line can hold a trailing amount: looking there keeps a long line linear
    const from = Math.max(0, s.length - 48)
    const t = ZH_TAIL.exec(s.slice(from))
    if (t) {
      amount = Number(t[1].replace(',', '.'))
      const info = unitInfo(t[2])
      if (info) {
        unit = info.unit
        amount *= info.factor
      }
      if (/^(?:片|lát)$/i.test(t[2])) slices = true
      s = s.slice(0, from + t.index).trim()
      tailUnit = true
    }
  }
  const vi = amount !== null && !tailUnit ? VI_UNITS.find(([re]) => re.test(s)) : undefined
  if (vi) {
    unit = vi[1]
    s = s.replace(vi[0], '')
  }
  const cc = amount !== null && !unit && !tailUnit ? /^cc\.?(?:\s+(?:de\s+|d['’]\s*)?|$)/i.exec(s) : null
  if (cc) {
    unit = locale === 'fr' && amount! <= 10 ? 'tsp' : 'ml'
    s = s.slice(cc[0].length)
  }
  // half a teaspoon: the coffee spoon of Portugal and Brazil
  const coffee = amount !== null && !unit ? /^colher(?:es|inhas?)?\s+de\s+caf[ée]\s+de\s+/i.exec(s) : null
  if (coffee) {
    unit = 'tsp'
    amount! /= 2
    s = s.slice(coffee[0].length)
  }
  const spoon = amount !== null && !unit && !tailUnit ? SPOONS.find(([re]) => re.test(s)) : undefined
  if (spoon) {
    unit = spoon[1]
    s = s.replace(spoon[0], '')
  } else if (amount !== null && !unit && !tailUnit && PINCH.test(s)) {
    unit = 'tsp'
    amount /= 16
    s = s.replace(PINCH, '')
  }
  if (amount !== null) {
    const cut = unit ? null : SLICE_CLASSIFIER.exec(s)
    if (cut) {
      slices = true
      s = s.slice(cut[0].length)
    }
    s = s.replace(VI_CLASSIFIER, '')
    let zhUnitUsed = tailUnit
    const namePrefix = ZH_NAME_PREFIX.test(s)
    if (!zhUnitUsed && !namePrefix) {
      const zhUnit = ZH_UNITS.find(([re]) => re.test(s))
      if (zhUnit) {
        unit = zhUnit[1]
        s = s.replace(zhUnit[0], '')
        if (ZH_HALF_AFTER.test(s)) {
          amount += 0.5
          s = s.replace(ZH_HALF_AFTER, '')
        }
        amount *= zhUnit[2]
        zhUnitUsed = true
      }
    }
    if (!zhUnitUsed && !namePrefix) {
      const counted = s.replace(ZH_CLASSIFIER, '')
      if (counted !== s && ZH_HALF_AFTER.test(counted)) {
        amount += 0.5
        s = counted.replace(ZH_HALF_AFTER, '')
      } else s = counted
    }
    s = s.replace(/^(?:左右|上下)\s*/, '')
  }
  const glued = /^(\d+)?([a-zA-ZäöüÄÖÜ]+)\.?(?=\s|[㐀-鿿豈-﫿]|$)\s*(.*)$/.exec(s)
  const word = glued ? glued[2] : ''
  const hit = unit ? undefined : UNITS.find(([re]) => re.test(word))
  if (hit && amount !== null && glued![3].trim()) {
    unit = hit[1]
    amount *= hit[2]
    s = glued![3]
  }
  if (amount !== null) s = s.replace(/^(?:large|small|big|regular|standard)\s+(?=(?:cans?|tins?|jars?|bottles?|glass(?:es)?)\s)/i, '')
  const tin = amount !== null && /^(?:cans?|tins?|dosen?|boîtes?|latt[ae]|latas?|scatol[ae]|barattol[oi]|botes?)(?:\s+(?:de|di|of)\s+|\s+d['’]\s*|\s+)(?=\S)/iu.exec(s)
  if (tin) s = unit ? s.slice(tin[0].length) : s
  // a word behind the unit too: "400 g can chickpeas"
  if (amount !== null) s = s.replace(unit ? /^(?:cans?|tins?|jars?)\s+(?:of\s+)?(?=\S)/i : BOUGHT, '')
  if (amount !== null && !unit) s = s.replace(SIZED, '').replace(SIZED_AFTER, '$1').replace(PORTION, '').replace(VESSEL, '')
  const piece = amount !== null && !unit ? PIECE.exec(s) : null
  if (piece) s = s.slice(piece[0].length)
  if (piece?.[1]) slices = true
  const food = s.replace(/(?<!\p{L})r[âa]pé(?!\p{L})/giu, ' ').replace(NOISE, ' ').replace(ZH_NOISE, ' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim()
  return { line, amount: amount === null ? null : Math.round(amount * (amount < 0.1 ? 10000 : 100)) / (amount < 0.1 ? 10000 : 100), unit, food, ...(slices ? { slices: true } : {}), ...(tin ? { tin: true } : {}) }
}
