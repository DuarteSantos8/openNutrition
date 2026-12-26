// Which icon stands for what, the same everywhere: a nutrient, a meal, a food category.
import { mealKind } from '@/lib/mealKind'

export const NUTRIENT_ICON: Record<string, string> = {
  energy: 'flame',
  protein: 'drumstick',
  carbohydrate: 'wheat',
  fat: 'drop',
  fibre: 'leaf',
  sugars: 'cube',
  sodium: 'salt',
  water: 'glass',
  alcohol: 'wine',
  caffeine: 'cup',
  supplements: 'pill',
}
export const nutrientIcon = (code: string) => NUTRIENT_ICON[code] ?? 'circle'

/** What a meal can be given in Settings, Meals (#119). */
export const MEAL_ICONS = ['sunrise', 'sun', 'moon', 'cookie', 'apple', 'carrot', 'bowl', 'utensils', 'egg', 'fish', 'cup', 'glass', 'dumbbell', 'clock'] as const

/** The icon someone chose; else the usual meals by id; a meal of your own by a word in its name, else a plate. */
export function mealIcon(id: string, name = '', chosen?: string): string {
  if (chosen && (MEAL_ICONS as readonly string[]).includes(chosen)) return chosen
  const known: Record<string, string> = { breakfast: 'sunrise', lunch: 'sun', dinner: 'moon', snacks: 'cookie', drinks: 'glass' }
  if (known[id]) return known[id]
  const n = name.toLowerCase()
  // by its id as well: "Avant l'entraînement" from the welcome has none of these words
  if (id.includes('workout') || /train|workout|gym|sport/.test(n)) return 'dumbbell'
  const kind = mealKind(name)
  return kind ? known[kind] : 'utensils'
}

/** Tints for meal icons, so the four usual meals are told apart at a glance. */
export const MEAL_TINT: Record<string, string> = { sunrise: 'var(--orange)', sun: 'var(--yellow)', moon: 'var(--indigo)', cookie: 'var(--teal)', dumbbell: 'var(--red)', glass: 'var(--blue)', utensils: 'var(--grey)', apple: 'var(--red)', carrot: 'var(--orange)', bowl: 'var(--green)', egg: 'var(--yellow)', fish: 'var(--teal)', cup: 'var(--orange)', clock: 'var(--purple)' }
