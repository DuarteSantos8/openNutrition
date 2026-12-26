// A recipe remembers how much of it was logged last, for the + in the lists.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { DELETE as remove } from '@/app/api/v1/diary/entries/[id]/route'
import { PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { GET as recentFoods } from '@/app/api/v1/foods/recent/route'
import { GET as list, POST as createRecipe } from '@/app/api/v1/recipes/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => h.close())

it('the last amount logged, gone with its entry, and never one the recipe cannot be logged in', async () => {
  const f = (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: { name: 'Lentils', basisUnit: 'g', nutrients: { energy: 200 }, servings: [] } })).json.food.id as string
  const broth = (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: { name: 'Broth', basisUnit: 'ml', nutrients: { energy: 50 }, servings: [] } })).json.food.id as string
  const body = { name: 'Stew', servings: 4, ingredients: [{ foodId: f, amount: 800, unit: 'g' }] }
  const id = (await call(createRecipe, 'POST', '/api/v1/recipes', { cookie: alice.cookie, body })).json.recipe.id as string
  const last = async () => (await call(list, 'GET', '/api/v1/recipes', { cookie: alice.cookie })).json.items[0].last
  const log = async (amount: number, unit: string) => {
    const r = await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { date: '2026-12-02', mealSlot: 'lunch', sourceKind: 'recipe', recipeId: id, amount, unit } })
    expect(r.status).toBe(201)
    return r.json.entry.id as string
  }
  expect(await last()).toBeUndefined()
  await log(0.5, 'serving:portion')
  expect(await last()).toEqual({ amount: 0.5, unit: 'serving:portion', mealSlot: 'lunch' })
  const grams = await log(300, 'g')
  expect(await last()).toEqual({ amount: 300, unit: 'g', mealSlot: 'lunch' })
  // an ingredient without a weight: the recipe has none either, and grams of it cannot be logged
  await call(putRecipe, 'PUT', `/api/v1/recipes/${id}`, { cookie: alice.cookie, params: { id }, body: { ...body, ingredients: [...body.ingredients, { foodId: broth, amount: 200, unit: 'ml' }] } })
  expect(await last()).toBeUndefined()
  await call(remove, 'DELETE', `/api/v1/diary/entries/${grams}`, { cookie: alice.cookie, params: { id: grams } })
  expect(await last()).toEqual({ amount: 0.5, unit: 'serving:portion', mealSlot: 'lunch' })
  // foods and recipes say when, in the same clock, so one list can show both in order
  const now = Date.now()
  const lunch = await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { date: '2026-12-02', mealSlot: 'lunch', sourceKind: 'search', foodId: f, amount: 80, unit: 'g' } })
  expect(lunch.status).toBe(201)
  const food = (await call(recentFoods, 'GET', '/api/v1/foods/recent', { cookie: alice.cookie })).json.items[0]
  const [stew] = (await call(recentFoods, 'GET', '/api/v1/foods/recent', { cookie: alice.cookie })).json.recipes
  expect(stew).toMatchObject({ id, last: { amount: 0.5, unit: 'serving:portion' } })
  // a list names the ingredients, what they are made of comes with the recipe itself
  expect(stew.ingredients[0]).toMatchObject({ name: 'Lentils', amount: 800 })
  expect(JSON.stringify(stew)).not.toContain('snapshot')
  expect(Math.abs(food.lastAt - now)).toBeLessThan(60_000)
  expect(food.lastAt).toBeGreaterThan(stew.lastAt)
  expect((await call(list, 'GET', '/api/v1/recipes', { cookie: bob.cookie })).json.items).toEqual([])
  expect((await call(recentFoods, 'GET', '/api/v1/foods/recent', { cookie: bob.cookie })).json).toEqual({ items: [], recipes: [] })
})

it('foods and recipes say on which days around now they were eaten, whatever was typed in last', async () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const f = (await call(contribute, 'POST', '/api/v1/foods', { cookie: bob.cookie, body: { name: 'Banana', basisUnit: 'g', nutrients: { energy: 90 }, servings: [] } })).json.food.id as string
  const r = (await call(createRecipe, 'POST', '/api/v1/recipes', { cookie: bob.cookie, body: { name: 'Shake', servings: 1, ingredients: [{ foodId: f, amount: 100, unit: 'g' }] } })).json.recipe.id as string
  // today first, then what was forgotten yesterday and last week
  for (const n of [0, -1, -7]) for (const what of [{ sourceKind: 'search', foodId: f, amount: 80, unit: 'g' }, { sourceKind: 'recipe', recipeId: r, amount: 1, unit: 'serving:portion' }])
    expect((await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: bob.cookie, body: { date: day(n), mealSlot: 'lunch', ...what } })).status).toBe(201)
  const { items, recipes } = (await call(recentFoods, 'GET', '/api/v1/foods/recent', { cookie: bob.cookie })).json
  expect([...items[0].days].sort()).toEqual([day(-1), day(0)])
  expect([...recipes[0].days].sort()).toEqual([day(-1), day(0)])
})
