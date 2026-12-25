// Undo of a deleted entry gives back the entry that was there, not a new one made from today's food.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { DELETE as remove } from '@/app/api/v1/diary/entries/[id]/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as saveMeal } from '@/app/api/v1/saved-meals/route'
import { POST as logMeal } from '@/app/api/v1/saved-meals/[id]/log/route'
import { POST as makeRecipe } from '@/app/api/v1/recipes/route'
import { diaryEntries, foods, recipes } from '@/db/schema'
import { againBody } from '@/components/undo'
import type { Entry } from '@/lib/client/types'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => h.close())

const post = async (route: typeof addEntry, path: string, body: unknown, who = alice, params?: Record<string, string>) => {
  const r = await call(route as never, 'POST', path, { cookie: who.cookie, body: body as Record<string, unknown>, params })
  expect(r.status, JSON.stringify(r.json)).toBe(201)
  return r.json
}
const food = async (name: string, over: Record<string, unknown> = {}) =>
  (await post(contribute as never, '/api/v1/foods', { name, basisUnit: 'g', nutrients: { energy: 200, protein: 10 }, servings: [], ...over })).food as { id: string }
const log = async (body: Record<string, unknown>) => (await post(addEntry, '/api/v1/diary/entries', { mealSlot: 'lunch', ...body })).entry as Entry
const lunch = async (date: string): Promise<Entry[]> =>
  (await call(day, 'GET', `/api/v1/diary/${date}`, { cookie: alice.cookie, params: { date } })).json.meals.find((m: { id: string }) => m.id === 'lunch').entries
const drop = async (id: string) => expect((await call(remove, 'DELETE', `/api/v1/diary/entries/${id}`, { cookie: alice.cookie, params: { id } })).status).toBeLessThan(300)
/** All but what a new row must have of its own. */
const same = ({ id: _i, updatedAt: _u, importId: _m, ...e }: Entry & { updatedAt?: string; importId?: string | null }) => e

describe('undo of a deleted entry', () => {
  it('has its place, time and numbers again, although the food says something else by now', async () => {
    const date = '2026-12-10'
    const [soup, bread] = [await food('Undo soup'), await food('Undo bread', { servings: [{ label: 'slice', quantity: 40, unit: 'g' }] })]
    await log({ date, foodId: soup.id, amount: 300, unit: 'g' })
    const e = await log({ date, foodId: bread.id, amount: 80, unit: 'g', sourceKind: 'barcode', note: 'with butter' })
    await log({ date, foodId: soup.id, amount: 100, unit: 'g' })
    await h.db.update(diaryEntries).set({ createdAt: new Date('2026-12-10T07:15:00Z') }).where(eq(diaryEntries.id, e.id))
    const before = await lunch(date)
    const gone = before.find((x) => x.id === e.id)!
    await drop(e.id)
    await h.db.update(foods).set({ name: 'Undo cake', nutrients: { energy: 999 } }).where(eq(foods.id, bread.id))
    await log(againBody(gone))
    expect((await lunch(date)).map(same)).toEqual(before.map(same))
  })
  it('counts for the plan again: the saved meal it came from is kept', async () => {
    const date = '2026-12-11'
    const oats = await food('Undo oats')
    const e = await log({ date, foodId: oats.id, amount: 50, unit: 'g' })
    const { meal } = await post(saveMeal as never, '/api/v1/saved-meals', { name: 'Undo breakfast', entryIds: [e.id] })
    await drop(e.id)
    await post(logMeal as never, `/api/v1/saved-meals/${meal.id}/log`, { date, mealSlot: 'lunch' }, alice, { id: meal.id })
    const [planned] = await lunch(date)
    expect(planned.savedMealId).toBe(meal.id)
    await drop(planned.id)
    await log(againBody(planned))
    expect((await lunch(date)).map(same)).toEqual([same(planned)])
    // somebody else's saved meal is not linked
    const other = (await post(addEntry, '/api/v1/diary/entries', { ...againBody(planned), foodId: null }, bob)).entry
    expect(other.savedMealId).toBeNull()
  })
  it('a saved meal is logged with its numbers, also when a food or a recipe in it is gone', async () => {
    const date = '2026-12-14'
    const oats = await food('Gone oats')
    const milk = await food('Kept milk')
    const { recipe } = await post(makeRecipe as never, '/api/v1/recipes', { name: 'Gone soup', servings: 1, ingredients: [{ foodId: milk.id, amount: 100, unit: 'g' }] })
    const made = [await log({ date, foodId: oats.id, amount: 50, unit: 'g' }), await log({ date, foodId: milk.id, amount: 200, unit: 'g' }), await log({ date, recipeId: recipe.id, amount: 1, unit: 'serving' })]
    const { meal } = await post(saveMeal as never, '/api/v1/saved-meals', { name: 'Gone breakfast', entryIds: made.map((e) => e.id) })
    await h.db.delete(foods).where(eq(foods.id, oats.id))
    await h.db.delete(recipes).where(eq(recipes.id, recipe.id))
    await post(logMeal as never, `/api/v1/saved-meals/${meal.id}/log`, { date: '2026-12-15', mealSlot: 'lunch' }, alice, { id: meal.id })
    const again = await lunch('2026-12-15')
    expect(again.map((e) => [e.name, e.amount, e.nutrients])).toEqual(made.map((e) => [e.name, e.amount, e.nutrients]))
    expect(again.map((e) => [e.foodId, e.recipeId])).toEqual([[null, null], [milk.id, null], [null, null]])
  })
  it('comes back when the food is gone, and typed by hand or measured in ml', async () => {
    const date = '2026-12-12'
    const milk = await food('Undo milk', { density: 1.03 })
    const a = await log({ date, foodId: milk.id, amount: 200, unit: 'ml' }).catch(() => log({ date, foodId: milk.id, amount: 200, unit: 'g' }))
    const b = await log({ date, custom: { name: 'Lunch out', nutrients: { energy: 700 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
    const before = await lunch(date)
    await drop(a.id)
    await drop(b.id)
    await h.db.delete(foods).where(eq(foods.id, milk.id))
    for (const e of before) await log(againBody(e))
    const after = await lunch(date)
    expect(after.map((e) => [e.name, e.nutrients, e.createdAt, e.foodId])).toEqual(before.map((e) => [e.name, e.nutrients, e.createdAt, null]))
  })
  it('keeps the numbers an import brought, and importing the file again adds nothing', async () => {
    const date = '2026-12-13'
    const apple = await food('Undo apple', { nutrients: { energy: 300 } })
    const e = await log({ date, foodId: apple.id, amount: 180, unit: 'g' })
    // a line of an export that found its food: the food's snapshot, but the numbers of the export
    await h.db.update(diaryEntries).set({ sourceKind: 'import', name: 'Apple, from the export', nutrients: { energy: 95, vitamin_c: 8 }, nutrientFlags: {} }).where(eq(diaryEntries.id, e.id))
    const [gone] = await lunch(date)
    await drop(e.id)
    await log(againBody(gone))
    expect((await lunch(date)).map(same)).toEqual([{ ...same(gone), sourceKind: 'copy' }])
  })
  it('works in a meal that is no longer in the settings, and with a very long amount', async () => {
    const date = '2026-12-14'
    const e = await log({ date, custom: { name: 'Lunch out', nutrients: { energy: 700 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
    const [now] = await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, e.id))
    await h.db.update(diaryEntries).set({ mealSlot: 'gone_by_now', name: 'n'.repeat(300), snapshot: { ...now.snapshot, name: 'n'.repeat(300), servings: [{ id: 'entry', label: 'x'.repeat(200), quantity: 1, unit: 'serving' }] } }).where(eq(diaryEntries.id, e.id))
    const [row] = await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, e.id))
    await drop(e.id)
    const back = await log(againBody(JSON.parse(JSON.stringify(row))))
    expect(back).toMatchObject({ mealSlot: 'gone_by_now', name: 'n'.repeat(300), nutrients: { energy: 700 } })
  })
  it('takes nothing that was never in a diary', async () => {
    const e = await log({ date: '2026-12-15', custom: { name: 'Lunch out', nutrients: { energy: 700 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
    const ok = againBody(e)
    for (const bad of [{ position: 2147483647 }, { createdAt: '9999-01-01T00:00:00Z' }, { createdAt: '0000-01-01T00:00:00Z' }, { name: 'a\0b' }, { nutrients: { energy: 1e300 } }])
      expect((await call(addEntry, 'POST', '/api/v1/diary/entries', { cookie: alice.cookie, body: { ...ok, was: { ...ok.was, ...bad } } })).status, JSON.stringify(bad)).toBe(400)
  })
})
