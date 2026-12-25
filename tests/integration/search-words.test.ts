// What people really type: the other number of a word, British words, two typos in a name, how it was cooked
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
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
    ['haricots verts', 'fr', 'Beans, snap'], ['fagioli', 'it', 'Kidney beans'], ['compote', 'fr', 'Applesauce'], ['jamón serrano', 'es', 'Ham, prosciutto'], ['prosciutto crudo', 'it', 'Ham, prosciutto'],
    ['parmigiano', 'it', 'Cheese, Parmesan'], ['parmesan', 'en', 'Cheese, Parmesan'], ['Peperoni', 'de', 'Peppers, sweet'], ['Rahm', 'de', 'Cream, fluid'], ['crème fraîche', 'fr', 'Cream, sour'],
    ['Zucchetti', 'de', 'Squash, zucchini'], ['Süsskartoffel', 'de', 'Sweet potato, raw'], ['batata doce', 'pt', 'Sweet potato, raw'], ['mandioca', 'pt', 'Cassava'], ['Nüsslisalat', 'de', 'Cornsalad'], ['cornichons', 'fr', 'Pickles'],
    ['chocolate', 'en', 'Chocolate candy'], ['chocolate milk', 'en', 'Chocolate milk'], ['dunkle Schokolade', 'de', 'Chocolate, dark'], ['chocolat au lait', 'fr', 'Candies, milk'], ['mozzarella', 'en', 'Cheese, mozzarella'], ['fromage blanc', 'fr', 'Cottage cheese'],
  ])('%s (%s) finds %s', async (q, locale, name) => {
    expect((await searchFoods(k.db, me, searchSchema.parse({ q }), locale)).items[0]?.name.slice(0, name.length)).toBe(name)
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
