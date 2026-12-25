// What becomes of a library file (own recipes and foods): which ingredient is which food, and whether
// a recipe is complete. The preview on the screen and the import on the server ask the same functions,
// so what was shown is what is saved. Pure, no I/O.
import { isPiece } from '@/components/units'
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import { isMassUnit } from '@/lib/nutrients/units'

/** One ingredient row. `amount` with `unit` null is a count ("3 pieces", the word in `word`). */
export interface LibraryLine {
  /** file and row, unique within one import */
  id: string
  row: number
  /** which ingredient it is: the same name in two recipes is one question, not two */
  item: string
  name: string
  brand: string | null
  amount: number | null
  unit: string | null
  word: string
  /** what the amount weighs */
  grams: number | null
}
export interface LibraryFood {
  key: string
  name: string
  brand: string | null
  basis: NutritionBasis
}
export interface LibraryRecipe {
  key: string
  name: string
  portions: number
  cookedWeightG: number | null
  lines: LibraryLine[]
  /** the numbers of one portion, when the file gives the recipe's totals */
  whole: NutritionBasis | null
}
export type UnreadReason = 'name' | 'numbers' | 'energy' | 'cell' | 'part' | 'unit' | 'noRows' | 'diary' | 'diaryDate' | 'diaryEnergy' | 'tooHigh' | 'tooMuch' | 'twice' | 'portions' | 'totals' | 'tooMany' | 'empty'
export interface UnreadRow {
  row: number
  name: string
  reason: UnreadReason
  /** what could not be read. 'cell': the row stays out for it; 'part': only this value does */
  cell?: string
}

/** A food an ingredient can become. `id`: a stored food, `file:<key>` a food of the same file, `row:<item>` the row's own numbers. */
export interface PickFood {
  id: string
  name: string
  brand: string | null
  basis: NutritionBasis
}
export interface PlanItem {
  key: string
  name: string
  brand: string | null
  /** certain: taken without asking */
  sure: boolean
  /** the match, or only the closest one found when not `sure` */
  food: PickFood | null
  /** the file or the own foods hold this very name */
  named?: boolean
  /** the numbers the file gives for this ingredient, usable as an own food */
  row: NutritionBasis | null
}
export interface LibraryPlan {
  recipes: LibraryRecipe[]
  items: Record<string, PlanItem>
  foods: LibraryFood[]
  /** custom foods that are one of the recipes again: they stay out */
  lookalikes: string[]
  /** recipes and foods that are here already */
  have: string[]
  unread: UnreadRow[]
  /** headers of the file nothing is read from */
  ignored: string[]
  /** an energy column without a unit, and how it was read */
  energyAs?: { name: string; unit: 'kcal' | 'kJ' }
  /** how many more there are than the preview lists in `unread`, `have` and `lookalikes` */
  more?: number
}

export type ItemChoice = { use: 'food'; id: string } | { use: 'row' } | { use: 'out' }
export interface LibraryChoices {
  items: Record<string, ItemChoice>
  /** an amount typed in for one line, or the line left out */
  lines: Record<string, { amount: number; unit: string } | 'out'>
  /** 'food': keep it as one food with its totals; 'out': leave the recipe out */
  recipes: Record<string, 'food' | 'out'>
}
export const noChoices = (): LibraryChoices => ({ items: {}, lines: {}, recipes: {} })

/** the most anyone can enter of one food */
export const MAX_AMOUNT = 100_000
export const fits = (basis: NutritionBasis, amount: number, unit: string) => {
  try {
    nutrientsFor(basis, { amount, unit })
    return amount <= MAX_AMOUNT
  } catch {
    return false
  }
}

const PIECE = /^(|x|pcs?|pieces?|units?|stk|stück|stueck|pièces?|pezz[oi]|piezas?|unidad(es)?|unidades?|cái|quả|个|個|只|隻)\.?$/i
const PORTION = /^(portions?|portionen|servings?|porzion[ei]|porci(ó|o)n(es)?|porç(ã|õ)(o|es)|khẩu phần|份)\.?$/i
/** a number this big without a unit is a weight whose unit was forgotten, not a count */
export const MANY = 20

// "3" of something that comes in boxes is not three boxes
const CONTAINER = /\b(box|pack|packet|jar|bag|tin|tub|carton|bowl|plate|glass|mug|handful|packung|päckchen|dose|glas|beutel|schachtel|flasche|becher|schale|teller|handvoll|tasse|paquet|boîte|pot|sachet|bouteille|bol|verre|confezione|scatola|barattolo|bottiglia|vasetto|paquete|caja|lata|bote|botella|bolsa|pacote|caixa|frasco|garrafa|saco)(e?s|n)?\b/

/** "slices" and "slice", "Scheiben" and "Scheibe" */
const one = (w: string) => w.replace(/s+$/, '').replace(/en?$/, '').replace(/s+$/, '')

/** "2 slices (50 g)" -> 2 of "slices"; "30 g" -> no thing at all, only a weight. */
function labelled(label: string): { count: number; thing: string } | null {
  const m = /^\s*(?:(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?\s*)?(.*)$/.exec(label.toLowerCase())!
  const count = m[1] ? Number(m[1].replace(',', '.')) / Number(m[2] ?? 1) : 1
  const thing = m[3].replace(/[,(]?\s*\d+(?:[.,]\d+)?\s*(?:g|ml|oz)\b\.?\)?/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  // "½ avocado", "2-3 slices": not a count that can be worked with
  return count > 0 && Number.isFinite(count) && /^\p{L}/u.test(thing) ? { count, thing } : null
}

/** The line's amount in a way this food understands, or null: then the amount is asked for, never guessed. */
export function fitAmount(basis: NutritionBasis, line: Pick<LibraryLine, 'amount' | 'unit' | 'word' | 'grams'>): { amount: number; unit: string } | null {
  const mass = !!line.unit && isMassUnit(line.unit)
  if (mass && line.amount && fits(basis, line.amount, line.unit!)) return { amount: line.amount, unit: line.unit! }
  // what the file weighed beats what a spoon or a slice usually weighs
  if (!mass && line.grams && fits(basis, line.grams, 'g')) return { amount: line.grams, unit: 'g' }
  if (line.unit) return line.amount && fits(basis, line.amount, line.unit) ? { amount: line.amount, unit: line.unit } : null
  if (!line.amount) return null
  const word = line.word.trim().toLowerCase()
  if (!word && line.amount >= MANY) return null
  const servings = basis.servings ?? []
  if (PORTION.test(word)) {
    // the catalogue's measured portions ("p123") say what they are; an own food's or a product's portion is simply its portion
    const own = servings.filter((x) => !/^p\d+$/.test(x.id))
    const s = own.find((x) => x.id === basis.defaultServingId) ?? own[0]
    return s && fits(basis, line.amount, `serving:${s.id}`) ? { amount: line.amount, unit: `serving:${s.id}` } : null
  }
  for (const s of servings) {
    const l = labelled(s.label)
    if (!l) continue
    const piece = isPiece(`1 ${l.thing}`) && !CONTAINER.test(l.thing)
    const words = l.thing.split(/[^\p{L}]+/u).filter(Boolean)
    // "1 cup slices" is a cup, not a slice
    const same = PIECE.test(word) ? piece : one(words[0]) === one(word) || (piece && words.some((w) => one(w) === one(word)))
    const amount = Math.round((line.amount / l.count) * 1000) / 1000
    if (same && fits(basis, amount, `serving:${s.id}`)) return { amount, unit: `serving:${s.id}` }
  }
  return null
}

export type LineState = { state: 'ok'; food: PickFood; amount: number; unit: string } | { state: 'out' } | { state: 'food' } | { state: 'amount'; food: PickFood }

export function itemFood(item: PlanItem, choices: LibraryChoices, picked: Record<string, PickFood>): PickFood | 'out' | null {
  const c = choices.items[item.key]
  if (!c) return item.sure ? item.food : null
  if (c.use === 'out') return 'out'
  if (c.use === 'row') return item.row && { id: `row:${item.key}`, name: item.name, brand: item.brand, basis: item.row }
  return picked[c.id] ?? (item.food?.id === c.id ? item.food : null)
}

export function lineState(plan: LibraryPlan, line: LibraryLine, choices: LibraryChoices, picked: Record<string, PickFood>): LineState {
  const own = choices.lines[line.id]
  if (own === 'out') return { state: 'out' }
  const item = plan.items[line.item]
  const food = item ? itemFood(item, choices, picked) : null
  if (food === 'out') return { state: 'out' }
  if (!food) return { state: 'food' }
  // a typed amount belongs to the food it was typed for; another food may not know that unit
  const q = own && fits(food.basis, own.amount, own.unit) ? own : fitAmount(food.basis, line)
  return q ? { state: 'ok', food, amount: q.amount, unit: q.unit } : { state: 'amount', food }
}

/** 'recipe': complete; 'food': kept as one food; 'out': left out; 'open': something is still to be decided. */
export function recipeState(plan: LibraryPlan, r: LibraryRecipe, choices: LibraryChoices, picked: Record<string, PickFood>): { state: 'recipe' | 'food' | 'out' | 'open'; lines: LineState[]; open: number } {
  const lines = r.lines.map((l) => lineState(plan, l, choices, picked))
  const open = lines.filter((l) => l.state === 'food' || l.state === 'amount').length
  const c = choices.recipes[r.key]
  // with every ingredient left out there is no recipe, and nothing left to ask
  const allOut = lines.length > 0 && lines.every((l) => l.state === 'out')
  const state = c === 'out' ? 'out' : c === 'food' && r.whole ? 'food' : allOut ? 'out' : open || !lines.some((l) => l.state === 'ok') ? 'open' : 'recipe'
  return { state, lines, open }
}

/** What to offer first for an undecided ingredient: a food of that name, else the file's own numbers, else what is only similar. */
export const suggestion = (item: PlanItem): ItemChoice | null => (item.food && (item.named || !item.row) ? { use: 'food', id: item.food.id } : item.row ? { use: 'row' } : null)
