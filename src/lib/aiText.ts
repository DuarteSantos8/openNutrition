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

export type PasteCode = 'energy' | 'protein' | 'carbohydrate' | 'fat' | 'alcohol' | 'fibre' | 'sugars' | 'saturated_fat' | 'sodium'
export interface PastedItem {
  name: string
  /** the weight the line gives, if any */
  grams: number | null
  /** for the whole portion; energy in kcal, sodium in mg, the rest in g */
  nutrients: Partial<Record<PasteCode, number>>
}

const MAX_ITEMS = 40
const NUM = String.raw`(\d+(?:[.,]\d+)?)`
const num = (s: string) => Number(s.replace(',', '.'))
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

/** What to ask any AI chat for one meal in a single answer (the quick entry's "estimate with AI"). */
export function estimatePrompt(language: string, meal: string): string {
  return [
    'Estimate the nutrition of the meal below, for the whole portion eaten.',
    'Reply with only this JSON object and nothing else. Numbers only, 0 where there is none:',
    '{"name": "short name of the meal", "kcal": 0, "protein_g": 0, "carbs_g": 0, "fat_g": 0, "alcohol_g": 0}',
    `Write the name in ${language}.`,
    '',
    `Meal: ${meal.trim()}`,
  ].join('\n')
}

/** The answer to estimatePrompt as one entry: foods listed one by one are added up. `skipped`: rows left out of the sum (unreadable, or past the limit). */
export function parseEstimate(text: string): (PastedItem & { skipped: number }) | null {
  const r = read(text)
  if (!r) return null
  const nutrients: PastedItem['nutrients'] = {}
  for (const i of r.items) for (const [k, v] of Object.entries(i.nutrients) as [PasteCode, number][]) nutrients[k] = round1((nutrients[k] ?? 0) + v)
  const names = r.items.map((i) => i.name).join(', ').slice(0, 120)
  return { name: names, grams: null, nutrients, skipped: r.rejected + r.cut }
}

// ------------------------------------------------------------------- in --

const KEY: Record<string, PasteCode | 'kj' | 'name' | 'grams'> = {
  name: 'name', food: 'name', item: 'name', title: 'name', description: 'name',
  kcal: 'energy', calories: 'energy', calorie: 'energy', cal: 'energy', energy: 'energy', energy_kcal: 'energy', energykcal: 'energy',
  kj: 'kj', energy_kj: 'kj', kilojoules: 'kj',
  protein: 'protein', protein_g: 'protein', proteins: 'protein',
  carbs: 'carbohydrate', carb: 'carbohydrate', carbs_g: 'carbohydrate', carbohydrate: 'carbohydrate', carbohydrates: 'carbohydrate', carbohydrate_g: 'carbohydrate', carbohydrates_g: 'carbohydrate',
  fat: 'fat', fat_g: 'fat', fats: 'fat', total_fat: 'fat',
  alcohol: 'alcohol', alcohol_g: 'alcohol', ethanol: 'alcohol', ethanol_g: 'alcohol',
  fibre: 'fibre', fiber: 'fibre', fibre_g: 'fibre', fiber_g: 'fibre',
  sugar: 'sugars', sugars: 'sugars', sugar_g: 'sugars', sugars_g: 'sugars',
  saturated_fat: 'saturated_fat', sat_fat: 'saturated_fat', saturated_fat_g: 'saturated_fat', saturates: 'saturated_fat',
  sodium: 'sodium', sodium_mg: 'sodium',
  grams: 'grams', weight: 'grams', weight_g: 'grams', amount_g: 'grams', grams_estimated: 'grams', quantity_g: 'grams', portion_g: 'grams',
}
const keyOf = (k: string) => {
  const key = k.toLowerCase().trim().replace(/[\s()-]+/g, '_').replace(/_+$/, '')
  return Object.hasOwn(KEY, key) ? KEY[key] : undefined
}
const valueOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? num((/\d+(?:[.,]\d+)?/.exec(v) ?? [''])[0] || 'x') : NaN
  return Number.isFinite(n) && n >= 0 && n < 100000 ? n : null
}

/** Energy when only the macros are given (4/4/9), so an item never logs as 0 kcal by accident. */
function finish(name: string, grams: number | null, n: PastedItem['nutrients'], kj?: number | null): PastedItem | null {
  if (n.energy === undefined && kj) n.energy = Math.round(kj / 4.184)
  const macros = (['protein', 'carbohydrate', 'fat'] as const).filter((c) => n[c] !== undefined)
  if (n.energy === undefined && macros.length >= 2) n.energy = Math.round((n.protein ?? 0) * 4 + (n.carbohydrate ?? 0) * 4 + (n.fat ?? 0) * 9 + (n.alcohol ?? 0) * 7)
  if (n.energy === undefined) return null
  for (const k of Object.keys(n) as PasteCode[]) n[k] = round1(n[k]!)
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 120)
  return { name: clean || 'Food', grams, nutrients: n }
}

function fromObject(o: Record<string, unknown>): PastedItem | null {
  let name = ''
  let grams: number | null = null
  let kj: number | null = null
  const n: PastedItem['nutrients'] = {}
  for (const [k, v] of Object.entries(o)) {
    const key = keyOf(k)
    if (key === 'name') name = typeof v === 'string' ? v : name
    else if (key === 'grams') grams = valueOf(v)
    else if (key === 'kj') kj = valueOf(v)
    else if (key) {
      const x = valueOf(v)
      if (x !== null) n[key] = x
    } else if (v && typeof v === 'object' && !Array.isArray(v) && /nutri|macro/i.test(k)) {
      // { name, nutrients: { kcal, protein, ... } }
      const inner = fromObject({ name: 'x', ...(v as Record<string, unknown>) })
      if (inner) Object.assign(n, inner.nutrients)
    }
  }
  return finish(name, grams, n, kj)
}

/** What a reader found: the items, the rows that held no readable food, and the rows left off by the limit. */
interface Read {
  items: PastedItem[]
  rejected: number
  cut: number
}
/** A row that is a total, not a food (the models add one: "Total", "Totale"). */
const SUMMARY_ROW = /^\s*(?:grand\s+)?(?:total|totale|totaal|sum|summe|somme|suma|overall|gesamt)\b/i

function limit(items: PastedItem[], rejected: number): Read | null {
  return items.length ? { items: items.slice(0, MAX_ITEMS), rejected, cut: Math.max(0, items.length - MAX_ITEMS) } : null
}

function fromJson(text: string): Read | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1] ?? text
  // after a sentence of introduction the JSON starts at its first key or object, not at any bracket
  const start = fenced.search(/\{\s*"|\[\s*\{/) >= 0 ? fenced.search(/\{\s*"|\[\s*\{/) : fenced.search(/[[{]/)
  if (start < 0) return null
  let data: unknown
  try {
    data = JSON.parse(fenced.slice(start, Math.max(fenced.lastIndexOf(']'), fenced.lastIndexOf('}')) + 1))
  } catch {
    return null
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object'
      ? (Object.values(data as Record<string, unknown>).find((v) => Array.isArray(v)) as unknown[] | undefined) ?? [data]
      : []
  const objs = list.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
  const read = objs.map((o) => ({ o, item: fromObject(o) }))
  const name = (o: Record<string, unknown>) => String(Object.entries(o).find(([k]) => keyOf(k) === 'name')?.[1] ?? '')
  // a total next to the foods would count twice; a total on its own is the meal
  const foods = read.filter((r) => !SUMMARY_ROW.test(name(r.o)))
  const use = foods.some((r) => r.item) ? foods : read
  return limit(use.flatMap((r) => (r.item ? [r.item] : [])), use.filter((r) => !r.item).length)
}

function fromCsv(text: string): Read | null {
  const rows = text.trim().split(/\r?\n/).filter((l) => l.trim())
  if (rows.length < 2) return null
  const sep = [',', ';', '\t'].map((s) => [s, rows[0].split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const split = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1'))
  const head = split(rows[0])
  if (!head.some((h) => keyOf(h) === 'name') || !head.some((h) => keyOf(h) === 'energy' || keyOf(h) === 'kj' || keyOf(h) === 'protein')) return null
  const out = rows
    .slice(1)
    .filter((l) => !SUMMARY_ROW.test(split(l)[0] ?? ''))
    .map((l) => fromObject(Object.fromEntries(split(l).map((c, i) => [head[i] ?? `c${i}`, c]))))
  return limit(out.filter((x): x is PastedItem => !!x), out.filter((x) => !x).length)
}

// "136 kcal", "136 calories", "kcal 136"; "6.5 g protein", "6.5 protein", "protein 6.5 g", "P: 6.5"
const LINE_PATTERNS: [PasteCode | 'kj', RegExp][] = [
  ['kj', new RegExp(String.raw`${NUM}\s*kj\b`, 'i')],
  ['energy', new RegExp(String.raw`${NUM}\s*(?:kcal|k?cals?|calories)\b|\b(?:kcal|calories|energy)\s*[:=]?\s*${NUM}`, 'i')],
  ['protein', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?protein\b|\bprotein\s*[:=]?\s*${NUM}`, 'i')],
  ['carbohydrate', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?carb(?:ohydrate)?s?\b|\bcarb(?:ohydrate)?s?\s*[:=]?\s*${NUM}`, 'i')],
  ['saturated_fat', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?sat(?:urated|\.)?\s*fats?\b|\bsat(?:urated|\.)?\s*fats?\s*[:=]?\s*${NUM}`, 'i')],
  ['fat', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?(?<!sat(?:urated|\.)?\s{0,2})fats?\b|(?<!sat(?:urated|\.)?\s{0,2})\bfats?\s*[:=]?\s*${NUM}`, 'i')],
  ['alcohol', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?(?:alcohol|ethanol)\b|\b(?:alcohol|ethanol)\s*[:=]?\s*${NUM}`, 'i')],
  ['fibre', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?fib(?:re|er)\b|\bfib(?:re|er)\s*[:=]?\s*${NUM}`, 'i')],
  ['sugars', new RegExp(String.raw`${NUM}\s*g?\s*(?:of\s+)?sugars?\b|\bsugars?\s*[:=]?\s*${NUM}`, 'i')],
  ['sodium', new RegExp(String.raw`${NUM}\s*mg\s*(?:of\s+)?sodium\b|\bsodium\s*[:=]?\s*${NUM}\s*mg`, 'i')],
]

const LINE_BULLET = /^\s*(?:[-*•·]|\d+[.)])\s*/
const SUMMARY_LINE = /^(#|total|sum|overall|target|goal|eaten|meal\b)/i

function fromLine(raw: string): PastedItem | null {
  const line = raw.replace(LINE_BULLET, '').trim()
  // summary and heading lines: ours start with "#", the models' with "Total" and the like
  if (!line || SUMMARY_LINE.test(line)) return null
  const n: PastedItem['nutrients'] = {}
  let kj: number | null = null
  for (const [code, re] of LINE_PATTERNS) {
    const m = re.exec(line)
    if (!m) continue
    const v = num(m[1] ?? m[2])
    if (code === 'kj') kj = v
    else n[code] = v
  }
  // the name is what comes before the first number block: "Costco samples: (136 calories, ...)"
  const cut = line.search(/\s*(?::|\s[-–]\s|\(\s*\d+(?:[.,]\d+)?\s*(?:kcal|cal|calories|kj)|\d+(?:[.,]\d+)?\s*(?:kcal|cal|calories|kj)\b)/i)
  let name = (cut > 0 ? line.slice(0, cut) : line).trim()
  // "Oats (60 g)": the weight in brackets after the name
  let grams: number | null = null
  const g = new RegExp(String.raw`\(\s*~?${NUM}\s*(g|ml)\s*\)\s*$`, 'i').exec(name)
  if (g) {
    grams = num(g[1])
    name = name.slice(0, g.index).trim()
  }
  return finish(name, grams, n, kj)
}

function read(text: string): Read | null {
  const t = text.trim()
  if (!t || !/\d/.test(t)) return null
  if (/^\s*(```|\[|\{)/.test(t) || /```json/i.test(t)) return fromJson(t)
  const csv = fromCsv(t)
  if (csv) return csv
  // text around a JSON answer ("Here is the estimate: {...}"): try it before reading line by line
  if (/\{\s*"|\[\s*\{/.test(t)) {
    const json = fromJson(t)
    if (json) return json
  }
  const rows = t.split(/\r?\n|;(?=\s*[A-Za-zÀ-ÿ])/)
  const items = rows.map(fromLine).filter((x): x is PastedItem => !!x)
  // rows with numbers that gave no food (headings and totals do not count)
  const wanted = rows.filter((r) => /\d/.test(r) && !SUMMARY_LINE.test(r.replace(LINE_BULLET, '').trim())).length
  return limit(items, Math.max(0, wanted - items.length))
}

/**
 * The foods in a pasted AI answer, or null when the text is not one (then it is an ordinary
 * description and goes to the search or the AI as before).
 */
export function parsePasted(text: string): PastedItem[] | null {
  return read(text)?.items ?? null
}

/**
 * Links that open an AI chat with the prompt already typed in, not sent (claude.ai/new?q=, chatgpt.com/?q=).
 * Neither parameter is documented: tested on iOS, Android and desktop in Nov 2026 (AIL compatibility
 * table, ail-spec.github.io/ail), and verified only up to about 2000 encoded characters, so a longer
 * prompt gets no links and stays on copy and paste. Signed out, ChatGPT may send at once and Claude may
 * lose the text at its login: the prompt is copied as well, so it can be pasted there.
 */
export const CHAT_LINK_MAX = 2000
export function chatLinks(prompt: string): { id: 'chatgpt' | 'claude'; name: string; url: string }[] {
  const q = encodeURIComponent(prompt)
  if (!prompt.trim() || q.length > CHAT_LINK_MAX) return []
  return [
    { id: 'chatgpt', name: 'ChatGPT', url: `https://chatgpt.com/?q=${q}` },
    { id: 'claude', name: 'Claude', url: `https://claude.ai/new?q=${q}` },
  ]
}
