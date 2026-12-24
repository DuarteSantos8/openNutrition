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
  ['saturated_fat', String.raw`(?:of which )?sat(?:urated|\.)?\s*fats?|saturates|gesättigte\s*(?:fette|fettsäuren)|(?:acides\s*)?gras\s*saturés|grassi\s*saturi|grasas?\s*saturadas?|gorduras?\s*saturadas?`],
  ['protein', String.raw`proteins?|proteine|eiweiss|eiweiß|protéines?|proteínas?|(?:chất\s*)?đạm`],
  ['carbohydrate', String.raw`carb(?:ohydrate)?s?|kohlenhydraten?|kohlenhydrate|glucides|carboidrati|carboidratos?|carbohidratos?|h?idratos?(?:\s*de\s*carbono)?|tinh\s*bột`],
  ['fat', String.raw`(?:total\s*)?fats?|fett|lipides|matières\s*grasses|grassi|grasas?|gorduras?|lípidos|lipídios|(?:chất\s*)?béo`],
  ['fibre', String.raw`(?:dietary\s*)?fib(?:re|er)s?|fibres|fibra|fibras|ballaststoffe?|chất\s*xơ`],
  ['sugars', String.raw`sugars?|zucker|sucres?|zuccheri|azúcar(?:es)?|açúcar(?:es)?|đường`],
  ['alcohol', String.raw`alcohol|alkohol|alcool|álcool`],
  ['sodium', String.raw`sodium|natrium|sodio|sódio|natri`],
  ['energy', String.raw`kcal|calories|calorie|cals?|energy|energie|énergie|energia|energía|kalorien|calorías|calorie|calorias|năng\s*lượng`],
]
/** Written without spaces between the words, so there is no edge to look for. */
const HAN: [Read, string][] = [
  ['saturated_fat', '饱和脂肪|飽和脂肪'], ['protein', '蛋白质|蛋白質'], ['carbohydrate', '碳水化合物|碳水'], ['fat', '脂肪'], ['fibre', '膳食纤维|膳食纖維|纤维|纖維'],
  ['sugars', '糖'], ['alcohol', '酒精'], ['sodium', '钠|鈉'], ['energy', '热量|熱量|能量|大卡|千卡'],
]
const LABEL = [...WORDS.map(([c, w]) => `(?<${c}>${L}(?:${w})${R})`), ...HAN.map(([c, w]) => `(?<h_${c}>${w})`), String.raw`(?<short>${L}[PCF](?=\s*[:=]?\s*\d))`].join('|')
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
  const clean = name.replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').replace(/^[\s,;:|–-]+|[\s,;:|–-]+$/g, '').slice(0, 120)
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

/** "Total: 650 kcal", "Gesamt", "Au total": the foods above it once more. ("Total yogurt" is a food.) */
const TOTAL = /^[\s*_#|-]*(?:(?:grand|overall|meal)\s+)?(?:totals?|sum|overall|gesamt(?:summe)?|insgesamt|summe|au\s+total|totale|en\s+total|no\s+total|tổng(?:\s+cộng)?|总计|总共|合计|總計|總共|合計)(?:\s+(?:for|of|pour|für|del?|do|da|per|estimated|calories|nutrition|energy|meal)(?![\p{L}]).*)?[\s*_]*(?:$|[:：=(|–-]|\d)/iu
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
    const head = rows[at].some((h) => keyOf(h) === 'name') ? rows[at] : ['name', ...rows[at].slice(1)]
    if (head.filter((h) => keyOf(h)).length < 2) continue
    const out = withoutTotals(rows.slice(at + 1).filter((r) => r.length > 1).map((r) => fromObject(Object.fromEntries(r.map((c, i) => [head[i] ?? `c${i}`, c])))).filter((x): x is PastedItem => !!x))
    if (out.length) return out
  }
  return null
}

const TOKEN = new RegExp(String.raw`(?<n>${NUM})\s*(?<unit>%|(?:kcal|cals?|calories|kalorien|calorías|calorie|calorias|kj|mg|g|ml)${R}|大卡|千卡|克|毫克)?|${LABEL}`, 'giu')
interface Tok {
  at: number
  end: number
  code?: Read
  value?: string
  unit?: string
}
const tokens = (s: string): Tok[] =>
  [...s.matchAll(TOKEN)].map((m) => ({ at: m.index, end: m.index + m[0].length, ...(m.groups?.n !== undefined ? { value: m.groups.n, unit: (m.groups.unit ?? '').toLowerCase() } : { code: codeOf(m) }) }))
const isKcal = (u?: string) => !!u && !['kj', 'mg', 'g', 'ml', '%', '克', '毫克'].includes(u)

/** The numbers of a line: "35 g protein, 60 g carbs" as well as "Protein 35 g, Carbs 60 g". */
function numbers(s: string): { n: PastedItem['nutrients']; kj: number | null } {
  const n: PastedItem['nutrients'] = {}
  let kj: number | null = null
  const rest: Tok[] = []
  for (const x of tokens(s)) {
    if (isKcal(x.unit)) n.energy ??= readNum(x.value!, true)
    else if (x.unit === 'kj') kj ??= readNum(x.value!, true)
    else if (x.unit !== '%' && x.unit !== 'ml') rest.push(x)
  }
  // "Energy: 2720 kJ" is done; its word must not take the next number
  const list = n.energy !== undefined || kj !== null ? rest.filter((x) => x.code !== 'energy') : rest
  // "6.5 g of protein": a number right before a word belongs to it, and so do the rest; otherwise the word leads
  const next = list.findIndex((x) => x.code)
  const before = next > 0 && list[next - 1].value !== undefined && /^\s*(?:of|de|di|d['’])?\s*$/i.test(s.slice(list[next - 1].end, list[next].at))
  const wordFirst = !before
  for (let i = 0; i + 1 < list.length; i++) {
    const [word, number] = wordFirst ? [list[i], list[i + 1]] : [list[i + 1], list[i]]
    if (!word.code || number.value === undefined || word.code === 'kj') continue
    const v = readNum(number.value, BIG.has(word.code))
    const mg = number.unit === 'mg' || number.unit === '毫克'
    if (!sane(v) || (word.code === 'sodium' ? !number.unit : mg)) continue
    n[word.code] ??= word.code === 'sodium' && !mg ? v * 1000 : v
  }
  if (n.energy !== undefined && !sane(n.energy)) delete n.energy
  return { n, kj: kj !== null && sane(kj) ? kj : null }
}

const BULLET = /^\s*(?:[-*•·]\s|[-•·]|\d+[.)]\s)\s*/
const plain = (l: string) => l.replace(BULLET, '').replace(/\*\*|__|`/g, '').trim()

function fromLine(raw: string): PastedItem | null {
  const line = plain(raw)
  if (!line || line.startsWith('#') || ASIDE.test(line)) return null
  const toks = tokens(line)
  // the name is what comes before the numbers: "Costco samples: (136 calories, ...)"
  const colon = /[:：]|\s[-–|]\s/.exec(line)
  const pair = toks.findIndex((x, i) => isKcal(x.unit) || x.unit === 'kj' || (x.unit === 'g' && !!toks[i + 1]?.code) || (!!x.code && toks[i + 1]?.value !== undefined))
  const energy = toks.find((x) => isKcal(x.unit) || x.unit === 'kj')
  let cut = pair < 0 ? line.length : toks[pair].at
  if (colon && toks.some((x) => x.at > colon.index && x.value !== undefined) && !toks.some((x) => x.at < colon.index && (isKcal(x.unit) || x.unit === 'kj'))) {
    // "Protein: 35 g" has no name before its colon
    const before = line.slice(0, colon.index)
    cut = WHOLE_LABEL.test(before.trim()) || pair >= 0 && toks[pair].code && toks[pair].at > 0 && toks[pair].at < colon.index && toks[pair].end >= colon.index - 1 ? cut : colon.index
  } else if (cut === 0 && energy && energy.at > 0 && !toks[0].code) cut = energy.at
  let name = line.slice(0, cut).replace(/[\s(~≈]+$/, '').replace(/\s*(?:ca\.?|about|around|approx\.?|etwa|environ|circa)$/i, '')
  const { n, kj } = numbers(line.slice(cut))
  // "Oats (60 g)": the weight in brackets after the name
  let grams: number | null = null
  const g = new RegExp(String.raw`\(\s*~?(${NUM})\s*(?:g|ml)\s*\)?\s*$`, 'iu').exec(name)
  if (g) {
    grams = readNum(g[1], false)
    name = name.slice(0, g.index).trim()
  }
  return finish(name, grams, n, kj)
}

const ONE_VALUE = new RegExp(String.raw`^(?:${LABEL})[^\d,;]{0,16}~?${NUM}[^,;]{0,24}$|^~?${NUM}\s*(?:g|mg|kcal|kj)\s*(?:${LABEL})$`.replaceAll(/\(\?<(?![=!])[a-z_]+>/g, '(?:'), 'iu')
/** "Lasagne", then "Calories: 650", "Protein: 35 g" each on a line of its own: put back on one. */
function joinBlocks(lines: string[]): string[] {
  const out: string[] = []
  let open = false
  let title: string | null = null
  for (const raw of lines) {
    const line = plain(raw)
    if (ONE_VALUE.test(line)) {
      if (open) out[out.length - 1] += `, ${line}`
      else out.push(`- ${title ?? ''}: ${line}`)
      open = true
      title = null
    } else if (line) {
      open = false
      title = /\d/.test(line.replace(/\([^)]*\)/g, '')) || /[.!?]$/.test(line) || line.length > 80 ? null : line.replace(/^#+\s*/, '').replace(/[:：]$/, '')
      out.push(raw)
    }
  }
  return out
}

/** The question itself, pasted back alone or with the answer under it. */
const dropQuestion = (t: string) => t.replace(/I track my food in openNutrition\.[\s\S]*?(?:\nMy meal:.*(?:\n|$)|$)/, '')

/**
 * The foods in a pasted AI answer, or null when the text is not one (then it is an ordinary
 * description and goes to the search or the AI as before).
 */
export function parsePasted(text: string): PastedItem[] | null {
  const own = dropQuestion(text)
  const fenced = /```[a-z]*\s*\n?([\s\S]*?)```/i.exec(own)?.[1]
  const t = (fenced && /\d/.test(fenced) ? fenced : own.replace(/```[a-z]*/gi, '')).trim()
  if (!t || !/\d/.test(t)) return null
  if (/^[[{]/.test(t)) return fromJson(t)
  // "Here is my estimate: { … }"
  const json = /[{[]\s*["{]/.test(t) ? fromJson(t) : null
  if (json) return json
  const table = fromTable(t)
  if (table) return table
  const read = joinBlocks(t.split(/\r?\n|;(?=\s*[A-Za-zÀ-ÿ])/)).flatMap((l) => {
    const item = fromLine(l)
    return item ? [{ item, listed: BULLET.test(l), full: Object.keys(item.nutrients).length > 2 }] : []
  })
  // "Your meal has about 650 kcal:" above a line with everything is a sentence, not another food
  const items = withoutTotals(read.filter((x) => x.listed || x.full || !read.some((y) => y.full)).map((x) => x.item))
  return items.length ? items : null
}

/** Several foods as one entry: a number only when every one of them has it, unknown is not zero. */
export function sumPasted(items: PastedItem[]): PastedItem['nutrients'] {
  const out: PastedItem['nutrients'] = {}
  for (const code of Object.keys(items[0]?.nutrients ?? {}) as PasteCode[])
    if (items.every((i) => i.nutrients[code] !== undefined)) out[code] = round1(items.reduce((a, i) => a + i.nutrients[code]!, 0))
  return out
}
