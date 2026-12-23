// Own products can be changed and deleted by the person who added them, nobody else (Discord).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { DELETE as del, GET as get, PUT as put } from '@/app/api/v1/foods/[id]/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { GET as barcode } from '@/app/api/v1/barcode/[code]/route'
import { GET as getRecipe, PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'
import { upsertFoods } from '@/modules/foods/service'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => h.close())

const product = (over: Record<string, unknown> = {}) => ({ name: 'Granola', basisUnit: 'g', nutrients: { energy: 450, protein: 10 }, servings: [], ...over })

describe('own foods', () => {
  it('the author changes and deletes it; the diary keeps its numbers', async () => {
    const id = (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: product() })).json.food.id
    const changed = await call(put, 'PUT', `/api/v1/foods/${id}`, { cookie: alice.cookie, params: { id }, body: product({ name: 'Granola crunchy', nutrients: { energy: 470, protein: 11 } }) })
    expect(changed.status).toBe(200)
    expect(changed.json.food.name).toBe('Granola crunchy')
    expect(changed.json.food.nutrients.energy).toBe(470)
    const date = '2026-12-01'
    await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { date, mealSlot: 'breakfast', foodId: id, amount: 50, unit: 'g', sourceKind: 'search' } })
    expect((await call(del, 'DELETE', `/api/v1/foods/${id}`, { cookie: alice.cookie, params: { id } })).status).toBe(200)
    expect((await call(get, 'GET', `/api/v1/foods/${id}`, { cookie: alice.cookie, params: { id } })).status).toBe(404)
    const d = await call(day, 'GET', `/api/v1/diary/${date}`, { cookie: alice.cookie, params: { date } })
    expect(Math.round(d.json.totals.food.totals.energy)).toBe(235)
  })
  it('a portion that gets a new name still fits what was logged and cooked with it', async () => {
    const id = (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: product({ servings: [{ label: 'Scop', quantity: 30, unit: 'g' }] }) })).json.food.id
    const log = { date: '2026-12-02', mealSlot: 'breakfast', foodId: id, amount: 2, unit: 'serving:s1', sourceKind: 'search' }
    expect((await call(addEntry, 'POST', '/x', { cookie: alice.cookie, body: log })).status).toBe(201)
    const recipe = { name: 'Bowl', servings: 1, ingredients: [{ foodId: id, amount: 2, unit: 'serving:s1' }] }
    const rid = (await call(createRecipe, 'POST', '/x', { cookie: alice.cookie, body: recipe })).json.recipe.id
    expect((await call(put, 'PUT', '/x', { cookie: alice.cookie, params: { id }, body: product({ servings: [{ label: 'Scoop', quantity: 30, unit: 'g' }] }) })).status).toBe(200)
    expect((await call(addEntry, 'POST', '/x', { cookie: alice.cookie, body: log })).status).toBe(201)
    expect((await call(putRecipe, 'PUT', '/x', { cookie: alice.cookie, params: { id: rid }, body: { ...recipe, name: 'Big bowl' } })).status).toBe(200)
  })
  it('a recipe keeps an ingredient whose food was deleted, with the numbers it had', async () => {
    const make = async (name: string) => (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: product({ name }) })).json.food.id as string
    const [a, b] = [await make('Oats own'), await make('Nuts own')]
    const r = (await call(createRecipe, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Mix', servings: 1, ingredients: [{ foodId: a, amount: 100, unit: 'g' }, { foodId: b, amount: 100, unit: 'g' }] } })).json.recipe
    await call(del, 'DELETE', '/x', { cookie: alice.cookie, params: { id: b } })
    const save = (cookie: string, id: string, body: object) => call(putRecipe, 'PUT', '/x', { cookie, params: { id }, body: { name: 'Mix 2', servings: 1, ...body } })
    const gone = r.ingredients.find((i: { foodId: string }) => i.foodId === b).id
    const kept = await save(alice.cookie, r.id, { ingredients: [{ foodId: a, amount: 100, unit: 'g' }], keep: [gone] })
    expect(kept.status).toBe(200)
    expect(kept.json.recipe.ingredients.map((i: { name: string }) => i.name)).toEqual(['Oats own', 'Nuts own'])
    expect(kept.json.recipe.nutrition).toEqual(r.nutrition)
    // the same save once more (its answer got lost, or a second device): nothing goes missing
    const twice = await save(alice.cookie, r.id, { ingredients: [{ foodId: a, amount: 100, unit: 'g' }], keep: [gone] })
    expect(twice.json.recipe.nutrition).toEqual(r.nutrition)
    // on its own it is still a recipe, and nobody else can take it over
    const row = kept.json.recipe.ingredients[1].id
    const other = await call(createRecipe, 'POST', '/x', { cookie: bob.cookie, body: { name: 'Mine', servings: 1, ingredients: [], keep: [row] } })
    expect(other.status).toBe(400)
    expect((await save(alice.cookie, r.id, { ingredients: [], keep: [row] })).json.recipe.ingredients).toHaveLength(1)
    expect((await save(alice.cookie, r.id, { ingredients: [] })).status).toBe(400)
    expect((await call(getRecipe, 'GET', '/x', { cookie: alice.cookie, params: { id: r.id } })).json.recipe.ingredients).toHaveLength(1)
  })
  it('somebody else cannot change or delete it', async () => {
    const id = (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: product() })).json.food.id
    expect((await call(put, 'PUT', `/api/v1/foods/${id}`, { cookie: bob.cookie, params: { id }, body: product({ name: 'Hacked' }) })).status).toBe(404)
    expect((await call(del, 'DELETE', `/api/v1/foods/${id}`, { cookie: bob.cookie, params: { id } })).status).toBe(404)
  })
  it('a food with gaps can be copied and filled in; the copy keeps the barcode and wins your scans (TestFlight)', async () => {
    const code = '4006381333931'
    await upsertFoods(h.db, [{
      source: 'off', sourceId: code, name: 'Honey', brand: null, category: null, barcode: code, barcodeAliases: [], basisUnit: 'g',
      nutrients: { energy: 304 }, nutrientFlags: {}, names: { de: 'Honig' }, scores: { allergens: ['peanuts'], traces: ['nuts'], nutriscore: 'd' }, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
      ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'Open Food Facts', sourceUrl: null, language: 'en',
      qualityFlags: [], sourceUpdatedAt: null,
    }])
    const theirs = (await call(barcode, 'GET', '/x', { cookie: bob.cookie, params: { code } })).json.food
    expect(theirs.source).toBe('off')
    const plain = await call(contribute, 'POST', '/api/v1/foods', { cookie: bob.cookie, body: product({ name: 'Honey', barcode: code }) })
    expect(plain.status).toBe(409)
    const copy = await call(contribute, 'POST', '/api/v1/foods', { cookie: bob.cookie, body: product({ name: 'Honey', barcode: code, nutrients: { energy: 304, protein: 0.3, carbohydrate: 82, fat: 0 }, copyOf: theirs.id }) })
    expect(copy.status).toBe(201)
    const mine = await call(barcode, 'GET', '/x', { cookie: bob.cookie, params: { code } })
    expect(mine.json.food.id).toBe(copy.json.food.id)
    expect(mine.json.food.nutrients.carbohydrate).toBe(82)
    // the allergens stay with it: they are what the warning is made from
    expect(mine.json.food.scores).toEqual({ allergens: ['peanuts'], traces: ['nuts'] })
    expect(mine.json.food.names).toEqual({ de: 'Honig' })
    const his = await call(barcode, 'GET', '/x', { cookie: alice.cookie, params: { code } })
    expect(his.json.food.id).toBe(theirs.id)
    // (bob is no admin: his copy waits for review, so alice still scans the catalogue's)
    // one copy of your own per barcode: the second one is refused
    const again = await call(contribute, 'POST', '/api/v1/foods', { cookie: bob.cookie, body: product({ name: 'Honey 2', barcode: code, copyOf: theirs.id }) })
    expect(again.status).toBe(409)
  })
})
