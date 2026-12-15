// Diary additions: change a quick entry's values, rename and re-fill saved meals, log a saved meal
// at a portion, add several entries or copy chosen entries in one go (all or nothing).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PATCH as patchEntry } from '@/app/api/v1/diary/entries/[id]/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as saveMeal } from '@/app/api/v1/saved-meals/route'
import { PATCH as patchMeal } from '@/app/api/v1/saved-meals/[id]/route'
import { POST as logMeal } from '@/app/api/v1/saved-meals/[id]/log/route'
import { getDb } from '@/db'
import { diaryEntries, savedMeals, users } from '@/db/schema'
import { addEntries, copyEntryIds, deleteSavedMeal, updateSavedMeal } from '@/modules/diary/service'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { loggedDb } from '../mcp-helpers'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let oats: string

const food = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const quick = (cookie: string, nutrients: Record<string, number>, date = '2026-12-15', mealSlot = 'lunch') =>
  call(add, 'POST', '/x', { cookie, body: { date, mealSlot, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, custom: { name: 'Mackerel bento', nutrients } } })
const userRow = async (id: string) => (await (await getDb()).select().from(users).where(eq(users.id, id)))[0]

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  ;[{ id: oats }] = await upsertFoods(h.db, [food({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5 } })])
})
afterAll(() => h.close())

describe('editing a quick entry', () => {
  it('changes values, keeps the ones not mentioned, and null makes a value unknown again', async () => {
    const r = await quick(alice.cookie, { energy: 650, protein: 38 })
    const id = r.json.entry.id
    const p = await call(patchEntry, 'PATCH', '/x', { cookie: alice.cookie, params: { id }, body: { quick: { name: 'Bento (half rice)', nutrients: { energy: 600, carbohydrate: 70 } } } })
    expect(p.status).toBe(200)
    expect(p.json.entry.name).toBe('Bento (half rice)')
    expect(p.json.entry.nutrients).toEqual({ energy: 600, protein: 38, carbohydrate: 70 })
    const q = await call(patchEntry, 'PATCH', '/x', { cookie: alice.cookie, params: { id }, body: { quick: { nutrients: { carbohydrate: null } } } })
    expect(q.json.entry.nutrients).toEqual({ energy: 600, protein: 38 })
  })

  it('a zero stays a zero', async () => {
    const r = await quick(alice.cookie, { energy: 120, protein: 0 })
    expect(r.json.entry.nutrients).toEqual({ energy: 120, protein: 0 })
    const p = await call(patchEntry, 'PATCH', '/x', { cookie: alice.cookie, params: { id: r.json.entry.id }, body: { quick: { nutrients: { fat: 0 } } } })
    expect(p.json.entry.nutrients).toEqual({ energy: 120, protein: 0, fat: 0 })
  })

  it('half of it: the amount halves every value of the new numbers too', async () => {
    const r = await quick(alice.cookie, { energy: 800, protein: 40 })
    const p = await call(patchEntry, 'PATCH', '/x', { cookie: alice.cookie, params: { id: r.json.entry.id }, body: { amount: 0.5, quick: { nutrients: { energy: 700 } } } })
    expect(p.json.entry.nutrients).toEqual({ energy: 350, protein: 20 })
  })

  it('is refused on an entry logged from a food', async () => {
    const r = await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-12-15', mealSlot: 'breakfast', foodId: oats, amount: 50, unit: 'g' } })
    const p = await call(patchEntry, 'PATCH', '/x', { cookie: alice.cookie, params: { id: r.json.entry.id }, body: { quick: { nutrients: { energy: 1 } } } })
    expect(p.status).toBe(400)
    expect(p.json.error.code).toBe('not_quick_entry')
  })

  it('someone else\'s entry is not found', async () => {
    const r = await quick(alice.cookie, { energy: 100 })
    const p = await call(patchEntry, 'PATCH', '/x', { cookie: bob.cookie, params: { id: r.json.entry.id }, body: { quick: { nutrients: { energy: 1 } } } })
    expect(p.status).toBe(404)
  })
})

describe('saved meals', () => {
  let mealId: string
  let entryIds: string[]
  beforeAll(async () => {
    const a = await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-12-14', mealSlot: 'breakfast', foodId: oats, amount: 60, unit: 'g' } })
    const b = await quick(alice.cookie, { energy: 100, protein: 10 }, '2026-12-14', 'breakfast')
    entryIds = [a.json.entry.id, b.json.entry.id]
    const m = await call(saveMeal, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Overnight oats', entryIds } })
    mealId = m.json.meal.id
  })

  it('can be renamed', async () => {
    const r = await call(patchMeal, 'PATCH', '/x', { cookie: alice.cookie, params: { id: mealId }, body: { name: 'My usual oats' } })
    expect(r.status).toBe(200)
    expect(r.json.meal.name).toBe('My usual oats')
    expect(r.json.meal.items).toHaveLength(2)
  })

  it('can be filled again from other entries', async () => {
    const r = await call(patchMeal, 'PATCH', '/x', { cookie: alice.cookie, params: { id: mealId }, body: { entryIds: [entryIds[0]] } })
    expect(r.json.meal.items.map((i: { name: string }) => i.name)).toEqual(['Oats'])
    await call(patchMeal, 'PATCH', '/x', { cookie: alice.cookie, params: { id: mealId }, body: { entryIds } })
  })

  it('a rename and an item replacement at the same moment both stay', async () => {
    const u = await signUp('carol')
    const entry = async (name: string) =>
      (await call(add, 'POST', '/x', { cookie: u.cookie, body: { date: '2026-12-14', mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, custom: { name, nutrients: { energy: 100 } } } })).json.entry.id as string
    const [a, b] = [await entry('A'), await entry('B')]
    const id = (await call(saveMeal, 'POST', '/x', { cookie: u.cookie, body: { name: 'Old', entryIds: [a] } })).json.meal.id
    await Promise.all([updateSavedMeal(h.db, u.id, id, { name: 'New' }), updateSavedMeal(h.db, u.id, id, { entryIds: [b] })])
    const [m] = await h.db.select().from(savedMeals).where(eq(savedMeals.id, id))
    expect(m.name).toBe('New')
    expect(m.items.map((i) => i.name)).toEqual(['B'])
  })

  it('is not someone else\'s to rename', async () => {
    const r = await call(patchMeal, 'PATCH', '/x', { cookie: bob.cookie, params: { id: mealId }, body: { name: 'Mine now' } })
    expect(r.status).toBe(404)
  })

  it('logs at a portion: one and a half times every amount', async () => {
    const r = await call(logMeal, 'POST', '/x', { cookie: alice.cookie, params: { id: mealId }, body: { date: '2026-12-15', mealSlot: 'breakfast', portion: 1.5 } })
    expect(r.status).toBe(201)
    const byName = Object.fromEntries(r.json.entries.map((e: { name: string; amount: number; nutrients: Record<string, number> }) => [e.name, e]))
    expect(byName['Oats'].amount).toBe(90)
    expect(byName['Mackerel bento'].amount).toBe(1.5)
    expect(byName['Mackerel bento'].nutrients).toEqual({ energy: 150, protein: 15 })
  })

  it('deleting one locks the person\'s row first, then deletes (the lock order of every settings change)', async () => {
    const q = await quick(alice.cookie, { energy: 50 }, '2026-12-14', 'snacks')
    const m = await call(saveMeal, 'POST', '/x', { cookie: alice.cookie, body: { name: 'To delete', entryIds: [q.json.entry.id] } })
    const { db: logged, seen } = loggedDb(h.db)
    await deleteSavedMeal(logged, alice.id, m.json.meal.id)
    expect(await h.db.select().from(savedMeals).where(eq(savedMeals.id, m.json.meal.id))).toHaveLength(0)
    // FOR UPDATE would conflict with the KEY SHARE lock a concurrent insert's foreign key check takes
    const lock = seen.findIndex((q) => /from "users".*for no key update/i.test(q))
    const del = seen.findIndex((q) => /delete from "saved_meals"/.test(q))
    expect(lock).toBeGreaterThanOrEqual(0)
    expect(lock).toBeLessThan(del)
  })

  it('logs all items or none', async () => {
    const [m] = await h.db.select().from(savedMeals).where(eq(savedMeals.id, mealId))
    const broken = [m.items[0], { ...m.items[1], unit: 'not-a-unit' }]
    await h.db.update(savedMeals).set({ items: broken }).where(eq(savedMeals.id, mealId))
    const before = (await h.db.select().from(diaryEntries).where(eq(diaryEntries.date, '2026-12-20'))).length
    const r = await call(logMeal, 'POST', '/x', { cookie: alice.cookie, params: { id: mealId }, body: { date: '2026-12-20', mealSlot: 'breakfast' } })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect((await h.db.select().from(diaryEntries).where(eq(diaryEntries.date, '2026-12-20'))).length).toBe(before)
    await h.db.update(savedMeals).set({ items: m.items }).where(eq(savedMeals.id, mealId))
  })
})

describe('several entries at once', () => {
  it('addEntries saves all of them or none', async () => {
    const user = await userRow(alice.id)
    const ok = await addEntries(h.db, user, [
      { date: '2026-12-16', mealSlot: 'dinner', foodId: oats, amount: 40, unit: 'g', sourceKind: 'search', estimated: false },
      { date: '2026-12-16', mealSlot: 'dinner', amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, custom: { name: 'Salad', nutrients: { energy: 150 } } },
    ])
    expect(ok.map((e) => e.name)).toEqual(['Oats', 'Salad'])
    expect(ok.map((e) => e.position)).toEqual([0, 1])
    await expect(
      addEntries(h.db, user, [
        { date: '2026-12-17', mealSlot: 'dinner', foodId: oats, amount: 40, unit: 'g', sourceKind: 'search', estimated: false },
        { date: '2026-12-17', mealSlot: 'dinner', foodId: '00000000-0000-0000-0000-000000000000', amount: 1, unit: 'g', sourceKind: 'search', estimated: false },
      ]),
    ).rejects.toMatchObject({ status: 404 })
    const d = await call(day, 'GET', '/x', { cookie: alice.cookie, params: { date: '2026-12-17' } })
    expect(d.json.meals.flatMap((m: { entries: unknown[] }) => m.entries)).toHaveLength(0)
  })

  it('copyEntryIds copies the chosen entries to another day and meal, only your own', async () => {
    const user = await userRow(alice.id)
    const a = await quick(alice.cookie, { energy: 300, protein: 20 }, '2026-12-10', 'lunch')
    const out = await copyEntryIds(h.db, user, { ids: [a.json.entry.id], toDate: '2026-12-11', toMeal: 'dinner' })
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ date: '2026-12-11', mealSlot: 'dinner', sourceKind: 'copy', nutrients: { energy: 300, protein: 20 } })
    const bobUser = await userRow(bob.id)
    await expect(copyEntryIds(h.db, bobUser, { ids: [a.json.entry.id], toDate: '2026-12-11' })).rejects.toMatchObject({ status: 404 })
  })
})
