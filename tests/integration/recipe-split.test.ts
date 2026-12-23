// A logged recipe can become its ingredients: the day keeps its numbers, the recipe stays as it is.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { DELETE as remove } from '@/app/api/v1/diary/entries/[id]/route'
import { POST as split } from '@/app/api/v1/diary/entries/[id]/split/route'
import { POST as unsplit } from '@/app/api/v1/diary/entries/unsplit/route'
import { GET as search } from '@/app/api/v1/foods/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { GET as getRecipe, PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => h.close())

const food = async (name: string, over: Record<string, unknown> = {}) =>
  (await call(contribute, 'POST', '/api/v1/foods', { cookie: alice.cookie, body: { name, basisUnit: 'g', nutrients: { energy: 200, protein: 10, carbohydrate: 20, fat: 5 }, servings: [], ...over } })).json.food as { id: string; servings: { id: string }[] }
const recipe = async (body: Record<string, unknown>) => (await call(createRecipe, 'POST', '/api/v1/recipes', { cookie: alice.cookie, body })).json.recipe.id as string
const log = async (date: string, body: Record<string, unknown>) => {
  const r = await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { date, mealSlot: 'lunch', sourceKind: 'recipe', ...body } })
  expect(r.status).toBe(201)
  return r.json.entry
}
const splitIt = (id: string, who = alice) => call(split, 'POST', `/api/v1/diary/entries/${id}/split`, { cookie: who.cookie, params: { id }, body: {} })
const lunch = async (date: string) => {
  const d = (await call(day, 'GET', `/api/v1/diary/${date}`, { cookie: alice.cookie, params: { date } })).json
  return { entries: d.meals.find((m: { id: string }) => m.id === 'lunch').entries, totals: d.totals.food.totals }
}

describe('a logged recipe split into its ingredients', () => {
  it('half of it: every ingredient halved, in its place and order, the same day total', async () => {
    const date = '2026-12-02'
    const [flour, cheese, oil] = [await food('Split flour'), await food('Split cheese', { nutrients: { energy: 400, protein: 25, carbohydrate: 1, fat: 33 } }), await food('Split oil', { nutrients: { energy: 884, protein: 0, carbohydrate: 0, fat: 100 } })]
    const id = await recipe({ name: 'Pizza', servings: 4, ingredients: [{ foodId: flour.id, amount: 500, unit: 'g' }, { foodId: cheese.id, amount: 250, unit: 'g' }, { foodId: oil.id, amount: 5, unit: 'g' }] })
    await log(date, { foodId: flour.id, amount: 10, unit: 'g' })
    const e = await log(date, { recipeId: id, amount: 377.5, unit: 'g', note: 'with friends' })
    await log(date, { foodId: oil.id, amount: 1, unit: 'g' })
    const before = await lunch(date)
    const r = await splitIt(e.id)
    expect(r.status).toBe(201)
    const after = await lunch(date)
    expect(after.entries.map((x: { name: string; amount: number; note: string | null }) => [x.name, x.amount, x.note])).toEqual([
      ['Split flour', 10, null], ['Split flour', 250, 'with friends'], ['Split cheese', 125, null], ['Split oil', 2.5, null], ['Split oil', 1, null],
    ])
    for (const c of ['energy', 'protein', 'carbohydrate', 'fat']) expect(after.totals[c]).toBeCloseTo(before.totals[c], 0)
    // the recipe is untouched, and what was split is not a recipe any more
    expect((await call(getRecipe, 'GET', `/api/v1/recipes/${id}`, { cookie: alice.cookie, params: { id } })).json.recipe.ingredients).toHaveLength(3)
    expect((await splitIt(e.id)).status).toBe(404)
    expect((await splitIt(r.json.entries[0].id)).status).toBe(400)
  })
  it('one portion of a recipe without a known weight', async () => {
    const date = '2026-12-03'
    // millilitres of something whose density nobody knows
    const broth = await food('Split broth', { basisUnit: 'ml', nutrients: { energy: 12, protein: 1 } })
    const id = await recipe({ name: 'Broth', servings: 2, ingredients: [{ foodId: broth.id, amount: 600, unit: 'ml' }] })
    const shown = (await call(getRecipe, 'GET', `/api/v1/recipes/${id}`, { cookie: alice.cookie, params: { id } })).json.recipe
    expect(shown.nutrition.weightG).toBeNull()
    const e = await log(date, { recipeId: id, amount: 1.5, unit: 'serving:portion' })
    const before = await lunch(date)
    expect((await splitIt(e.id)).status).toBe(201)
    const after = await lunch(date)
    expect(after.entries.map((x: { name: string; amount: number }) => [x.name, x.amount])).toEqual([['Split broth', 450]])
    expect(after.totals.energy).toBeCloseTo(before.totals.energy, 0)
  })
  it('a recipe that has changed since stays one entry, and nobody else can split it', async () => {
    const date = '2026-12-04'
    const rice = await food('Split rice')
    const beans = await food('Split beans', { nutrients: { energy: 90, protein: 8, carbohydrate: 12, fat: 0.5 } })
    const id = await recipe({ name: 'Bowl', servings: 1, ingredients: [{ foodId: rice.id, amount: 100, unit: 'g' }] })
    const e = await log(date, { recipeId: id, amount: 100, unit: 'g' })
    expect((await splitIt(e.id, bob)).status).toBe(404)
    // notes alone do not change what was eaten
    const put = (body: Record<string, unknown>) => call(putRecipe, 'PUT', `/api/v1/recipes/${id}`, { cookie: alice.cookie, params: { id }, body: { name: 'Bowl', servings: 1, ...body } })
    expect((await put({ ingredients: [{ foodId: rice.id, amount: 100, unit: 'g' }, { foodId: beans.id, amount: 100, unit: 'g' }] })).status).toBe(200)
    const r = await splitIt(e.id)
    expect([r.status, r.json.error.code]).toEqual([409, 'recipe_changed'])
    expect((await lunch(date)).entries).toHaveLength(1)
    expect((await put({ notes: 'less salt', ingredients: [{ foodId: rice.id, amount: 100, unit: 'g' }] })).status).toBe(200)
    expect((await splitIt(e.id)).status).toBe(201)
  })
  it('a pinch of salt more is a changed recipe too', async () => {
    const [dough, salt] = [await food('Salt dough'), await food('Table salt', { nutrients: { energy: 0, sodium: 38758 } })]
    const id = await recipe({ name: 'Bread', servings: 1, ingredients: [{ foodId: dough.id, amount: 1000, unit: 'g' }] })
    const e = await log('2026-12-05', { recipeId: id, amount: 1000, unit: 'g' })
    await call(putRecipe, 'PUT', `/api/v1/recipes/${id}`, { cookie: alice.cookie, params: { id }, body: { name: 'Bread', servings: 1, ingredients: [{ foodId: dough.id, amount: 1000, unit: 'g' }, { foodId: salt.id, amount: 4, unit: 'g' }] } })
    expect((await splitIt(e.id)).status).toBe(409)
  })
  it('undo puts the very same entry back, once, whatever happened to the ingredients', async () => {
    const date = '2026-12-06'
    const [a, b] = [await food('Undo pasta'), await food('Undo sauce')]
    const id = await recipe({ name: 'Undo dish', servings: 2, ingredients: [{ foodId: a.id, amount: 300, unit: 'g' }, { foodId: b.id, amount: 100, unit: 'g' }] })
    const e = await log(date, { recipeId: id, amount: 200, unit: 'g', note: 'my note', estimated: true })
    await log(date, { foodId: a.id, amount: 7, unit: 'g' })
    const before = await lunch(date)
    const made = (await splitIt(e.id)).json.entries as { id: string }[]
    const back = (who = alice) => call(unsplit, 'POST', '/x', { cookie: who.cookie, body: { ...Object.fromEntries(['recipeId', 'date', 'mealSlot', 'position', 'amount', 'unit', 'estimated', 'note', 'savedMealId', 'createdAt'].map((k) => [k, e[k]])), remove: made.map((x) => x.id) } })
    // somebody else's ids do nothing, and one ingredient was already taken out by hand
    expect((await back(bob)).status).toBe(404)
    expect((await lunch(date)).entries).toHaveLength(3)
    await call(remove, 'DELETE', `/api/v1/diary/entries/${made[1].id}`, { cookie: alice.cookie, params: { id: made[1].id } })
    expect((await back()).status).toBe(201)
    const plain = (x: { entries: Record<string, unknown>[] }) => x.entries.map(({ id: _i, updatedAt: _u, sourceKind: _s, snapshot: _n, ...rest }) => rest)
    const after = await lunch(date)
    expect(plain(after)).toEqual(plain(before))
    expect(after.totals).toEqual(before.totals)
    expect((await back()).status).toBe(404)
    expect((await lunch(date)).entries).toHaveLength(2)
  })
  it('words every object knows are just words, in the search and as a unit', async () => {
    for (const q of ['constructor', 'constructor milk', '__proto__']) expect((await call(search, 'GET', `/api/v1/foods?q=${q}`, { cookie: alice.cookie })).status).toBe(200)
    const f = await food('Unit food')
    const r = await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { date: '2026-12-07', mealSlot: 'lunch', foodId: f.id, amount: 1, unit: 'constructor', sourceKind: 'search' } })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.status).toBeLessThan(500)
  })
})
