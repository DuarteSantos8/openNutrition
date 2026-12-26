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

  it('a main meal named with a snack stays the main meal, and Chinese meals find their own', () => {
    for (const [n, k] of [['Dinner & Snacks', 'dinner'], ['Lunch/Snack', 'lunch'], ['Cena en casa', 'dinner'], ['Matin', 'breakfast'], ['Midi', 'lunch'], ['Soir', 'dinner'], ['En-cas', 'snacks']]) expect(mealKind(n), n).toBe(k)
    const zh = ['早餐', '午餐', '晚餐', '加餐', '宵夜'].map((name, i) => ({ id: `m${i}`, name }))
    expect(zh.map((s) => mapMeal(s.name, zh))).toEqual(['m0', 'm1', 'm2', 'm3', 'm4'])
    expect(mapMeal('Dinner', zh)).toBe('m2')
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

it('the training meals of the welcome have their icon in every language', () => {
  expect(mealIcon('pre_workout', "Avant l'entraînement")).toBe('dumbbell')
  expect(mealIcon('post_workout', '训练后')).toBe('dumbbell')
  expect(mealIcon('m-1', 'Abends')).not.toBe('dumbbell')
})
