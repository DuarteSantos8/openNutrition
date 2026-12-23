import { describe, expect, it } from 'vitest'
import { fromForm, keepServings, macroKcal, rescale, switchBasis, toForm } from '@/lib/client/productForm'
import { sameServingIds } from '@/modules/foods/service'

const wine = { basisUnit: 'ml', nutrients: { energy: 83.4567, carbohydrate: 2.6123, protein: 0.07, fat: 0, sodium: 4.4, alcohol: 9.863, iron: 0.46, potassium: 127 } }
const o = { kj: false, basis: 'ml' as const }

describe('the product form', () => {
  it('gives back a product nobody touched exactly as it was, with what the form does not show', () => {
    expect(fromForm(toForm(wine.nutrients, o), { ...o, from: wine })).toEqual(wine.nutrients)
    const kj = { kj: true, basis: 'ml' as const }
    expect(fromForm(toForm(wine.nutrients, kj), { ...kj, from: wine })).toEqual(wine.nutrients)
  })
  it('changes only what was changed, and an emptied field is unknown', () => {
    const v = { ...toForm(wine.nutrients, o), carbohydrate: 5, salt: null }
    const { sodium: _s, ...rest } = wine.nutrients
    expect(fromForm(v, { ...o, from: wine })).toEqual({ ...rest, carbohydrate: 5 })
  })
  it('reads "% vol" for drinks, also when the numbers are for one glass', () => {
    expect(toForm(wine.nutrients, o).alcohol).toBe(12.5)
    expect(fromForm({ alcohol: 12 }, o).alcohol).toBeCloseTo(9.468)
    const glass = fromForm({ alcohol: 12, energy: 160 }, { ...o, serving: 200 })
    expect(glass.alcohol).toBeCloseTo(9.468)
    expect(glass.energy).toBe(80)
  })
  it('adds up the energy of the macros and the alcohol, for 100 ml and for a glass', () => {
    const v = { protein: 0, carbohydrate: 2.6, fat: 0, alcohol: 12.5 }
    expect(macroKcal(v, o)).toBe(79)
    expect(macroKcal({ ...v, carbohydrate: 5.2 }, { ...o, serving: 200 })).toBe(159)
    expect(macroKcal({ protein: 3, fat: 1 }, o)).toBeNull()
  })
  it('a switch between g and ml keeps the amount of alcohol', () => {
    const beer = { basisUnit: 'g', nutrients: { energy: 43, alcohol: 4 } }
    const g = { kj: false, basis: 'g' as const }
    const v = switchBasis(toForm(beer.nutrients, g), 'ml')
    expect(v.alcohol).toBe(5.1)
    // nobody typed a new number: the stored one stays, not its rounding
    expect(fromForm(v, { ...o, from: beer }).alcohol).toBe(4)
    expect(fromForm(switchBasis(v, 'g'), { ...g, from: beer }).alcohol).toBeCloseTo(4)
    expect(switchBasis({ alcohol: null, fat: 1 }, 'ml')).toEqual({ alcohol: null, fat: 1 })
  })
  it('a saved product shown per serving is the same product', () => {
    const v = rescale(toForm(wine.nutrients, o), 1.5, 'ml')
    expect(v.alcohol).toBe(12.5) // a share, the same in a glass
    expect(v.carbohydrate).toBeCloseTo(3.92)
    expect(fromForm(v, { ...o, serving: 150, from: wine })).toEqual(wine.nutrients)
  })
  it('keeps the other portions', () => {
    const from = { ...wine, servings: [{ id: 's1', label: 'glass', quantity: 200, unit: 'ml' }, { id: 's2', label: 'bottle', quantity: 750, unit: 'ml' }] }
    expect(keepServings({ label: 'glass', quantity: 150, unit: 'ml' }, from, 'ml')).toEqual([{ label: 'glass', quantity: 150, unit: 'ml' }, { label: 'bottle', quantity: 750, unit: 'ml' }])
    expect(keepServings(null, null, 'g')).toEqual([])
    // measured in g now, and no density to convert the bottle: it is read as g, like the first one
    expect(keepServings(null, from, 'g')).toEqual([{ label: 'bottle', quantity: 750, unit: 'g' }])
    expect(keepServings(null, { ...from, density: 0.99 }, 'g')[0].unit).toBe('ml')
  })
  it('a portion keeps its id when one before it goes', () => {
    const before = [{ id: 's1', label: 'glass', quantity: 200, unit: 'ml' as const }, { id: 's2', label: 'bottle', quantity: 750, unit: 'ml' as const }]
    const ids = (...next: [string, number][]) => sameServingIds(before, next.map(([label, quantity]) => ({ label, quantity, unit: 'ml' }))).map((s) => s.id)
    expect(ids(['bottle', 750])).toEqual(['s2'])
    expect(ids(['bottle', 700])).toEqual(['s2'])
    // renamed, or renamed and resized while it is the one the form shows
    expect(ids(['wine glass', 200], ['bottle', 750])).toEqual(['s1', 's2'])
    expect(ids(['wine glass', 150], ['bottle', 750])).toEqual(['s1', 's2'])
    expect(ids(['glass', 200], ['bottle', 750], ['can', 330])).toEqual(['s1', 's2', 's3'])
    // swapped names go with the names
    expect(ids(['bottle', 200], ['glass', 750])).toEqual(['s2', 's1'])
  })
})
