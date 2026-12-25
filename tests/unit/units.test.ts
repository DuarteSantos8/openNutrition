import { describe, expect, it } from 'vitest'
import { countOf, defaultAmount, isPiece, portionFor, unitOptions, unitWord } from '@/components/units'
import type { NutritionBasis } from '@/lib/nutrients/calc'

const b = (o: Partial<NutritionBasis>): NutritionBasis => ({ basisUnit: 'g', nutrients: {}, ...o })

describe('defaultAmount (B7)', () => {
  it('starts at 100 g instead of a catalogue reference serving', () => {
    const wing = b({ servings: [{ id: 'p1', label: '1 reference serving', quantity: 114, unit: 'g' }] })
    expect(defaultAmount(wing, false)).toEqual({ amount: 100, unit: 'g' })
    expect(defaultAmount({ ...wing, defaultServingId: 'p1' }, false)).toEqual({ amount: 100, unit: 'g' })
  })
  it('ignores measured catalogue portions like "1 cup" too', () => {
    const rice = b({ servings: [{ id: 'p8812', label: '1 cup', quantity: 158, unit: 'g' }], defaultServingId: 'p8812' })
    expect(defaultAmount(rice, false)).toEqual({ amount: 100, unit: 'g' })
  })
  it('keeps a product label serving when the source marks it as default', () => {
    const bar = b({ servings: [{ id: 'label', label: '1 bar', quantity: 45, unit: 'g' }], defaultServingId: 'label' })
    expect(defaultAmount(bar, false)).toEqual({ amount: 1, unit: 'serving:label' })
  })
  it('uses ml and imperial where they apply', () => {
    expect(defaultAmount(b({ basisUnit: 'ml' }), false)).toEqual({ amount: 100, unit: 'ml' })
    expect(defaultAmount(b({}), true)).toEqual({ amount: 3.5, unit: 'oz' })
  })
  it('starts at one piece when the catalogue has a countable portion (Discord: eggs)', () => {
    const egg = b({ servings: [{ id: 'p193781', label: '1 egg whole without shell', quantity: 50.3, unit: 'g' }, { id: 'p312625', label: '1 reference serving', quantity: 50, unit: 'g' }], defaultServingId: 'p193781' })
    expect(defaultAmount(egg, false)).toEqual({ amount: 1, unit: 'serving:p193781' })
    const banana = b({ servings: [{ id: 'p267795', label: '1 Banana Peeled', quantity: 115, unit: 'g' }] })
    expect(defaultAmount(banana, true)).toEqual({ amount: 1, unit: 'serving:p267795' })
  })
  it('tells a piece from a measure', () => {
    for (const l of ['1 egg whole without shell', '1 Banana Peeled', '1 slice', '1 medium', '1 large egg']) expect(isPiece(l), l).toBe(true)
    for (const l of ['1 cup', '1 oz', '1 tablespoon', '1 reference serving', '1 cup sifted', '2 slices', '1 fl oz', '1 NLEA serving']) expect(isPiece(l), l).toBe(false)
  })
  it('a per-serving label without weight still starts at one serving', () => {
    const caps = b({ basisUnit: 'serving', servings: [{ id: 's', label: '2 capsules', quantity: 1, unit: 'serving' }] })
    expect(defaultAmount(caps, false)).toEqual({ amount: 1, unit: 'serving:s' })
  })
})

describe('portionFor (multi-add)', () => {
  const oats = b({ servings: [{ id: 'p1', label: '1 cup', quantity: 81, unit: 'g' }] })
  it('uses the last portion when it still fits the food', () => {
    expect(portionFor(oats, { amount: 60, unit: 'g' }, false)).toEqual({ amount: 60, unit: 'g' })
    expect(portionFor(oats, { amount: 2, unit: 'serving:p1' }, false)).toEqual({ amount: 2, unit: 'serving:p1' })
  })
  it('falls back to 100 g when there is none or it no longer fits', () => {
    expect(portionFor(oats, null, false)).toEqual({ amount: 100, unit: 'g' })
    expect(portionFor(oats, { amount: 1, unit: 'serving:gone' }, false)).toEqual({ amount: 100, unit: 'g' })
    expect(portionFor(oats, { amount: 250, unit: 'ml' }, false)).toEqual({ amount: 100, unit: 'g' })
  })
})

describe('portion words in the language of the person', () => {
  const t = (locale: string) => ((k: string) => (k === 'meta.locale' ? locale : k)) as Parameters<typeof unitWord>[1]
  it.each([['de', '1 Scheibe'], ['fr', '1 tranche'], ['it', '1 fetta'], ['es', '1 rebanada'], ['pt', '1 fatia'], ['vi', '1 lát'], ['zh-Hans', '1 片'], ['zh-Hant', '1 片'], ['en', '1 slice']])('%s', (locale, out) => {
    expect(unitWord('1 slice', t(locale))).toBe(out)
  })
  it('a translated word is not translated twice, and brand names stay', () => {
    expect(unitWord('1 softgel', t('fr'))).toBe('1 capsule molle')
    expect(unitWord('1 Barilla', t('es'))).toBe('1 Barilla')
  })
  it('spoons and cups in the unit list too', () => {
    const labels = unitOptions(b({ basisUnit: 'ml' }), t('it'), false).map((u) => u.label)
    expect(labels).toEqual(expect.arrayContaining(['ml', 'cucchiaio', 'cucchiaino', 'tazza']))
  })
})

it('says how many of a portion and what they weigh together', () => {
  expect(countOf('2', '1 egg', '101 g')).toBe('2 × egg (101 g)')
  expect(countOf('2', '1 1/2 cups', '180 g')).toBe('2 × 1 1/2 cups (180 g)')
  expect(countOf('2', '1 ½ cup')).toBe('2 × 1 ½ cup')
  expect(countOf('2', '1 bar (30 g)', '60 g')).toBe('2 × bar (60 g)')
  expect(countOf('3', '100 g')).toBe('3 × 100 g')
})
