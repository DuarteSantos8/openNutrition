// What becomes of a library file (own recipes and foods): which ingredient is which food, and whether
// a recipe is complete. The preview on the screen and the import on the server ask the same functions,
// so what was shown is what is saved. Pure, no I/O.
import { isPiece } from '@/components/units'
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'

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
export type UnreadReason = 'name' | 'numbers' | 'energy' | 'tooHigh' | 'twice' | 'portions' | 'totals' | 'tooMany' | 'empty'
export interface UnreadRow {
  row: number
  name: string
  reason: UnreadReason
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

const fits = (basis: NutritionBasis, amount: number, unit: string) => {
  try {
    nutrientsFor(basis, { amount, unit })
    return amount <= 100_000
  } catch {
    return false
  }
}

const PIECE = /^(|x|pcs?|pieces?|units?|stk|stück|stueck|pièces?|pezz[oi]|piezas?|unidad(es)?|unidades?|cái|quả|个|個|只|隻)\.?$/i
const PORTION = /^(portions?|portionen|servings?|porzion[ei]|porci(ó|o)n(es)?|porç(ã|õ)(o|es)|khẩu phần|份)\.?$/i

/** "slices" and "slice", "Scheiben" and "Scheibe" */
const one = (w: string) => w.replace(/(e?s|n)$/, '')

/** The line's amount in a way this food understands, or null: then the amount is asked for, never guessed. */
export function fitAmount(basis: NutritionBasis, line: Pick<LibraryLine, 'amount' | 'unit' | 'word' | 'grams'>): { amount: number; unit: string } | null {
  if (line.unit && line.amount && fits(basis, line.amount, line.unit)) return { amount: line.amount, unit: line.unit }
  if (line.grams && fits(basis, line.grams, 'g')) return { amount: line.grams, unit: 'g' }
  if (line.unit || !line.amount) return null
  const word = line.word.trim().toLowerCase()
  const servings = basis.servings ?? []
  // the catalogue's measured portions ("p123") say what they are; an own food's or a product's portion is simply its portion
  const catalogue = (id: string) => /^p\d+$/.test(id)
  const s =
    (PIECE.test(word) || PORTION.test(word) ? undefined : (servings.find((x) => x.label.toLowerCase() === word) ?? servings.find((x) => x.label.toLowerCase().split(/[^\p{L}]+/u).map(one).includes(one(word))))) ??
    (PIECE.test(word) ? servings.find((x) => (catalogue(x.id) ? isPiece(x.label) : !/reference serving/i.test(x.label))) : undefined) ??
    (PORTION.test(word) ? (servings.find((x) => x.id === basis.defaultServingId && !catalogue(x.id)) ?? servings.find((x) => !catalogue(x.id))) : undefined)
  return s && fits(basis, line.amount, `serving:${s.id}`) ? { amount: line.amount, unit: `serving:${s.id}` } : null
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
  const state = c === 'out' ? 'out' : c === 'food' && r.whole ? 'food' : open || !lines.some((l) => l.state === 'ok') ? 'open' : 'recipe'
  return { state, lines, open }
}

/** What to offer first for an undecided ingredient: the file's own numbers beat a food that is only similar. */
export const suggestion = (item: PlanItem): ItemChoice | null => (item.row ? { use: 'row' } : item.food ? { use: 'food', id: item.food.id } : null)

