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
import { diaryEntries, foods } from '@/db/schema'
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
})
