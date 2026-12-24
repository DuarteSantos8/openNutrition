// Food as plain text an AI chat understands, and back (Discord: "copy the day for an LLM",
// "paste the AI's answer during logging"). Works without any AI set up in openNutrition: the
// person uses whatever chat they already have, and only text crosses the clipboard.
//
// One line format both ways, so a day copied out, edited by an AI and pasted back reads again:
//   - Oats (60 g): 228 kcal, 10 g protein, 40 g carbs, 4 g fat, 6 g fibre
// The words stay English on purpose: every model reads them, and so does the parser below.
// The paste side also takes JSON (an array, { items: [...] } or one object, fenced or not) and a
// CSV with a header row, because that is what models answer when asked for "structured".
import type { NutrientMap } from './nutrients/registry'

export type PasteCode = 'energy' | 'protein' | 'carbohydrate' | 'fat' | 'fibre' | 'sugars' | 'saturated_fat' | 'sodium' | 'alcohol'
export interface PastedItem {
  name: string
  /** the weight the line gives, if any */
  grams: number | null
  /** for the whole portion; energy in kcal, sodium in mg, the rest in g */
  nutrients: Partial<Record<PasteCode, number>>
}

const MAX_ITEMS = 40
const round1 = (v: number) => Math.round(v * 10) / 10

// ------------------------------------------------------------------ out --

export interface DayTextEntry {
  name: string
  /** "60 g", "2 × slice" */
  amount: string
  nutrients: NutrientMap
}
export interface DayTextInput {
  /** "Monday 7 December 2026" in the person's language */
  title: string
  meals: { name: string; entries: DayTextEntry[] }[]
  totals: NutrientMap
  targets?: Partial<Record<string, number>> | null
  waterMl?: number
  note?: string | null
}

const PARTS: [PasteCode, string, string][] = [
  ['protein', 'g', 'protein'],
  ['carbohydrate', 'g', 'carbs'],
  ['fat', 'g', 'fat'],
  ['fibre', 'g', 'fibre'],
]

/** "228 kcal, 10 g protein, 40 g carbs, 4 g fat, 6 g fibre" (what is known only) */
export function nutrientLine(n: Partial<Record<string, number>>): string {
  const out: string[] = []
  if (n.energy !== undefined) out.push(`${Math.round(n.energy)} kcal`)
  for (const [code, unit, word] of PARTS) if (n[code] !== undefined) out.push(`${round1(n[code]!)} ${unit} ${word}`)
  return out.join(', ')
}

/** The day as text for an AI chat: summary lines start with "#", so pasting the text back skips them. */
export function dayText(d: DayTextInput): string {
  const lines = [`# openNutrition, ${d.title}`]
  if (d.targets && Object.keys(d.targets).length) lines.push(`# Targets: ${nutrientLine(d.targets)}${d.targets.water ? `, ${round1(d.targets.water / 1000)} l water` : ''}`)
  lines.push(`# Eaten: ${nutrientLine(d.totals) || 'nothing yet'}${d.waterMl ? `, ${round1(d.waterMl / 1000)} l water` : ''}`)
  for (const m of d.meals) {
    if (!m.entries.length) continue
    lines.push('', `${m.name}`)
    for (const e of m.entries) lines.push(`- ${e.name.replace(/[:\n]/g, ' ')} (${e.amount}): ${nutrientLine(e.nutrients)}`)
  }
  if (d.note?.trim()) lines.push('', `# Note: ${d.note.trim().replace(/\n+/g, ' ')}`)
  return lines.join('\n')
}

/** The whole meal as one line, for the quick entry: with what the person already wrote about it. */
export function mealPrompt(language: string, meal: string): string {
  return [
    'I track my food in openNutrition. Estimate the whole meal I describe below (or the photo I send), everything I ate and drank together.',
    'Answer with one line in exactly this form and nothing else:',
    '- Name: 000 kcal, 00 g protein, 00 g carbs, 00 g fat, 0 g fibre, 0 g alcohol',
    `Write the name in ${language}.`,
    '',
    `My meal: ${meal.replace(/\s+/g, ' ').trim()}`.trim(),
  ].join('\n')
}

/** What to ask any AI chat for, so its answer pastes straight back in. */
export function aiPrompt(language: string): string {
  return [
    'I track my food in openNutrition. For the meal I describe below (or the photo I send), list every food on its own line,',
    'with your best estimate for the whole portion I ate, in exactly this form and nothing else:',
    '- Name (amount in g): 000 kcal, 00 g protein, 00 g carbs, 00 g fat, 0 g fibre',
    `Write the names in ${language}.`,
    '',
    'My meal:',
  ].join('\n')
}

// ------------------------------------------------------------------- in --

type Read = PasteCode | 'kj'
const L = String.raw`(?<![\p{L}\p{M}])`
const R = String.raw`(?![\p{L}\p{M}])`
/** What the chats call them, in the languages of the app: a prompt in English is often answered in the person's own. */
const WORDS: [Read, string][] = [
  ['saturated_fat', String.raw`(?:of which )?sat(?:urated|\.)?\s*fats?|saturates|gesättigte\s*(?:fette|fettsäuren)|(?:acides\s*)?gras\s*saturés|grassi\s*saturi|grasas?\s*saturadas?|gorduras?\s*saturadas?|(?:davon\s*)?gesättigte?|saturated|saturés|saturi|saturadas?`],
  ['protein', String.raw`proteins?|proteine|eiweiss|eiweiß|protéines?|proteínas?|(?:chất\s*)?đạm`],
  ['carbohydrate', String.raw`carb(?:ohydrate)?s?|kohlenhydraten?|kohlenhydrate|glucides|carboidrati|carboidratos?|carbohidratos?|h?idratos?(?:\s*de\s*carbono)?|tinh\s*bột`],
  ['fat', String.raw`(?:total\s*)?fats?|fett|lipides|matières\s*grasses|grassi|grasas?|gorduras?|lípidos|lipídios|(?:chất\s*)?béo`],
  ['fibre', String.raw`(?:dietary\s*)?fib(?:re|er)s?|fibres|fibra|fibras|ballaststoffe?|chất\s*xơ`],
  ['sugars', String.raw`sugars?|zucker|sucres?|zuccheri|azúcar(?:es)?|açúcar(?:es)?|đường`],
  ['alcohol', String.raw`alcohol|alkohol|alcool|alcol|álcool`],
  ['sodium', String.raw`sodium|natrium|sodio|sódio|natri`],
  ['energy', String.raw`kcal|calories|calorie|cals?|energy|energie|énergie|energia|energía|kalorien|calorías|calorie|calorias|năng\s*lượng`],
]
/** Written without spaces between the words, so there is no edge to look for. */
const HAN: [Read, string][] = [
  ['saturated_fat', '饱和脂肪|飽和脂肪'], ['protein', '蛋白质|蛋白質'], ['carbohydrate', '碳水化合物|碳水'], ['fat', '脂肪'], ['fibre', '膳食纤维|膳食纖維|纤维|纖維'],
  ['sugars', '糖'], ['alcohol', '酒精'], ['sodium', '钠|鈉'], ['energy', '热量|熱量|能量|大卡|千卡'],
]
const LABEL = [...WORDS.map(([c, w]) => `(?<${c}>${L}(?:${w})${R})`), ...HAN.map(([c, w]) => `(?<h_${c}>${w})`), String.raw`(?<short>${L}[PCF](?=\s*[:=]\s*\d|\s*\d{1,3}(?:[.,]\d)?\s*g${R}))`].join('|')
const SHORT: Record<string, PasteCode> = { P: 'protein', C: 'carbohydrate', F: 'fat' }

// "1,200", "1.200", "1 200", "1'200", "1,234.5", "35", "6.5"; the groups come first, or "1 200" would be 1 and 200
const NUM = String.raw`(?<![\d.,])(?:[1-9]\d{0,2}(?:[,.'’\u00a0\u202f ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d+)?)(?!\d)`
/** `big`: kcal, kJ and mg run into the thousands, so "1,200" is not 1.2 there; grams stay as written */
function readNum(raw: string, big: boolean): number {
  const s = raw.replace(/['’\s]/g, '')
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','))
  if (last < 0) return Number(s)
  const seps = s.replace(/\d/g, '')
  const mixed = new Set(seps).size > 1
  const thousands = !mixed && (seps.length > 1 || (big && /^[1-9]\d{0,2}[.,]\d{3}$/.test(s)))
  return thousands ? Number(s.replace(/[.,]/g, '')) : Number(`${s.slice(0, last).replace(/[.,]/g, '')}.${s.slice(last + 1)}`)
}
const BIG = new Set<Read>(['energy', 'kj', 'sodium'])
const sane = (n: number) => Number.isFinite(n) && n >= 0 && n < 100_000

const NAMES = new Set(['name', 'food', 'item', 'title', 'description', 'dish', 'meal', 'lebensmittel', 'gericht', 'aliment', 'plat', 'alimento', 'piatto', 'plato', 'prato', 'món', '食物', '名称', '名稱'])
const WEIGHTS = new Set(['grams', 'weight', 'weight_g', 'amount_g', 'grams_estimated', 'quantity_g', 'portion_g'])
const WHOLE_LABEL = new RegExp(`^(?:${LABEL})$`, 'iu')
function codeOf(m: RegExpMatchArray | RegExpExecArray): Read {
  for (const [k, v] of Object.entries(m.groups ?? {})) if (v !== undefined && k !== 'n' && k !== 'unit') return k === 'short' ? SHORT[v.toUpperCase()] : (k.replace(/^h_/, '') as Read)
  return 'energy'
}
/** A JSON key or a column title: "Carbs (g)", "energy_kcal", "Eiweiss" */
function keyOf(k: string): Read | 'name' | 'grams' | undefined {
  const key = k.toLowerCase().replace(/\*\*/g, '').trim().replace(/[\s()[\]-]+/g, '_').replace(/^_+|_+$/g, '')
  if (NAMES.has(key)) return 'name'
  if (WEIGHTS.has(key)) return 'grams'
  if (/(^|_)kj$/.test(key) || key === 'kilojoules') return 'kj'
  const m = WHOLE_LABEL.exec(key.replace(/kcal$/, '').replace(/_+(?:g|mg|in_g|total)?$/, '').replace(/_/g, ' ') || 'kcal')
  return m ? codeOf(m) : undefined
}
const FIRST_NUM = new RegExp(NUM, 'u')
const valueOf = (v: unknown, big = false): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? readNum(FIRST_NUM.exec(v)?.[0] ?? 'x', big) : NaN
  return sane(n) ? n : null
}

/** Energy when only the macros are given (4/4/9, alcohol 7), so an item never logs as 0 kcal by accident. */
function finish(name: string, grams: number | null, n: PastedItem['nutrients'], kj?: number | null): PastedItem | null {
  if (n.energy === undefined && kj) n.energy = Math.round(kj / 4.184)
  const macros = (['protein', 'carbohydrate', 'fat'] as const).filter((c) => n[c] !== undefined)
  if (n.energy === undefined && macros.length >= 2) n.energy = Math.round((n.protein ?? 0) * 4 + (n.carbohydrate ?? 0) * 4 + (n.fat ?? 0) * 9 + (n.alcohol ?? 0) * 7)
  if (n.energy === undefined) return null
  for (const k of Object.keys(n) as PasteCode[]) n[k] = round1(n[k]!)
  const clean = name.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').replace(/^[\s,;:|–—-]+|[\s,;:|–—-]+$/g, '').slice(0, 120)
  return { name: clean || NO_NAME, grams, nutrients: n }
}
/** An answer with numbers and no name. */
export const NO_NAME = 'Food'

function fromObject(o: Record<string, unknown>): PastedItem | null {
  let name = ''
  let grams: number | null = null
  let kj: number | null = null
  const n: PastedItem['nutrients'] = {}
  for (const [k, v] of Object.entries(o)) {
    const key = keyOf(k)
    if (key === 'name') name = typeof v === 'string' ? v : name
    else if (key === 'grams') grams = valueOf(v)
    else if (key === 'kj' || (key === 'energy' && typeof v === 'string' && /\d\s*kj/i.test(v) && !/kcal/i.test(v))) kj = valueOf(v, true)
    else if (key && (typeof v === 'number' || typeof v === 'string')) {
      const x = valueOf(v, BIG.has(key))
      if (x !== null) n[key] = x
    } else if (v && typeof v === 'object' && !Array.isArray(v) && /nutri|macro/i.test(k)) {
      // { name, nutrients: { kcal, protein, ... } }
      const inner = fromObject({ name: 'x', ...(v as Record<string, unknown>) })
      if (inner) Object.assign(n, inner.nutrients)
    }
  }
  return finish(name, grams, n, kj)
}

const MEAL = String.raw`(?:whole|entire|full|complete)\s+meal|gesamte\s+mahlzeit|repas\s+(?:complet|entier)|pasto\s+(?:intero|completo)|comida\s+(?:completa|entera)|refeição\s+(?:completa|inteira)`
/** "Total: 650 kcal", "Gesamt", "Whole meal": the foods above it once more. ("Total yogurt" is a food.) */
const TOTAL = new RegExp(String.raw`^[\s*_#|-]{0,6}(?:(?:grand|overall|meal|estimated|approximate|approx\.?|geschätzte?s?|ungefähre?s?)\s+)?(?:totals?|sum|overall|gesamt(?:summe|wert|werte)?|insgesamt|summe|au\s+total|totale|en\s+total|no\s+total|tổng(?:\s+cộng)?|总计|总共|合计|總計|總共|合計|${MEAL})(?:\s+(?:for|of|pour|für|del?|do|da|per|estimated|estimé|estimado|stimato|calories|nutrition|energy|meal)(?![\p{L}]).*)?[\s*_]{0,4}(?:$|[:：=(|–-]|\d)`, 'iu')
/** Not something eaten: goals, and the same food once more per 100 g. */
const ASIDE = /^[\s*_#|-]*(?:(?:target|goal|eaten|ziel)s?\s*[:=]|(?:per|pro|je|pour|por|par)\s*100\s*(?:g|ml))/iu
/** The totals only count when there is nothing else. */
function withoutTotals(list: PastedItem[]): PastedItem[] {
  const foods = list.filter((i) => !TOTAL.test(i.name) && !ASIDE.test(i.name))
  return (foods.length ? foods : list.filter((i) => !ASIDE.test(i.name)).slice(-1)).slice(0, MAX_ITEMS)
}

function fromJson(text: string): PastedItem[] | null {
  const start = text.search(/[[{]/)
  if (start < 0) return null
  let data: unknown
  try {
    data = JSON.parse(text.slice(start, Math.max(text.lastIndexOf(']'), text.lastIndexOf('}')) + 1))
  } catch {
    return null
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (Object.values(data as Record<string, unknown>).find((v) => Array.isArray(v) && v.some((x) => x && typeof x === 'object')) as unknown[] | undefined) ?? [data]
      : []
  const out = withoutTotals(list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').map(fromObject).filter((x): x is PastedItem => !!x))
  return out.length ? out : null
}

/** One row of a table, with "quoted, cells". */
function cells(line: string, sep: string): string[] {
  const out: string[] = ['']
  let quoted = false
  for (const ch of line) {
    if (ch === '"') quoted = !quoted
    else if (ch === sep && !quoted) out.push('')
    else out[out.length - 1] += ch
  }
  return out.map((c) => c.trim())
}

/** A table: CSV, copied out of a chat (tabs), or as Markdown (pipes), also with sentences around it. */
function fromTable(text: string): PastedItem[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[\s|:+-]+$/.test(l))
  for (const sep of ['|', '\t', ';', ',']) {
    const rows = lines.map((l) => cells(sep === '|' ? l.replace(/^\||\|$/g, '') : l, sep))
    const at = rows.findIndex((r) => r.length > 1 && r.some((h) => ['energy', 'kj', 'protein'].includes(keyOf(h) ?? '')) && r.every((h) => !/^\W*\d/.test(h)))
    if (at < 0) continue
    // the first column is the food, whatever it is called
    const head = rows[at].some((h) => keyOf(h) === 'name') || keyOf(rows[at][0]) ? rows[at] : ['name', ...rows[at].slice(1)]
    if (head.filter((h) => keyOf(h)).length < 2) continue
    const out = withoutTotals(rows.slice(at + 1).filter((r) => r.length > 1).map((r) => fromObject(Object.fromEntries(r.map((c, i) => [head[i] ?? `c${i}`, c])))).filter((x): x is PastedItem => !!x))
    if (out.length) return out
  }
  return null
}

const TOKEN = new RegExp(String.raw`(?<n>${NUM})\s?(?<unit>%|(?:kcal|kilocalories|cals?|calories|kalorien|calorías|calorie|calorias|kj|mg|milligrams?|g|grams?|gramm?|grammes?|grammi|gramos?|gramas?|gr\.?|ml)${R}|大卡|千卡|毫克|克)?|${LABEL}`, 'giu')
interface Tok {
  at: number
  end: number
  code?: Read
  value?: string
  unit?: 'kcal' | 'kj' | 'mg' | 'g' | 'other'
}
const unitOf = (u: string): Tok['unit'] => (!u ? undefined : /^(?:%|ml)$/.test(u) ? 'other' : u === 'kj' ? 'kj' : /^(?:mg|milli|毫克)/.test(u) ? 'mg' : /^(?:g|克)/.test(u) ? 'g' : 'kcal')
const tokens = (s: string): Tok[] =>
  [...s.matchAll(TOKEN)].map((m) => ({ at: m.index, end: m.index + m[0].length, ...(m.groups?.n !== undefined ? { value: m.groups.n, unit: unitOf((m.groups.unit ?? '').toLowerCase()) } : { code: codeOf(m) }) }))
const isEnergy = (x: Tok) => x.unit === 'kcal' || x.unit === 'kj'

/** Right next to each other, but for "of" or a colon: "6.5 g of protein", "Protein: about 35 g" */
const NEXT_TO = /^[\s:：=~≈]*(?:of|de|di|d['’]|about|approx\.?|ca\.?|circa|etwa|environ)?[\s~≈]*$/iu

/** A word and its number, both ways round. They belong together only within their own part of the line. */
function pairs(s: string, toks: Tok[]): { word: Tok; number: Tok; close: boolean }[] {
  const out: { word: Tok; number: Tok; close: boolean }[] = []
  let part: Tok[] = []
  const flush = () => {
    for (let i = 0; i + 1 < part.length; i++) {
      const [a, b] = [part[i], part[i + 1]]
      if (!a.code === !b.code) continue
      const [word, number] = a.code ? [a, b] : [b, a]
      out.push({ word, number, close: NEXT_TO.test(s.slice(a.end, b.at)) })
      i++
    }
    part = []
  }
  // energy says itself what it is; its word must not take the number after it
  const list = toks.filter((x) => !isEnergy(x) && x.unit !== 'other' && !(x.code === 'energy' && toks.some(isEnergy)))
  for (const x of list) {
    const last = part.at(-1)
    if (last && /[,;|()/•·，、；]|\s[-–]\s|\n/.test(s.slice(last.end, x.at))) flush()
    part.push(x)
  }
  flush()
  return out
}

/** The numbers of a line: "35 g protein, carbs: 60 g". Without an energy in it, only what is written closely together counts. */
function numbers(s: string, toks = tokens(s)): { n: PastedItem['nutrients']; kj: number | null } {
  const n: PastedItem['nutrients'] = {}
  let kj: number | null = null
  for (const x of toks) {
    if (x.unit === 'kcal') n.energy ??= readNum(x.value!, true)
    else if (x.unit === 'kj') kj ??= readNum(x.value!, true)
  }
  const known = toks.some(isEnergy)
  for (const { word, number, close } of pairs(s, toks)) {
    const code = word.code!
    // "1 Energie Riegel 40 g": a bare number before a word counts things, and energy has no grams
    if (code === 'kj' || (!known && (!close || (!number.unit && number.at < word.at))) || (code === 'energy' && number.unit)) continue
    const v = readNum(number.value!, BIG.has(code))
    if (!sane(v) || (code === 'sodium' ? !number.unit : number.unit === 'mg')) continue
    n[code] ??= code === 'sodium' && number.unit === 'g' ? v * 1000 : v
  }
  if (n.energy !== undefined && !sane(n.energy)) delete n.energy
  return { n, kj: kj !== null && sane(kj) ? kj : null }
}

const BULLET = /^\s?(?:[-*•·]\s|[-•·]|\d{1,2}[.)]\s|\p{Extended_Pictographic}\ufe0f?\s?)\s?/u
const plain = (l: string) => l.replace(BULLET, '').replace(/\*\*|__|`/g, '').trim()

/** One line as it stands; `name` is empty when it starts with a value ("Protein: 35 g"). */
interface Line {
  name: string
  grams: number | null
  n: PastedItem['nutrients']
  kj: number | null
  listed: boolean
  /** "Your meal has about 650 kcal." */
  sentence: boolean
}

function readLine(raw: string): Line | null {
  // "30-35 g": the upper one, like for the energy. "(mostly from the beef, cheese)" says nothing to read.
  const line = plain(raw).replace(/\([^()\d]{0,120}\)/g, ' ').replace(/(?<![\d.,-])\d{1,5}(?:[.,]\d{1,2})?\s?[-–]\s?(?=\d{1,5}(?:[.,]\d{1,3})?\s?(?:k|g|m|c|\())/gi, '').replace(/^(?:of which|davon|dont|di cui|de los cuales|dos quais)\s/i, '')
  const toks = tokens(line)
  const { n, kj } = numbers(line, toks)
  if (!Object.keys(n).length && kj === null) return null
  const known = toks.some(isEnergy)
  const first = Math.min(...pairs(line, toks).filter((p) => p.close || known).map((p) => Math.min(p.word.at, p.number.at)), ...toks.filter((x) => isEnergy(x)).map((x) => x.at), ...toks.filter((x, i) => x.code === 'energy' && (toks[i + 1]?.value !== undefined)).map((x) => x.at))
  let cut = first
  const colon = /[:：]|\s[-–|]\s/.exec(line)
  if (colon && colon.index > 0) {
    const [before, after] = [line.slice(0, colon.index).trim(), line.slice(colon.index)]
    // "100 calorie pack: 100 kcal" is named up to its colon, "Protein: 35 g" is not named at all
    if (!WHOLE_LABEL.test(before) && (cut >= colon.index || tokens(after).some((x) => isEnergy(x) || x.code === 'energy'))) cut = colon.index
  } else if (cut === 0 && !isEnergy(toks[0])) {
    // "Protein 50 g bar 180 kcal"
    const energy = toks.find(isEnergy)
    const between = energy && line.slice(toks[1]?.end ?? 0, energy.at)
    if (between && /\p{L}/u.test(between) && toks.filter((x) => x.at < energy!.at).length <= 2) cut = energy!.at
  }
  const rest = line.slice(cut)
  const own = cut === first ? { n, kj } : numbers(rest)
  let name = line.slice(0, cut).trim().replace(/[\s(~≈]{1,8}$/, '').replace(/\s(?:ca\.?|about|around|approx\.?|etwa|environ|circa)$/i, '')
  // "Oats (60 g)": the weight in brackets after the name
  let grams: number | null = null
  const g = new RegExp(String.raw`\(\s?~?(${NUM})\s?(?:g|ml)\s?\)?$`, 'iu').exec(name)
  if (g) {
    grams = readNum(g[1], false)
    name = name.slice(0, g.index).trim()
  }
  if (/^(?:macros?|makros?|macronutrients?|nutrition|nährwerte?|makronährstoffe|macronutriments|macronutrienti|macronutrientes)$/i.test(name)) name = ''
  const sentence = /[.:!?。！？]$/.test(line) || /^(?:note|notes|tip|hinweis|remarque|nota|ghi chú|备注|備註)(?![\p{L}])/iu.test(line)
  return { name, grams, ...own, listed: BULLET.test(raw), sentence }
}

/** The foods in lines of text, with values that stand on lines of their own put back to their food. */
function fromLines(text: string): PastedItem[] {
  const lines = text.split(/\r?\n/).flatMap((l) => l.split(/;\s?/).reduce<string[]>((out, part) => {
    // "Oats: 228 kcal; Milk: 60 kcal" are two foods, "650 kcal; protein: 35 g" is one
    if (out.length && !/\d\s?(?:k?cal|kj)/i.test(part)) out[out.length - 1] += `, ${part}`
    else out.push(part)
    return out
  }, []))
  const items: Line[] = []
  let title: { name: string; grams: number | null } | null = null
  let open: Line | null = null
  for (const l of lines) {
    // "| Protein | 35 g |"
    const cellsOf = l.trim().replace(/^\||\|$/g, '').split(/\t|\|/).map((c) => c.trim())
    const raw = /[|\t]/.test(l) && cellsOf.length === 2 ? cellsOf.join(': ') : l
    const text = plain(raw)
    if (!/[\p{L}\d]/u.test(text)) continue
    const heading = /^#/.test(text)
    const x = heading && /\d/.test(text) ? null : readLine(raw)
    if (!x) {
      if (/[|\t]/.test(l)) continue
      open = null
      const w = new RegExp(String.raw`\(\s?~?(${NUM})\s?(?:g|ml)\s?\)`, 'iu').exec(text)
      const bare = text.replace(/\([^()]{0,60}\)/g, '').replace(/^#{1,6}\s?/, '').replace(/[:：]$/, '').trim()
      title = /\d/.test(bare) || /[.!?]$/.test(bare) || bare.length > 80 ? null : { name: bare, grams: w ? readNum(w[1], false) : null }
      continue
    }
    if (!x.name && open && !Object.keys(x.n).some((k) => k in open!.n)) {
      Object.assign(open.n, x.n)
      open.kj ??= x.kj
      continue
    }
    open = !x.name && title ? { ...x, ...title } : x
    title = null
    items.push(open)
  }
  // "Your meal has about 650 kcal:" above a line with everything is a sentence, not another food
  const full = (x: Line) => Object.keys(x.n).length > 2
  // "200 g yoghurt, whey protein 30 g" is food to look up: one lone value and no energy is no answer
  if (!items.some((x) => x.kj !== null || x.n.energy !== undefined || Object.keys(x.n).length > 1)) return []
  return items
    .filter((x) => x.listed || full(x) || !x.sentence || !items.some(full))
    .map((x) => finish(x.name, x.grams, x.n, x.kj))
    .filter((x): x is PastedItem => !!x)
}

/** The question itself, pasted back alone or with the answer under it. */
const dropQuestion = (t: string) => t.replace(/I track my food in openNutrition\.[\s\S]*?(?:\nMy meal:.*(?:\n|$)|$)/, '')

/**
 * The foods in a pasted AI answer, or null when the text is not one (then it is an ordinary
 * description and goes to the search or the AI as before).
 */
export function parsePasted(text: string): PastedItem[] | null {
  const own = tidy(dropQuestion(text.slice(0, MAX_TEXT)))
  const fence = own.split('```')
  const fenced = fence.length > 2 ? fence[1].replace(/^[a-z]{1,12}(?=\s)/i, '') : ''
  const t = (/\d/.test(fenced) ? fenced : fence.join('\n').replace(/^json$/gim, '')).trim()
  if (!t || !/\d/.test(t)) return null
  if (/^[[{]/.test(t)) return fromJson(t)
  // "Here is my estimate: { … }"
  const json = /[{[]\s?["{]/.test(t.replace(/\n/g, ' ')) ? fromJson(t) : null
  if (json) return json
  const items = fromTable(t) ?? withoutTotals(fromLines(t))
  return items.length ? items : null
}

const MAX_TEXT = 40_000
/** Long runs of blanks and decoration, and endless lines, are nothing to read and slow to look through. */
const tidy = (t: string) =>
  t
    .replace(/ {2,}|[\u00a0\u202f]{2,}/g, ' ')
    .replace(/([(~≈*_=.-])\1{3,}/g, '$1$1$1')
    .split('\n')
    .map((l) => l.trim().slice(0, 1000))
    .join('\n')

/** Several foods as one entry: a number only when every one of them has it, unknown is not zero. */
export function sumPasted(items: PastedItem[]): PastedItem['nutrients'] {
  const out: PastedItem['nutrients'] = {}
  for (const code of Object.keys(items[0]?.nutrients ?? {}) as PasteCode[])
    if (items.every((i) => i.nutrients[code] !== undefined)) out[code] = round1(items.reduce((a, i) => a + i.nutrients[code]!, 0))
  return out
}
