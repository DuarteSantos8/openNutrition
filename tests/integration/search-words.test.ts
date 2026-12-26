// What people really type: the other number of a word, British words, two typos in a name, how it was cooked
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
import { matchLine } from '@/modules/foods/match'
import { resetRateLimits } from '@/server/ratelimit'
import { eq } from 'drizzle-orm'
import { diaryEntries, foods } from '@/db/schema'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let id: string
const NAMES = [
  'Peanuts, raw', 'Peanut butter, smooth style', 'Milk, reduced fat, fluid, 2% milkfat', 'Hot chocolate, made with 2% milk', 'Shrimp, raw', 'Fried eggplant', 'Egg, whole, cooked, fried',
  'Mushrooms, white, raw', 'Watermelon, raw', 'Fast foods, beef sandwich, plain', 'Strawberries, raw', 'Pâté de foie, canned', 'Potato, raw', 'Apple, raw', 'Pasta, cooked',
  'Oats, whole grain, rolled', 'Oat milk, plain', 'Flour, oat, whole grain', 'Cheese, oaxaca, solid', 'Chicken, drumstick, meat only, cooked, braised', 'Tuna, meat only',
  'Syrup, maple', 'Beef, cured, breakfast strips', 'Tomto crackers',
  'Pan Dulce, no topping', 'Bread, whole wheat', 'Rice, black, unenriched, raw', 'Rice, white, long grain, raw',
]
beforeAll(async () => {
  h = await freshDb()
  id = (await signUp('words')).id
  const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  await upsertFoods(h.db, NAMES.map((name, i) => ({ ...base, source: 'usda', sourceId: `w${i}`, name })) as NormalizedFood[])
})
afterAll(() => h.close())

const first = async (q: string, locale: string) => (await searchFoods(h.db, id, searchSchema.parse({ q }), locale)).items[0]?.name

describe('the everyday words of a kitchen, in every language', () => {
  const KITCHEN = [
    'Yogurt, plain, whole milk', 'Snacks, granola bar, NATURE VALLEY, with yogurt coating', 'Cereals, whole wheat hot natural cereal, dry', 'Beans, snap, green, raw', 'Kidney beans, NFS',
    'Potatoes, flesh and skin, raw', 'Potato, hash brown, from fresh', 'Potato, french fries, from fresh, baked', 'Potatoes, mashed, home-prepared, whole milk added', 'Apples, raw, with skin', 'Applesauce, regular', 'Jam', 'Jam or jelly, NFS',
    'Ham, prosciutto', 'Peppers, serrano, raw', 'Peppers, sweet, red, raw', 'Pepper, banana, raw', 'Cheese, Parmesan, hard', 'Parmesan cheese topping, fat free', 'Veal parmigiana', 'Cream, fluid, heavy whipping', 'Cream cheese, regular, plain',
    'Zucchini, pickled', 'Squash, zucchini, baby, raw', 'Sweet potato leaves, raw', 'Sweet potato, raw, unprepared', 'Cassava, raw', 'Pudding, tapioca, made from dry mix', 'Cornsalad, raw', 'Pickles, NFS', 'Cream, sour, cultured',
    'Chocolate milk, whole', 'Chocolate candy', 'Chocolate, dark, 70-85% cacao solids', 'Candies, milk chocolate', 'Mozzarella cheese, tomato, and basil, with oil', 'Cheese, mozzarella, whole milk', 'Cheese, white, queso blanco', 'Cottage cheese, full fat',
    'Spices, coriander seed', 'Cilantro, raw', 'Milk, fat free (skim)', 'Yogurt, plain, skim milk', 'Milk, whole', 'Yogurt, whole milk, plain', 'Beans, black, mature seeds, raw', 'Beans, white, mature seeds, raw', 'Black beans and white rice', 'Potatoes, boiled, cooked in skin, skin, with salt', 'Potatoes, boiled, cooked in skin, flesh, with salt',
    'Sugar-apples, (sweetsop), raw', 'Sugar, white, granulated or lump', 'Tea, herbal, brewed, Hohoysi', 'Tea, hot, leaf, black', 'Snacks, rice cracker brown rice, plain', 'Rice, brown, long grain, unenriched, raw',
    'Beans, black, mature seeds, cooked, boiled, with salt', 'Mustard', 'Mustard greens, raw', 'Pears, raw', 'Spices, pepper, black', 'Potatoes, baked, flesh and skin, without salt', 'Yogurt, Greek, plain, whole milk',
  ]
  let k: Awaited<ReturnType<typeof freshDb>>
  let me: string
  beforeAll(async () => {
    k = await freshDb()
    me = (await signUp('kitchen')).id
    const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
    await upsertFoods(k.db, KITCHEN.map((name, i) => ({ ...base, source: 'usda', sourceId: `k${i}`, name })) as NormalizedFood[])
  })
  afterAll(() => k.close())
  it.each([
    ['Joghurt nature', 'de', 'Yogurt, plain'], ['yaourt nature', 'fr', 'Yogurt, plain'], ['yogurt bianco', 'it', 'Yogurt, plain'], ['yogur natural', 'es', 'Yogurt, plain'], ['iogurte natural', 'pt', 'Yogurt, plain'],
    ['pommes de terre', 'fr', 'Potatoes, flesh'], ['patata', 'es', 'Potatoes, flesh'], ['batata', 'pt', 'Potatoes, flesh'], ['Kartoffel', 'de', 'Potatoes, flesh'], ['potato', 'en', 'Potatoes, flesh'],
    ['Pommes', 'de', 'Potato, french fries'], ['pommes', 'fr', 'Apples, raw'], ['pommes frites', 'fr', 'Potato, french fries'], ['Kartoffelstock', 'de', 'Potatoes, mashed'],
    ['haricots verts', 'fr', 'Beans, snap'], ['fagioli', 'it', 'Beans, '], ['compote', 'fr', 'Applesauce'], ['jamón serrano', 'es', 'Ham, prosciutto'], ['prosciutto crudo', 'it', 'Ham, prosciutto'],
    ['parmigiano', 'it', 'Cheese, Parmesan'], ['parmesan', 'en', 'Cheese, Parmesan'], ['Peperoni', 'de', 'Peppers, sweet'], ['Rahm', 'de', 'Cream, fluid'], ['crème fraîche', 'fr', 'Cream, sour'],
    ['Zucchetti', 'de', 'Squash, zucchini'], ['Süsskartoffel', 'de', 'Sweet potato, raw'], ['batata doce', 'pt', 'Sweet potato, raw'], ['mandioca', 'pt', 'Cassava'], ['Nüsslisalat', 'de', 'Cornsalad'], ['cornichons', 'fr', 'Pickles'],
    ['chocolate', 'en', 'Chocolate candy'], ['chocolate milk', 'en', 'Chocolate milk'], ['dunkle Schokolade', 'de', 'Chocolate, dark'], ['chocolat au lait', 'fr', 'Candies, milk'], ['mozzarella', 'en', 'Cheese, mozzarella'], ['fromage blanc', 'fr', 'Cottage cheese'],
    ['Koriander', 'de', 'Cilantro'], ['lait écrémé', 'fr', 'Milk, fat free'], ['skim milk', 'en', 'Milk, fat free'], ['whole milk', 'en', 'Milk, whole'], ['feijão', 'pt', 'Beans, black'], ['feijão branco', 'pt', 'Beans, white'],
    ['boiled potato', 'en', 'Potatoes, boiled, cooked in skin, flesh'], ['Senf', 'de', 'Mustard'], ['poivre', 'fr', 'Spices, pepper'], ['batata', 'es', 'Sweet potato, raw'],
    ['sugar', 'en', 'Sugar, white'], ['Tee', 'de', 'Tea, hot'], ['Schwarztee', 'de', 'Tea, hot'], ['brown rice', 'en', 'Rice, brown'], ['skimmed milk', 'en', 'Milk, fat free'], ['巧克力牛奶', 'zh-Hans', 'Chocolate milk'], ['schwarzer Pfeffer', 'de', 'Spices, pepper'], ['tè nero', 'it', 'Tea, hot'],
    // a known name with another word around it
    ['pommes de terre au four', 'fr', 'Potatoes, baked'], ['yogur griego natural', 'es', 'Yogurt, Greek, plain'],
  ])('%s (%s) finds %s', async (q, locale, name) => {
    expect((await searchFoods(k.db, me, searchSchema.parse({ q }), locale)).items[0]?.name.slice(0, name.length)).toBe(name)
  })
})

describe('described meals and eaten foods', { timeout: 30_000 }, () => {
beforeEach(resetRateLimits)
it.each([
  ['150 g feijão', 'pt', 'Beans, black, mature seeds, cooked'],
  ['150 g frijoles negros', 'es', 'Beans, black, mature seeds, cooked'],
  ['150 g feijão cru', 'pt', 'Beans, black, mature seeds, raw'],
])('on a plate %s (%s) is %s', async (line, locale, name) => {
  const k = await freshDb()
  const me = (await signUp('plate' + line.length + locale)).id
  const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  await upsertFoods(k.db, ['Beans, black, mature seeds, raw', 'Beans, black, mature seeds, cooked, boiled, with salt', 'Beans, snap, green, raw', 'Beef, steak, cooked'].map((n, i) => ({ ...base, source: 'usda', sourceId: `p${i}`, name: n })) as NormalizedFood[])
  expect((await matchLine(k.db, me, line, { plate: true, locale })).food?.name.slice(0, name.length)).toBe(name)
  await k.close()
})

// kcal as the catalogue has them: every food here has 100 per 100 g, so the grams are what is counted
it('a counted food is that many pieces, never cups', async () => {
  const k = await freshDb()
  const me = (await signUp('count')).id
  const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  const of = (m: Record<string, number>) => Object.entries(m).map(([label, quantity], n) => ({ id: `s${n}`, label, quantity, unit: 'g' }))
  const FOODS: [string, Record<string, number>][] = [
    ['Egg, whole, raw, fresh', { '1 cup (4.86 large eggs)': 243, '1 medium': 44, '1 extra large': 56, '1 small': 38, '1 jumbo': 63, '1 large': 50 }],
    ['Grapes, raw', { '1 cup': 150, '1 grape': 7 }],
    ['Carrots, raw', { '1 cup grated': 110, '1 slice': 3, '1 strip medium': 4, '1 small (5-1/2" long)': 50, '1 medium': 61, '1 large': 72 }],
    ['Salmon, raw', { '1 cup': 135, '1 oz': 28 }],
    ['Coffee, brewed', { '1 fl oz': 30, '1 small': 360, '1 large': 600, '1 cup (8 fl oz)': 240 }],
    ['Bread, white', { '1 slice, crust not eaten': 13, '1 large or thick slice': 43, '1 medium or regular slice': 28 }],
  ]
  await upsertFoods(k.db, FOODS.map(([name, m], i) => ({ ...base, servings: of(m), source: 'usda', sourceId: `c${i}`, name })) as NormalizedFood[])
  const grams = async (line: string, locale = 'en') => {
    const r = await matchLine(k.db, me, line, { plate: true, locale })
    const s = r.food?.servings.find((x) => `serving:${x.id}` === r.unit)
    return r.amount === null ? null : Math.round(r.amount * (s?.quantity ?? 1))
  }
  expect(await grams('2 Eier', 'de')).toBe(100)
  expect(await grams('2 small eggs')).toBe(76)
  expect(await grams('10 grapes')).toBe(70)
  expect(await grams('2 carrots')).toBe(122)
  expect(await grams('2 grosse Karotten', 'de')).toBe(144)
  expect(await grams('1 coffee')).toBe(240)
  expect(await grams('2 slices of bread')).toBe(56)
  expect(await grams('1 large coffee')).toBe(600)
  expect(await grams('1 kleiner Kaffee', 'de')).toBe(360)
  expect(await grams('a dozen eggs')).toBe(600)
  // it has no piece: the person says how much
  expect(await grams('1 salmon')).toBe(null)
  await k.close()
})

it('what someone eats stays first, also when the words are a known name', async () => {
  const k = await freshDb()
  const me = (await signUp('eats')).id
  const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  await upsertFoods(k.db, ['Yogurt, plain, whole milk', 'Joghurt, nature', 'Yaourt brassé nature'].map((name, i) => ({ ...base, source: 'usda', sourceId: `e${i}`, name })) as NormalizedFood[])
  const top = async (q: string, locale: string) => (await searchFoods(k.db, me, searchSchema.parse({ q }), locale)).items
  const own = (await top('yaourt nature', 'fr')).find((f) => f.name === 'Yaourt brassé nature')!
  await k.db.insert(diaryEntries).values({ userId: me, date: new Date().toISOString().slice(0, 10), mealSlot: 'lunch', foodId: own.id, sourceKind: 'search', nutrientFlags: {}, snapshot: {}, name: own.name, amount: 100, unit: 'g', nutrients: { energy: 100 } } as never)
  expect((await top('yaourt nature', 'fr'))[0].name).toBe('Yaourt brassé nature')
  // never eaten, but called just that
  expect((await top('Joghurt nature', 'de')).map((f) => f.name)).toContain('Joghurt, nature')
  await k.close()
})
})

describe('food search, the words people type', () => {
  it.each([
    ['peanut buter', 'en', 'Peanut butter, smooth style'],
    // one letter off, although "aple" is in "maple" and "cured, breakfast" is like "bred"
    ['aple', 'en', 'Apple, raw'],
    ['bred', 'en', 'Bread, whole wheat'],
    // something here is called just that
    ['tomto', 'en', 'Tomto crackers'],
    ['2% milk', 'en', 'Milk, reduced fat, fluid, 2% milkfat'],
    ['prawns', 'en', 'Shrimp, raw'],
    ['fried egg', 'en', 'Egg, whole, cooked, fried'],
    ['champignon', 'fr', 'Mushrooms, white, raw'],
    ['fraise', 'fr', 'Strawberries, raw'],
    ['sandía', 'es', 'Watermelon, raw'],
    ['melancias', 'pt', 'Watermelon, raw'],
    ['pomme de terre', 'fr', 'Potato, raw'],
    ['pomme', 'fr', 'Apple, raw'],
    // one word means the food itself, not a dish that begins with it; two words are its name
    ['pan', 'es', 'Bread, whole wheat'],
    ['pan dulce', 'es', 'Pan Dulce, no topping'],
    ['riso', 'it', 'Rice, white, long grain, raw'],
    // English keeps its own words: pâté is not French pasta
    ['pate', 'en', 'Pâté de foie, canned'],
    ['pâté', 'fr', 'Pâté de foie, canned'],
  ])('%s (%s) finds %s', async (q, locale, name) => {
    expect(await first(q, locale)).toBe(name)
  })
  it('a short word brings what has it, no look-alikes', async () => {
    const all = async (q: string, page = 1, pageSize = 25) => (await searchFoods(h.db, id, searchSchema.parse({ q, page, pageSize }), 'en')).items.map((f) => f.name).sort()
    expect(await all('oat')).toEqual(['Flour, oat, whole grain', 'Oat milk, plain', 'Oats, whole grain, rolled'])
    expect(await all('oat', 2, 2)).toHaveLength(1)
    expect(await all('oat', 3, 2)).toEqual([])
    // too few that really have it: a slip still finds the word that was meant
    expect(await all('tua')).toContain('Tuna, meat only')
  })
})

describe('recipe lines', () => {
  let r: Awaited<ReturnType<typeof freshDb>>
  let me: string
  beforeAll(async () => {
    r = await freshDb()
    me = (await signUp('recipes')).id
    const g = (label: string, quantity: number) => ({ id: label, label, quantity, unit: 'g' as const })
    const FOODS: [string, number | null, ReturnType<typeof g>[]][] = [
      ['Oil, olive, extra light', null, []], ['Olive oil', 900, [g('1 cup', 224), g('1 tablespoon', 14)]], ['Mayonnaise, reduced fat, with olive oil', 361, [g('1 tbsp', 15)]],
      ['Milk, whole', 61, [g('1 cup', 244), g('1 fl oz', 30.5)]], ['Cream, fluid, heavy whipping', 340, [g('1 cup, whipped', 120), g('1 cup, fluid (yields 2 cups whipped)', 238)]],
      ['Flour, wheat, all-purpose, enriched, bleached', 366, [g('1 reference serving', 30)]], ['Wheat flour, white, all-purpose, enriched, bleached', 364, [g('1 cup', 125)]], ['Buckwheat flour, whole-groat', 335, [g('1 cup', 120)]],
      ['Soup, chicken broth or bouillon, dry', 267, [g('1 cube', 5), g('1 cup', 96)]], ['Salt, table', 0, [g('1 tsp', 6)]], ['Pork, cured, salt pork, raw', 748, []], ['Turkey breast, low salt, luncheon meat', 109, []],
      ['Chickpeas, dry', 378, [g('1 cup', 200)]], ['Chickpeas, from canned, fat added', 160, [g('1 cup', 165)]], ['Chickpeas, from canned, no added fat', 139, [g('1 cup', 165)]], ['Lentils, dry', 352, [g('1 cup', 192)]],
      ['Celery, raw', 14, [g('1 stalk, large (11"-12" long)', 64), g('1 stalk, medium (7-1/2" - 8" long)', 40), g('1 strip (4" long)', 4)]], ['Game meat, muskrat, raw', 162, []], ['Spices, nutmeg, ground', 525, [g('1 tsp', 2.2)]],
    ]
    const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
    await upsertFoods(r.db, FOODS.map(([name, energy, servings], i) => ({ ...base, source: 'usda', sourceId: `r${i}`, name, servings, nutrients: energy === null ? { fat: 92.9 } : { energy } })) as unknown as NormalizedFood[])
  })
  beforeEach(resetRateLimits)
  afterAll(() => r.close())
  it('a food that does not know its calories never stands first', async () => {
    for (const [q, loc] of [['Olivenöl', 'de'], ["huile d'olive", 'fr'], ['olive oil', 'en']] as const) expect((await searchFoods(r.db, me, searchSchema.parse({ q }), loc)).items[0]?.name, q).toBe('Olive oil')
  })
  it.each([
    ['150 ml Milch', 'de', 'Milk, whole', 155], ['3 EL Olivenöl', 'de', 'Olive oil', 42], ['2 dl Rahm', 'de', 'Cream, fluid', 201], ['2 cucchiai di farina', 'it', 'Wheat flour', 16],
    ['1 Prise Salz', 'de', 'Salt, table', 0.38], ['1 Msp. Muskat', 'de', 'Spices, nutmeg', 0.14],
  ])('%s (%s) is %s, weighed by its own cup', async (line, locale, name, grams) => {
    const m = await matchLine(r.db, me, line, { locale })
    expect(m.food?.name.startsWith(name), m.food?.name).toBe(true)
    expect(m.unit).toBe('g')
    expect(m.amount).toBeCloseTo(grams, 1)
  })
  it('half a litre of broth is not half a litre of the powder', async () => {
    expect(await matchLine(r.db, me, '5 dl Bouillon', { locale: 'de' })).toMatchObject({ amount: null })
  })
  it('a tin holds cooked chickpeas, not dry ones, and asks where the catalogue has no tinned ones', async () => {
    expect(await matchLine(r.db, me, '1 Dose (400 g) Kichererbsen', { locale: 'de' })).toMatchObject({ amount: 400, unit: 'g', food: { name: 'Chickpeas, from canned, no added fat' } })
    expect(await matchLine(r.db, me, '1 can (400 g) lentils', { locale: 'en' })).toMatchObject({ amount: null })
  })
  it('counts the stalks of celery', async () => {
    expect(await matchLine(r.db, me, '3 stalks celery', { locale: 'en' })).toMatchObject({ amount: 3, unit: expect.stringContaining('medium') })
  })
})

describe('a dish or a drink by its everyday word', () => {
  let r: Awaited<ReturnType<typeof freshDb>>
  let me: string
  const base = { brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 100 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0', attribution: 'USDA', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  beforeAll(async () => {
    r = await freshDb()
    me = (await signUp('dishes')).id
    const names = ['Vodka and lemonade', 'Lemonade, fruit juice drink', 'Steak tartare', 'Beef, steak, NFS', 'Cookie, batter or dough, raw', 'Cookie, NFS', 'Peanut butter, vitamin and mineral fortified', 'Water, carbonated, plain', 'Water, bottled, plain',
      'Cereal or granola bar (Nature Valley)', 'Cereal, granola', 'Carrots, raw, salad', 'Mixed salad greens, raw', 'Potato, home fries, from fresh', 'Potato, french fries, NFS', 'Milk, whole', 'Milk, NFS', 'Potatoes, flesh and skin, raw', 'Potato, mashed, from fresh, NFS', 'Noodles, egg, enriched, cooked', 'Oil, oat', 'Oil or table fat, NFS', 'Potato salad, home-prepared', 'Soup, tomato', 'Soup, lentil', 'Turkey, breast, meat only, raw', 'Cake, chocolate', 'Lettuce, raw', 'Tomatoes, red, raw', 'Fish, salmon, raw', 'Beef, tenderloin steak, raw', 'Candy, gummy', 'Beans, great northern, raw', 'Coffee, Latte', 'Bread, white with whole wheat swirl', 'Bread, white', 'Oatmeal, NFS', 'Oatmeal, instant, plain', 'Vegetable oil, NFS', 'Doughnut, NFS', 'Pie, apple', 'Butter, NFS', 'Peanut butter sandwich, NFS', 'Potato soup, instant, dry mix', 'Soup, potato', 'Peanut candy with milk', 'Lemon, raw']
    await upsertFoods(r.db, names.map((name, i) => ({ ...base, source: 'usda', sourceId: `d${i}`, name })) as NormalizedFood[])
  })
  afterAll(() => r.close())
  it.each([
    ['lemonade', 'en', 'Lemonade, fruit juice drink'], ['steak', 'en', 'Beef, steak, NFS'], ['cookie', 'en', 'Cookie, NFS'], ['muesli', 'en', 'Cereal, granola'], ['salad', 'en', 'Mixed salad greens, raw'], ['fries', 'en', 'Potato, french fries, NFS'], ['oil', 'en', 'Vegetable oil, NFS'], ['lemonad', 'en', 'Lemonade, fruit juice drink'], ['butter', 'en', 'Butter, NFS'], ['museli', 'en', 'Cereal, granola'],
    ['Mineralwasser', 'de', 'Water, carbonated, plain'], ['Müesli', 'de', 'Cereal, granola'], ['Spätzle', 'de', 'Noodles, egg, enriched, cooked'], ['eau gazeuse', 'fr', 'Water, carbonated, plain'], ['bistecca', 'it', 'Beef, steak, NFS'], ['agua con gas', 'es', 'Water, carbonated, plain'],
    // German joins its words
    ['Kartoffelsalat', 'de', 'Potato salad, home-prepared'], ['Tomatensuppe', 'de', 'Soup, tomato'], ['Linsensuppe', 'de', 'Soup, lentil'], ['Trutenbrust', 'de', 'Turkey, breast, meat only, raw'], ['Schokoladenkuchen', 'de', 'Cake, chocolate'], ['Lachsfilet', 'de', 'Fish, salmon, raw'], ['Rindsfilet', 'de', 'Beef, tenderloin steak, raw'], ['Weissbrot', 'de', 'Bread, white'],
    ['Salat', 'de', 'Lettuce, raw'], ['Kartoffelsuppe', 'de', 'Soup, potato'], ['Schweinefilet', 'de', undefined], ['Nusskuchen', 'de', undefined], ['Erdnussmilch', 'de', undefined], ['gummy bears', 'en', 'Candy, gummy'], ['latte', 'en', 'Coffee, Latte'], ['latte', 'it', 'Milk, whole'],
    // what is no dish stays the plain food
    ['milk', 'en', 'Milk, whole'], ['potato', 'en', 'Potatoes, flesh and skin, raw'], ['lemon', 'en', 'Lemon, raw'],
  ])('%s (%s) is %s', async (q, locale, name) => {
    expect((await searchFoods(r.db, me, searchSchema.parse({ q }), locale)).items[0]?.name).toBe(name)
  })
  it('what someone eats stays in the list and comes first, their own food too', async () => {
    const names = async (q: string, locale: string) => (await searchFoods(r.db, me, searchSchema.parse({ q }), locale)).items.map((f) => f.name)
    const own = async (name: string) => {
      const [{ id: foodId }] = await upsertFoods(r.db, [{ ...base, source: 'usda', sourceId: name, name } as NormalizedFood])
      await r.db.update(foods).set({ createdBy: me }).where(eq(foods.id, foodId))
    }
    await own('Omas Apfelkuchen')
    await own('Mi ensalada')
    expect((await names('Apfelkuchen', 'de'))[0]).toBe('Omas Apfelkuchen')
    expect((await names('ensalada', 'es'))[0]).toBe('Mi ensalada')
    const instant = (await searchFoods(r.db, me, searchSchema.parse({ q: 'oatmeal instant' }), 'en')).items[0]
    expect((await names('porridge', 'en'))[0]).toBe('Oatmeal, NFS')
    await r.db.insert(diaryEntries).values({ userId: me, date: new Date().toISOString().slice(0, 10), mealSlot: 'breakfast', foodId: instant.id, sourceKind: 'search', nutrientFlags: {}, snapshot: {}, name: instant.name, amount: 40, unit: 'g', nutrients: { energy: 150 } } as never)
    expect((await names('porridge', 'en'))[0]).toBe('Oatmeal, instant, plain')
  })
})
