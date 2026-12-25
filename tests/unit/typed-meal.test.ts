import { describe, expect, it } from 'vitest'
import { typedMeal } from '@/lib/describe'
import { isSlice, parseIngredientLine } from '@/lib/import/recipe'

describe('a search with an amount in it', () => {
  it('sees one food with its amount, and searches for the food', () => {
    expect(typedMeal('200 g rice', 'en')).toEqual({ parts: ['200 g rice'], search: 'rice' })
    expect(typedMeal('200g chicken breast', 'en')?.search).toBe('chicken breast')
    expect(typedMeal('2 dl Milch', 'de')?.search).toBe('Milch')
    expect(typedMeal('3 Scheiben Brot', 'de')?.search).toBe('Brot')
    expect(typedMeal('200克鸡胸肉', 'zh-Hans')?.search).toBe('鸡胸肉')
  })
  it('sees several foods in one sentence', () => {
    expect(typedMeal('2 Eier und ein Toast', 'de')?.parts).toEqual(['2 Eier', 'ein Toast'])
    expect(typedMeal('2 eggs, toast', 'en')?.parts).toEqual(['2 eggs', 'toast'])
  })
  it('a bare number stays in the search: it can be part of a name', () => {
    expect(typedMeal('2 eggs', 'en')?.search).toBe('2 eggs')
    expect(typedMeal('3 musketeers', 'en')?.search).toBe('3 musketeers')
  })
  it('leaves ordinary searches alone', () => {
    for (const q of ['rice', 'mac and cheese', 'bread, white', 'fish & chips', '2% milk', '3,5 % Milch', '7 up', '200 g', '2', 'Müesli', 'avocado', 'anchovies']) expect(typedMeal(q, 'en'), q).toBeNull()
  })
})

describe('slices and pieces', () => {
  it('are counted, not searched for', () => {
    for (const [line, food] of [['3 slices bread', 'bread'], ['3 slices of bread', 'bread'], ['2 Scheiben Brot', 'Brot'], ['deux tranches de pain', 'pain'], ['2 fette di pane', 'pane'], ['2 rebanadas de pan', 'pan'], ['2 fatias de pão', 'pão']])
      expect(parseIngredientLine(line), line).toMatchObject({ unit: null, food, slices: true })
    expect(parseIngredientLine('2 Stück Kuchen')).toMatchObject({ amount: 2, food: 'Kuchen' })
    expect(parseIngredientLine('2 Stück Kuchen').slices).toBeUndefined()
    expect(parseIngredientLine("3 tranches d'ananas")).toMatchObject({ food: 'ananas' })
  })
  it('a name that only starts alike stays whole', () => {
    expect(parseIngredientLine('sliced bread').food).toBe('bread')
    expect(parseIngredientLine('200 g fettuccine')).toMatchObject({ unit: 'g', food: 'fettuccine' })
    expect(parseIngredientLine('2 pieces')).toMatchObject({ food: 'pieces' })
  })
  it('know a portion that is a slice', () => {
    expect(['1 slice', '1 Scheibe (40 g)', 'tranche'].every(isSlice)).toBe(true)
    expect(['1 loaf', '1 egg', 'fettuccine'].some(isSlice)).toBe(false)
  })
})
