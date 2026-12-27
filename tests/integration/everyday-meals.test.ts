// Lines that filled in a wrong food or amount without anyone noticing: dry for cooked, a squash for spaghetti,
// cayenne for penne, a leek for a portion.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { eq } from 'drizzle-orm'
import { foods } from '@/db/schema'
import { resetRateLimits } from '@/server/ratelimit'
import { matchLine } from '@/modules/foods/match'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

const FOODS: [string, number, { id: string; label: string; quantity: number; unit: string }[]?][] = [
  ['Pasta, cooked', 157, [{ id: 'cup', label: '1 cup, cooked', quantity: 140, unit: 'g' }]], ['Pasta, dry, enriched', 371], ['Pasta, whole grain, cooked', 148], ['Spaghetti squash, cooked', 49], ['Spaghetti, spinach, dry', 372], ['Spices, pepper, red or cayenne', 318],
  ['Rice, white, medium-grain, raw, enriched', 360], ['Rice, cooked, NFS', 129], ['Pudding, rice', 108], ['Stew, beef', 95], ['Cherries, raw', 63],
  ['Wine, red', 85, [{ id: 'glass', label: '1 glass', quantity: 148, unit: 'g' }]], ['Doughnut, jelly', 390, [{ id: 'one', label: '1 doughnut', quantity: 80, unit: 'g' }]], ['Sausage, Berliner, pork, beef', 230],
  ['Egg, whole, cooked, hard-boiled', 155, [{ id: 'large', label: '1 large', quantity: 50, unit: 'g' }]], ['Egg, whole, cooked, omelet', 154, [{ id: 'large', label: '1 large', quantity: 61, unit: 'g' }]], ['Beer', 43, [{ id: 'cup', label: '1 cup', quantity: 240, unit: 'g' }]],
  ['Pizza, cheese, from restaurant or fast food, thin crust', 266, [{ id: 'thin', label: '1 piece, NFS', quantity: 86, unit: 'g' }]], ['Pizza, cheese, from restaurant or fast food, NS as to type of crust', 266, [{ id: 'usual', label: '1 piece, NFS', quantity: 119, unit: 'g' }]],
  ['Soft drink, cola', 42, [{ id: 'can', label: '1 can (12 fl oz)', quantity: 372, unit: 'g' }, { id: 'ice', label: '1 fl oz (with ice)', quantity: 23, unit: 'g' }, { id: 'noice', label: '1 fl oz (no ice)', quantity: 31, unit: 'g' }]],
  ['Tea, iced, instant, black, unsweetened', 1], ['Tea, iced, instant, black, pre-sweetened with sugar', 30, [{ id: 'oz', label: '1 fl oz (no ice)', quantity: 31, unit: 'g' }]], ['Syrup, NFS', 265, [{ id: 'cup', label: '1 cup', quantity: 320, unit: 'g' }]], ['Pork, fresh, loin, sirloin, raw', 121],
  ['Butter, NFS', 743, [{ id: 'bcup', label: '1 cup', quantity: 224, unit: 'g' }, { id: 'btbsp', label: '1 tablespoon', quantity: 14, unit: 'g' }]], ['Almonds, NFS', 598, [{ id: 'acup', label: '1 cup', quantity: 141, unit: 'g' }]], ['Sugar, white', 401],
  ['Cheesecake, plain', 399, [{ id: 'ccup', label: '1 cup', quantity: 240, unit: 'g' }, { id: 'cpiece', label: '1 piece/slice, any size', quantity: 175, unit: 'g' }]], ['Bread, whole wheat', 254, [{ id: 'bslice', label: '1 medium or regular slice', quantity: 36, unit: 'g' }]],
  ['Coffee, brewed', 1, [{ id: 'cooz', label: '1 fl oz', quantity: 30, unit: 'g' }, { id: 'cocup', label: '1 cup (8 fl oz)', quantity: 240, unit: 'g' }]], ['Soft drink, cola, diet', 2, [{ id: 'dnoice', label: '1 fl oz (no ice)', quantity: 30, unit: 'g' }]], ['Tea, iced, brewed, green, unsweetened', 1, [{ id: 'gnoice', label: '1 fl oz (no ice)', quantity: 30, unit: 'g' }]],
  ['Soymilk, unsweetened', 33, [{ id: 'socup', label: '1 cup', quantity: 243, unit: 'g' }]], ['Mung beans, mature seeds, raw', 347, [{ id: 'mtbsp', label: '1 tbsp', quantity: 13, unit: 'g' }]],
  ['Pasta, fresh-refrigerated, plain, as purchased', 288], ['Fish, carp, raw', 127], ['Cheese, Swiss', 393],
  ['Leeks, (bulb and lower leaf-portion), raw', 61, [{ id: 'leek', label: '1 leek', quantity: 89, unit: 'g' }]],
  ['Fish, fish sticks, frozen, prepared', 277, [{ id: 'stick', label: '1 stick (4" x 1" x 1/2")', quantity: 57, unit: 'g' }]],
  ['Dumpling, no meat', 125, [{ id: 'dumpling', label: '1 dumpling', quantity: 25, unit: 'g' }]],
  ['Egg omelet or scrambled egg, with potatoes and/or onions, no added fat', 130, [{ id: 'egg', label: '1 egg', quantity: 80, unit: 'g' }]],
]
describe('lines of every day', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  let me = ''
  beforeAll(async () => {
    h = await freshDb()
    me = (await signUp()).id
    const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrientFlags: {}, density: null, defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
    await upsertFoods(h.db, FOODS.map(([name, energy, servings], i) => ({ ...base, source: 'usda', sourceId: `e${i}`, name, servings: servings ?? [], nutrients: { energy } })) as unknown as NormalizedFood[])
  }, 60_000)
  beforeEach(resetRateLimits)
  afterAll(() => h.close())

  it.each([
    // on a plate it is cooked, in a recipe dry
    ['200 g Spaghetti', 'de', true, 'Pasta, cooked', 200], ['200 g Spaghetti', 'de', false, 'Pasta, dry', 200], ['200 g Penne', 'de', true, 'Pasta, cooked', 200], ['400 g pâtes', 'fr', false, 'Pasta, dry', 400], ['320 g di spaghetti', 'it', false, 'Pasta, dry', 320], ['250 g Vollkornnudeln', 'de', true, 'Pasta, whole grain', 250],
    ['200 g Milchreis', 'de', false, 'Rice, white', 200], ['200 g Milchreis', 'de', true, 'Pudding, rice', 200],
    // a plate or a portion is not part of the name, and nobody knows what it weighs
    ['1 Portion Gulasch', 'de', true, 'Stew, beef', null], ['1 Teller Spaghetti', 'de', true, 'Pasta, cooked', null], ['une portion de riz', 'fr', true, 'Rice, cooked', null], ['a serving of rice', 'en', true, 'Rice, cooked', null], ['una ración de arroz', 'es', true, 'Rice, cooked', null],
    // one in the records is not the size people have
    ['5 Fischstäbchen', 'de', true, 'Fish, fish sticks', null], ['2 Knödel', 'de', true, 'Dumpling', null], ['1 tortilla española', 'es', true, 'Egg omelet', null], ['3 fish sticks', 'en', true, 'Fish, fish sticks', 3],
    ['un verre de vin rouge', 'fr', true, 'Wine, red', 1], ['1 Berliner', 'de', true, 'Doughnut', 1], ['1 Ei gekocht', 'de', true, 'Egg, whole, cooked, hard', 1], ['a pint of beer', 'en', true, 'Beer', 480],
    // nobody said thin crust
    ['1 Stück Pizza', 'de', true, 'Pizza, cheese, from restaurant or fast food, NS', 1], ['2 slices of pizza', 'en', true, 'Pizza, cheese, from restaurant or fast food, NS', 2],
    // the line says how it is
    ['250 g Nudeln, gekocht', 'de', false, 'Pasta, cooked', 250], ['8 oz pasta, cooked and drained', 'en', false, 'Pasta, cooked', 8], ['200 g ungekochte Nudeln', 'de', false, 'Pasta, dry', 200], ['500 g frische Tagliatelle', 'de', false, 'Pasta, fresh', 500], ['200 g pasta, with fresh basil', 'en', false, 'Pasta, dry', 200],
    // what a drink weighs is written as an ounce without ice
    ['3 dl Eistee', 'de', true, 'Tea, iced, instant, black, pre-sweetened', 314], ['2 EL Sirup', 'de', false, 'Syrup, NFS', 40],
    ['330 ml Cola', 'de', true, 'Soft drink, cola', 346], ['5 dl cola', 'en', true, 'Soft drink, cola', 524], ['200 g 米飯', 'zh-Hant', true, 'Rice, cooked', 200],
    // how to cook it, or that it is not, or that something else in the line is
    ['8 oz spaghetti, cooked according to package directions', 'en', false, 'Pasta, dry', 8], ['250 g Nudeln, nicht gekocht', 'de', false, 'Pasta, dry', 250], ['250 g Nudeln, bissfest gekocht', 'de', false, 'Pasta, dry', 250], ['200 g pasta non cotta', 'it', false, 'Pasta, dry', 200],
    ['250 g pasta, 1 cup cooked chicken', 'en', false, 'Pasta, dry', 250], ['200 g dry pasta, cooked', 'en', false, 'Pasta, dry', 200], ['200 g pasta, fresh basil', 'en', false, 'Pasta, dry', 200], ['500 g tagliatelle, fresh', 'en', false, 'Pasta, fresh', 500],
    // the other weight in brackets, a number behind the word, and a second word for what was done to it
    ['8 oz pasta, cooked (about 4 cups)', 'en', false, 'Pasta, cooked', 8], ['300 g cooked pasta (4 ounces dry)', 'en', false, 'Pasta, cooked', 300], ['250 g Nudeln, abgegossen und gekocht', 'de', false, 'Pasta, cooked', 250], ['12 oz cooked spaghetti, al dente', 'en', false, 'Pasta, cooked', 12],
    ['300 g Nudeln (nicht gekocht)', 'de', false, 'Pasta, dry', 300], ['200 g Reis, gekocht', 'de', false, 'Rice, cooked', 200], ['80 g di pasta cruda', 'it', true, 'Pasta, dry', 80], ['100 g Reis, nicht gekocht', 'de', true, 'Rice, white', 100],
    // half of a loaf is no half slice, and a bag holds nobody knows how much
    ['ein halbes Brot', 'de', true, 'Bread', null], ['half a loaf of bread', 'en', true, 'Bread', null], ['half a slice of bread', 'en', true, 'Bread', 0.5],
    // "no sugar" is not what the food is found by
    ['300毫升无糖可乐', 'zh', true, 'Soft drink, cola, diet', 304], ['300毫升无糖豆浆', 'zh', true, 'Soymilk', 308], ['un café sin azúcar', 'es', true, 'Coffee', 1], ['50 cl de thé glacé', 'fr', true, 'Tea, iced, instant, black, pre-sweetened', 524],
    ['ein halbes Pfund Butter', 'de', false, 'Butter', 250], ['一碗绿豆', 'zh', true, 'Mung beans', null],
    ['200 g Karpfen', 'de', false, 'Fish, carp', 200], ["50 g d'emmental râpé", 'fr', false, 'Cheese, Swiss', 50], ['1 pint of ale', 'en', true, 'Beer', 480],
  ] as const)('%s (%s, plate: %s)', async (line, locale, plate, name, amount) => {
    const m = await matchLine(h.db, me, line, { locale, plate })
    expect(m.food?.name.slice(0, name.length)).toBe(name)
    expect(m.amount).toBe(amount)
  })
  it.each([['2 EL Kirsch', 'de'], ['2 dl Sirup', 'de'], ['1 Glas Sirup', 'de'], ['un verre de sirop', 'fr'], ['1 portion', 'en'], ['1 plate', 'en']])('%s (%s) is no food we know', async (line, locale) => {
    expect(await matchLine(h.db, me, line, { locale, plate: true })).toMatchObject({ food: null, amount: null })
  })
  it('a plate or a portion begins with a cup for each, a handful with 30 g, and both stay assumed', async () => {
    const plate = { locale: 'de', plate: true }
    expect(await matchLine(h.db, me, '2 Teller Spaghetti', plate)).toMatchObject({ amount: null, assume: { amount: 2, unit: expect.stringMatching(/^serving:/) } })
    expect(await matchLine(h.db, me, '1 Handvoll Käse', plate)).toMatchObject({ amount: null, assume: { amount: 30, unit: 'g' } })
    expect(await matchLine(h.db, me, '200 g Spaghetti', plate)).not.toHaveProperty('assume')
  })
  it.each([['2 Portionen Butter', { amount: 2, unit: 'g', kcal: 208 }], ['1 Portion Mandeln', { amount: 30, unit: 'g', kcal: 179 }], ['1 Portion Käsekuchen', { amount: 1, unit: 'g', kcal: 698 }]] as const)('%s is no cup of it', async (line, want) => {
    const m = await matchLine(h.db, me, line, { locale: 'de', plate: true })
    const s = m.food!.servings.find((x) => m.assume!.unit === `serving:${x.id}`)
    expect(m.assume!.amount).toBe(want.amount)
    expect(Math.round(((s ? s.quantity : 1) * m.assume!.amount * m.food!.nutrients.energy!) / 100)).toBe(want.kcal)
  })
  const mineIs = async (name: string, energy: number) => (await h.db.insert(foods).values({ source: 'custom', sourceId: `own-${name}`, createdBy: me, name, searchText: name.toLowerCase(), basisUnit: 'g', nutrients: { energy }, license: 'own', attribution: 'me' } as never).returning())[0].id
  it.each([['200 g Reis', true, 'Poulet mit Reis', 'Rice, cooked'], ['100 g Zucker', true, 'Müesli ohne Zucker', 'Sugar'], ['50 g Butter', true, 'Brot & Butter', 'Butter, NFS'], ['50 g Butter', true, 'Brot, Butter', 'Butter, NFS'], ['200 g Reis', true, 'Reis mit Poulet', 'Rice, cooked'], ['250 g Nudeln', false, 'Poulet Nudeln', 'Pasta, dry']] as const)('%s (plate: %s) is not the own dish "%s"', async (line, plate, dish, name) => {
    const id = await mineIs(dish, 222)
    expect((await matchLine(h.db, me, line, { locale: 'de', plate })).food?.name.slice(0, name.length)).toBe(name)
    await h.db.delete(foods).where(eq(foods.id, id))
  })
  it('a spoon of the own butter weighs what a spoon of butter does', async () => {
    const id = await mineIs('Butter', 740)
    expect(await matchLine(h.db, me, '2 EL Butter', { locale: 'de' })).toMatchObject({ food: { id }, amount: 28, unit: 'g' })
    await h.db.delete(foods).where(eq(foods.id, id))
  })
  it.each([['200 g Penne', false], ['200 g Penne', true], ['2 EL Kirsch', true]] as const)('%s (plate: %s) is the food the person made', async (line, plate) => {
    const name = line.split(' ').at(-1)!
    const [mine] = await h.db.insert(foods).values({ source: 'custom', sourceId: `mine-${name}-${plate}`, createdBy: me, name, searchText: name.toLowerCase(), basisUnit: 'g', nutrients: { energy: 222 }, license: 'own', attribution: 'me' } as never).returning()
    expect((await matchLine(h.db, me, line, { locale: 'de', plate })).food?.id).toBe(mine.id)
    await h.db.delete(foods).where(eq(foods.id, mine.id))
  })
})
