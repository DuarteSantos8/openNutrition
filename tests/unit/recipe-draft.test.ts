import { describe, expect, it } from 'vitest'
import { ingredientFromEntry } from '@/lib/recipe-draft'
import type { Entry } from '@/lib/client/types'

const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'e1', date: '2026-12-07', mealSlot: 'lunch', foodId: 'f1', recipeId: null, sourceKind: 'search', name: 'Pasta', brand: null,
  amount: 130, unit: 'g', equivalentQuantity: 130, equivalentUnit: 'g', nutrients: { energy: 460 }, nutrientFlags: {},
  snapshot: { foodId: 'f1', source: 'user', name: 'Pasta', brand: null, basisUnit: 'g', nutrients: { energy: 354 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null },
  estimated: false, note: null, ...over,
})

describe('an ingredient from a diary entry', () => {
  it('keeps the food and the amount eaten', () => {
    expect(ingredientFromEntry(entry())).toMatchObject({ foodId: 'f1', name: 'Pasta', amount: 130, unit: 'g', basis: { basisUnit: 'g', nutrients: { energy: 354 } } })
  })
  it('turns a portion into its grams, since a recipe does not know the person’s own portions', () => {
    expect(ingredientFromEntry(entry({ unit: 'serving:p1', amount: 2, equivalentQuantity: 64 }))).toMatchObject({ amount: 64, unit: 'g' })
  })
  it('keeps a portion that has no weight', () => {
    expect(ingredientFromEntry(entry({ unit: 'serving:s1', amount: 2, equivalentQuantity: null, equivalentUnit: null }))).toMatchObject({ amount: 2, unit: 'serving:s1' })
  })
  it('turns kilos, ounces and a person’s own portion into grams', () => {
    expect(ingredientFromEntry(entry({ unit: 'kg', amount: 0.2 }))).toMatchObject({ amount: 200, unit: 'g' })
    expect(ingredientFromEntry(entry({ unit: 'oz', amount: 2 }))).toMatchObject({ amount: 56.7, unit: 'g' })
    const snapshot = { ...entry().snapshot, servings: [{ id: 'u-scoop', label: 'my scoop', quantity: 32, unit: 'g' as const }] }
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:u-scoop', amount: 2 }))).toMatchObject({ amount: 64, unit: 'g', basis: { servings: [] } })
  })
  it('keeps millilitres for what is measured by volume', () => {
    const snapshot = { ...entry().snapshot, basisUnit: 'ml' as const, servings: [{ id: 's1', label: 'glass', quantity: 200, unit: 'ml' as const }] }
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:s1', amount: 2 }))).toMatchObject({ amount: 400, unit: 'ml' })
  })
  it('weighs a food counted in portions by its own portion that states a weight', () => {
    const snapshot = { ...entry().snapshot, basisUnit: 'serving' as const, servings: [{ id: 'box', label: 'by weight', quantity: 50, unit: 'g' as const }, { id: 's1', label: 'bar', quantity: 1, unit: 'serving' as const }, { id: 'u-half', label: 'half a box', quantity: 100, unit: 'g' as const }], defaultServingId: 's1' }
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:s1', amount: 2 }))).toMatchObject({ amount: 100, unit: 'g' })
    // two of the person's 100 g portions are four servings of 50 g
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:u-half', amount: 2 }))).toMatchObject({ amount: 200, unit: 'g' })
  })
  it('stays in portions only when the food states no weight at all, and never rounds to nothing', () => {
    const snapshot = { ...entry().snapshot, basisUnit: 'serving' as const, servings: [{ id: 's1', label: 'bar', quantity: 1, unit: 'serving' as const }], defaultServingId: 's1' }
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:s1', amount: 2 }))).toMatchObject({ amount: 2, unit: 'serving:s1' })
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:s1', amount: 0.0002 }))!.amount).toBeGreaterThan(0)
  })
  it('does not round a tiny amount into a different one', () => {
    const snapshot = { ...entry().snapshot, servings: [{ id: 's1', label: 'pinch', quantity: 0.6, unit: 'g' as const }] }
    expect(ingredientFromEntry(entry({ snapshot, unit: 'serving:s1', amount: 0.01 }))).toMatchObject({ amount: 0.006, unit: 'g' })
  })
  it('is nothing without a food behind it', () => {
    for (const over of [{ foodId: null }, { recipeId: 'r1' }, { pending: true }, { unit: 'serving:entry' }]) expect(ingredientFromEntry(entry(over))).toBeNull()
  })
})
