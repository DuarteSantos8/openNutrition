// The Foods tab: a short list of groups from every catalogue, and in each what people eat before what is rare
import { afterAll, beforeAll, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { foodCategories, searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
import { diaryEntries } from '@/db/schema'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let id: string
const FRUIT = 'Fruits and Fruit Juices'
beforeAll(async () => {
  h = await freshDb()
  id = (await signUp('groups')).id
  const base = { brand: null, barcode: null, barcodeAliases: [], basisUnit: 'g' as const, nutrients: { energy: 50 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null, ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0', attribution: 'x', sourceUrl: null, language: 'en', qualityFlags: [], sourceUpdatedAt: null }
  const row = (source: string, category: string, name: string, more = {}) => ({ ...base, source, sourceId: `${source}-${name}-${Math.random()}`, category, name, ...more })
  await upsertFoods(h.db, [
    row('usda', FRUIT, 'Abiyuch, raw'), row('usda', FRUIT, 'Apples, raw, granny smith, with skin'), row('usda', FRUIT, 'Banana, raw'), row('usda', FRUIT, 'Banana, raw'), row('usda', FRUIT, 'Bananas, dehydrated, or banana powder'),
    row('swiss', 'Früchte/Früchte frisch', 'Apfel, roh', { language: 'de', names: { en: 'Apple, fresh' } }),
    row('swiss', 'Milch und Milchprodukte/Milch- und Joghurtgetränke;Alkoholfreie Getränke/Kaffee', 'Milchkaffee', { language: 'de' }),
    row('usda', 'Fast Foods', 'Taco'), row('usda', 'Restaurant Foods', 'Pizza'),
    row('tfda', '魚貝類', 'Milkfish, raw'), row('tfda', '魚貝類', 'Squid, raw'), row('csv', 'Snacks', 'Чипсы'), row('csv', 'Snacks', 'Сухари'),
    row('off', 'hazelnut spreads', 'Spread one'), row('off', 'hazelnut spreads', 'Spread two'),
  ] as unknown as NormalizedFood[])
})
afterAll(() => h.close())

const names = async (category: string, locale: string, q?: string) => (await searchFoods(h.db, id, searchSchema.parse({ category, ...(q ? { q } : {}) }), locale)).items.map((f) => f.name)

it('puts every catalogue into the same few groups', async () => {
  expect(await foodCategories(h.db, id)).toEqual([
    { name: FRUIT, count: 5 },
    { name: 'Dairy and Egg Products', count: 1 },
    { name: 'Restaurant Foods', count: 2 },
    { name: 'Snacks', count: 2 },
    // a table the server added itself keeps its own names
    { name: '魚貝類', count: 2 },
  ])
  expect((await names('Snacks', 'en')).sort()).toEqual(['Сухари', 'Чипсы'])
  expect((await names('魚貝類', 'en')).sort()).toEqual(['Milkfish, raw', 'Squid, raw'])
  expect((await names('Restaurant Foods', 'en')).sort()).toEqual(['Pizza', 'Taco'])
})

it('lists everyday foods first, in the own language, each once', async () => {
  expect(await names(FRUIT, 'de')).toEqual(['Apfel, roh', 'Banana, raw', 'Apples, raw, granny smith, with skin', 'Bananas, dehydrated, or banana powder', 'Abiyuch, raw'])
})

it('what someone eats comes before all of that', async () => {
  const f = (await searchFoods(h.db, id, searchSchema.parse({ q: 'abiyuch' }), 'en')).items[0]
  await h.db.insert(diaryEntries).values({ userId: id, date: new Date().toISOString().slice(0, 10), mealSlot: 'lunch', foodId: f.id, name: f.name, amount: 100, unit: 'g', nutrients: {}, nutrientFlags: {}, snapshot: {}, sourceKind: 'search' } as never)
  expect((await names(FRUIT, 'de'))[0]).toBe('Abiyuch, raw')
})

it('searching inside a group stays inside it', async () => {
  expect(await names(FRUIT, 'en', 'pizza')).not.toContain('Pizza')
  expect((await names(FRUIT, 'en', 'banana'))[0]).toBe('Banana, raw')
})
