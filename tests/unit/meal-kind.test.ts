import { describe, expect, it } from 'vitest'
import { mealKind } from '@/lib/mealKind'
import { mapMeal } from '@/lib/import/parse'
import { mealIcon } from '@/lib/client/icons'

const slots = [{ id: 'breakfast', name: 'Frühstück' }, { id: 'lunch', name: 'Mittagessen' }, { id: 'dinner', name: 'Abendessen' }, { id: 'snacks', name: 'Snacks' }]

describe('mealKind', () => {
  it.each([
    ['breakfast', ['Breakfast', 'Frühstück', 'Zmorge', 'Petit déjeuner', 'Petit-déjeuner', 'Colazione', 'Desayuno', 'Pequeno-almoço', 'Café da manhã', 'Bữa sáng', '早餐', '早飯']],
    ['lunch', ['Lunch', 'Mittagessen', 'Déjeuner', 'Pranzo', 'Almuerzo', 'Almoço', 'Bữa trưa', '午餐']],
    ['dinner', ['Dinner', 'Abendessen', 'Znacht', 'Dîner', 'Cena', 'Jantar', 'Bữa tối', '晚餐']],
    ['snacks', ['Snacks', 'Morning snack', 'Afternoon Snack', 'Zvieri', 'Znüni', 'Collation', 'Goûter', 'Spuntino', 'Merenda', 'Merienda', 'Lanche', 'Bữa phụ', '加餐']],
  ])('%s in every language', (kind, names) => {
    for (const n of names) {
      expect(mealKind(n), n).toBe(kind)
      // an import puts it into that meal, whatever the language of the export
      expect(mapMeal(n, slots), n).toBe(kind)
    }
  })

  it('guesses nothing it does not know', () => {
    for (const n of ['Pre-workout', 'Uncategorized', '晚餐後點心', 'Meal 4', '']) expect(mealKind(n), n).toBeNull()
  })

  it('finds a meal of their own by its name, and gives it the usual icon', () => {
    expect(mapMeal('Dinner', [{ id: 'm1', name: 'Matin' }, { id: 'm2', name: 'Colazione' }, { id: 'm3', name: 'Cena' }, { id: 'm4', name: 'Altro' }])).toBe('m3')
    expect(mealIcon('m3', 'Cena')).toBe('moon')
    expect(mealIcon('m9', 'Goûter')).toBe('cookie')
    expect(mealIcon('m5', 'Meal 5')).toBe('utensils')
  })
})
