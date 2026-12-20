import { describe, expect, it } from 'vitest'
import { offScores } from '@/modules/sources/off'

describe('allergens from Open Food Facts', () => {
  it('keeps the 14 declared allergens in English ids, traces apart, unknown tags out', () => {
    expect(offScores({ allergens_tags: ['en:milk', 'en:gluten', 'en:milk', 'fr:truc'], traces_tags: ['en:nuts', 'en:milk'] })).toEqual({ allergens: ['milk', 'gluten'], traces: ['nuts'] })
    expect(offScores({ allergens_tags: [] })).toEqual({})
  })
})

describe('product names in other languages', () => {
  it('keeps each app language Open Food Facts has', async () => {
    const { normalizeOffProduct } = await import('@/modules/sources/off')
    const f = normalizeOffProduct({ code: '7610000000017', product_name: 'Vollmilch', product_name_de: 'Vollmilch', product_name_fr: 'Lait entier', product_name_it: ' ', nutriments: { 'energy-kcal_100g': 64 } })!
    expect(f.names).toEqual({ de: 'Vollmilch', fr: 'Lait entier' })
  })
})

describe('alcohol from Open Food Facts', () => {
  it('turns the strength in % vol into grams per 100 ml of a drink', async () => {
    const { normalizeOffProduct } = await import('@/modules/sources/off')
    const vodka = normalizeOffProduct({ code: '7312040017683', product_name: 'Vodka', quantity: '700ml', nutriments: { 'energy-kcal_100g': 221, alcohol: 40, alcohol_100g: 40, alcohol_serving: 40, alcohol_unit: '% vol', alcohol_value: 40 } })!
    expect(vodka.nutrients.alcohol).toBeCloseTo(31.56, 2)
    const beer = normalizeOffProduct({ code: '80838296', product_name: 'Birra', quantity: '66 cl', nutriments: { 'energy-kcal_100g': 39, alcohol_100g: 4.7, alcohol_unit: '% vol' } })!
    expect(beer.nutrients.alcohol).toBeCloseTo(3.71, 2)
  })
  it('leaves foods in grams, and products without a strength, alone', async () => {
    const { normalizeOffProduct } = await import('@/modules/sources/off')
    const cake = normalizeOffProduct({ code: '8001100072180', product_name: 'Pandoro', quantity: '800g', nutriments: { 'energy-kcal_100g': 394, alcohol_100g: 2, alcohol_unit: '% vol' } })!
    expect(cake.nutrients.alcohol).toBeUndefined()
    const water = normalizeOffProduct({ code: '1', product_name: 'Water', quantity: '1 l', nutriments: { 'energy-kcal_100g': 0 } })!
    expect(water.nutrients.alcohol).toBeUndefined()
  })
})

