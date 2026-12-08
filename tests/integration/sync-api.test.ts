import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as pullRoute, POST as pushRoute } from '@/app/api/v1/sync/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { PATCH as patchEntry } from '@/app/api/v1/diary/entries/[id]/route'
import { GET as getDay } from '@/app/api/v1/diary/[date]/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'
import { GET as getRecipe } from '@/app/api/v1/recipes/[id]/route'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>> // the first account: admin
let eli: Awaited<ReturnType<typeof signUp>>
let oats: string

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const catalogueFood = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const pull = async (who: typeof noa, since?: string) =>
  (await call(pullRoute, 'GET', since ? `/x?since=${since}` : '/x', { cookie: who.cookie })).json as {
    cursor: string; full: boolean; changes: Record<string, Row[]>; deleted: Record<string, { key: string; at: string }[]>; refs: { foods: Row[]; supplements: Row[] }
  }
const push = async (who: typeof noa, changes: Row[]) => {
  const r = await call(pushRoute, 'POST', '/x', { cookie: who.cookie, body: { changes } })
  expect(r.status, JSON.stringify(r.json)).toBe(200)
  return r.json as { applied: number; rejected: Row[]; replaced: Row[] }
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const D = '2026-12-08'

/** a diary entry as the phone would have it, logged offline */
const phoneEntry = (over: Row = {}): Row => ({
  date: D, mealSlot: 'breakfast', position: 0, foodId: oats, recipeId: null, sourceKind: 'search', name: 'Oats', brand: null,
  amount: 50, unit: 'g', equivalentQuantity: 50, equivalentUnit: 'g', nutrients: { energy: 190 }, nutrientFlags: {},
  snapshot: { foodId: oats, source: 'usda', sourceId: 'oats', name: 'Oats', brand: null, basisUnit: 'g', nutrients: { energy: 379 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null },
  estimated: false, note: null, createdAt: ago(30), ...over,
})

beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
  eli = await signUp('eli')
  oats = (await upsertFoods(h.db, [catalogueFood({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379 } })]))[0].id
})
afterAll(() => h.close())

describe('sync API', () => {
  let cursor: string

  it('first pull: everything the person owns, nothing of anyone else, and the catalogue foods it points at', async () => {
    await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'lunch', foodId: oats, amount: 80, unit: 'g' } })
    await call(addEntry, 'POST', '/x', { cookie: eli.cookie, body: { date: D, mealSlot: 'lunch', foodId: oats, amount: 10, unit: 'g' } })
    const p = await pull(noa)
    expect(p.full).toBe(true)
    expect(p.changes.diary_entries).toHaveLength(1)
    expect(p.changes.users).toHaveLength(1)
    expect(p.changes.users[0]).not.toHaveProperty('passwordHash')
    expect(p.changes.users[0]).not.toHaveProperty('email')
    expect(p.refs.foods.map((f) => f.id)).toEqual([oats])
    expect(p.refs.foods[0]).not.toHaveProperty('searchText')
    cursor = p.cursor
    const again = await pull(noa, cursor)
    expect(again.full).toBe(false)
    expect(again.changes).toEqual({})
  })

  it('an entry logged offline arrives, keeps its id and the phone\'s time, and is not sent back to others as theirs', async () => {
    const id = crypto.randomUUID()
    const at = ago(20)
    const r = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: at, row: phoneEntry() }])
    expect(r).toMatchObject({ applied: 1, rejected: [] })
    const day = await call(getDay, 'GET', '/x', { cookie: noa.cookie, params: { date: D } })
    expect(JSON.stringify(day.json)).toContain(id)
    const p = await pull(noa, cursor)
    expect(p.changes.diary_entries.map((e) => e.id)).toEqual([id])
    expect(new Date(p.changes.diary_entries[0].updatedAt).toISOString()).toBe(at)
    expect((await pull(eli, cursor)).changes.diary_entries).toBeUndefined()
    cursor = p.cursor
  })

  it('sending the same change twice is fine', async () => {
    const id = crypto.randomUUID()
    const c = { table: 'diary_entries', key: id, updatedAt: ago(15), row: phoneEntry({ amount: 70 }) }
    expect(await push(noa, [c])).toMatchObject({ applied: 1, rejected: [] })
    expect(await push(noa, [c])).toMatchObject({ applied: 1, rejected: [] })
  })

  it('the later change wins: an older phone edit loses to the laptop and gets the laptop\'s version back', async () => {
    const id = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'dinner', foodId: oats, amount: 40, unit: 'g' } })).json.entry.id
    await call(patchEntry, 'PATCH', '/x', { cookie: noa.cookie, params: { id }, body: { amount: 45 } }) // laptop, now
    const lost = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(5), row: phoneEntry({ mealSlot: 'dinner', amount: 99 }) }])
    expect(lost.rejected).toMatchObject([{ key: id, reason: 'newer', current: { id, amount: 45 } }])
    // and a later phone edit wins
    const won = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: new Date(Date.now() + 1000).toISOString(), row: phoneEntry({ mealSlot: 'dinner', amount: 60 }) }])
    expect(won.applied).toBe(1)
    const day = await call(getDay, 'GET', '/x', { cookie: noa.cookie, params: { date: D } })
    expect(JSON.stringify(day.json)).toContain('"amount":60')
  })

  it('a delete travels both ways; an older edit cannot bring a deleted record back', async () => {
    const id = crypto.randomUUID()
    await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(10), row: phoneEntry({ mealSlot: 'snack' }) }])
    const before = (await pull(noa)).cursor
    expect(await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(2), deleted: true }])).toMatchObject({ applied: 1, rejected: [] })
    expect((await pull(noa, before)).deleted.diary_entries).toMatchObject([{ key: id }])
    const stale = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(8), row: phoneEntry({ mealSlot: 'snack', amount: 1 }) }])
    expect(stale.rejected).toMatchObject([{ key: id, reason: 'deleted' }])
  })

  it('a delete older than an edit here does not remove it', async () => {
    const id = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'snacks', foodId: oats, amount: 5, unit: 'g' } })).json.entry.id
    const r = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(60), deleted: true }])
    expect(r.rejected).toMatchObject([{ key: id, reason: 'newer', current: { id } }])
  })

  it('never reaches another account: no overwriting their record, no pointing at their recipe or food', async () => {
    const noaEntry = (await pull(noa)).changes.diary_entries[0]
    const steal = await push(eli, [{ table: 'diary_entries', key: noaEntry.id, updatedAt: new Date().toISOString(), row: phoneEntry({ amount: 1 }) }])
    expect(steal.rejected).toMatchObject([{ reason: 'forbidden' }])
    expect(steal.rejected[0]).not.toHaveProperty('current')
    expect((await pull(noa)).changes.diary_entries.find((e) => e.id === noaEntry.id)!.amount).toBe(noaEntry.amount)

    const recipe = (await call(createRecipe, 'POST', '/x', { cookie: noa.cookie, body: { name: 'Porridge', servings: 1, ingredients: [{ foodId: oats, amount: 80, unit: 'g' }] } })).json.recipe.id
    const own = (await call(contribute, 'POST', '/x', { cookie: noa.cookie, body: { name: 'Granola', basisUnit: 'g', nutrients: { energy: 450 }, servings: [] } })).json.food.id
    const id = crypto.randomUUID()
    expect((await push(eli, [{ table: 'diary_entries', key: id, updatedAt: ago(1), row: phoneEntry({ recipeId: recipe, userId: noa.id }) }])).applied).toBe(1)
    const mine = (await pull(eli)).changes.diary_entries.find((e) => e.id === id)!
    expect(mine.recipeId).toBeNull() // not hers to point at
    expect(mine.userId).toBe(eli.id) // the owner is always the one signed in
    const kai = await signUp('kai')
    const elis = (await call(contribute, 'POST', '/x', { cookie: eli.cookie, body: { name: 'Chikki', basisUnit: 'g', nutrients: { energy: 500 }, servings: [] } })).json.food.id
    const fav = await push(kai, [{ table: 'favourite_foods', key: elis, updatedAt: ago(1), row: {} }])
    expect(fav.rejected).toMatchObject([{ reason: 'invalid' }]) // eli's food is still waiting for review
    expect((await push(kai, [{ table: 'favourite_foods', key: own, updatedAt: ago(1), row: {} }])).applied).toBe(1) // an admin's is published
  })

  it('checks rows like the database does: wrong types are refused, one bad row does not stop the others', async () => {
    const good = crypto.randomUUID()
    const r = await push(noa, [
      { table: 'diary_entries', key: crypto.randomUUID(), updatedAt: ago(1), row: phoneEntry({ amount: 'lots' }) },
      { table: 'diary_entries', key: 'not-a-uuid', updatedAt: ago(1), row: phoneEntry() },
      { table: 'diary_entries', key: good, updatedAt: ago(1), row: phoneEntry() },
    ])
    expect(r.applied).toBe(1)
    expect(r.rejected.map((x) => x.reason)).toEqual(['invalid', 'invalid'])
  })

  it('one weight a day: a newer one from the phone replaces the server\'s, an older one loses', async () => {
    const serverId = crypto.randomUUID()
    await push(noa, [{ table: 'body_weights', key: serverId, updatedAt: ago(30), row: { date: D, weightKg: 63.1, note: null, source: 'manual', createdAt: ago(30) } }])
    const phoneId = crypto.randomUUID()
    const r = await push(noa, [{ table: 'body_weights', key: phoneId, updatedAt: ago(10), row: { date: D, weightKg: 62.9, note: null, source: 'manual', createdAt: ago(10) } }])
    expect(r).toMatchObject({ applied: 1, replaced: [{ table: 'body_weights', key: serverId }] })
    const older = await push(noa, [{ table: 'body_weights', key: crypto.randomUUID(), updatedAt: ago(20), row: { date: D, weightKg: 70, note: null, source: 'manual', createdAt: ago(20) } }])
    expect(older.rejected).toMatchObject([{ reason: 'conflict', current: { id: phoneId, weightKg: 62.9 } }])
  })

  it('own foods, recipes and supplements go through the screens\' rules', async () => {
    const food = crypto.randomUUID()
    const recipe = crypto.randomUUID()
    const supp = crypto.randomUUID()
    const r = await push(noa, [
      // the recipe comes first in the list, but is applied after the food it uses
      {
        table: 'recipes', key: recipe, updatedAt: ago(3),
        row: { name: 'Muesli', servings: 2, cookedWeightG: null, notes: null, ingredients: [{ foodId: food, amount: 60, unit: 'g', snapshot: { foodId: food, source: 'user', sourceId: food, name: 'Paneer', brand: null, basisUnit: 'g', nutrients: { energy: 265, protein: 18 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null } }] },
      },
      { table: 'foods', key: food, updatedAt: ago(4), row: { name: '  Paneer ', basisUnit: 'g', nutrients: { energy: 265, protein: 18 }, servings: [{ label: 'cube', quantity: 25, unit: 'g' }], status: 'active', license: 'stolen' } },
      { table: 'supplements', key: supp, updatedAt: ago(4), row: { name: 'D3 sachet', brand: null, category: 'vitamin', form: 'powder', servingQuantity: 1, servingUnit: 'sachet', ingredients: [{ name: 'Vitamin D3', amount: 60000, unit: 'IU', form: null, amountBasis: 'nutrient', nutrientCode: 'vitamin_d', elementalAmount: 1500, elementalSource: 'declared', notes: null }] } },
    ])
    expect(r, JSON.stringify(r.rejected)).toMatchObject({ applied: 3, rejected: [] })
    const p = await pull(noa)
    const f = p.changes.foods.find((x) => x.id === food)!
    expect(f).toMatchObject({ name: 'Paneer', source: 'user', status: 'active', createdBy: noa.id, servings: [{ id: 's1', label: 'cube' }] })
    expect(f.license).not.toBe('stolen')
    const rec = await call(getRecipe, 'GET', '/x', { cookie: noa.cookie, params: { id: recipe } })
    expect(rec.json.recipe.ingredients).toMatchObject([{ foodId: food, amount: 60 }])
    expect(p.changes.supplements.find((x) => x.id === supp)!.ingredients).toMatchObject([{ name: 'Vitamin D3', amount: 60000, position: 0 }])

    const elisFood = crypto.randomUUID()
    await push(eli, [{ table: 'foods', key: elisFood, updatedAt: ago(1), row: { name: 'Ladoo', basisUnit: 'g', nutrients: { energy: 420 }, servings: [], status: 'active' } }])
    expect((await pull(eli)).changes.foods.find((x) => x.id === elisFood)!.status).toBe('pending') // waits for review, whatever the phone says
    const bad = await push(noa, [{ table: 'foods', key: crypto.randomUUID(), updatedAt: ago(1), row: { name: 'No energy', basisUnit: 'g', nutrients: { protein: 1 }, servings: [] } }])
    expect(bad.rejected).toMatchObject([{ reason: 'invalid' }])
    const catalogue = await push(noa, [{ table: 'foods', key: oats, updatedAt: new Date().toISOString(), row: { name: 'Mine now', basisUnit: 'g', nutrients: { energy: 1 }, servings: [] } }])
    expect(catalogue.rejected).toMatchObject([{ reason: 'forbidden' }])
  })

  it('the account: settings travel, the e-mail and role do not', async () => {
    const me = (await pull(noa)).changes.users[0]
    const role = (await h.db.query.users.findMany()).find((u) => u.id === noa.id)!.role
    const r = await push(noa, [{ table: 'users', key: noa.id, updatedAt: new Date().toISOString(), row: { ...me, displayName: 'Noa P', role: role === 'admin' ? 'user' : 'admin', email: 'x@evil.test', settings: { ...me.settings, water: 3000 } } }])
    expect(r).toMatchObject({ applied: 1, rejected: [] })
    const after = (await pull(noa)).changes.users[0]
    expect(after).toMatchObject({ displayName: 'Noa P', settings: { water: 3000 } })
    const [row] = (await h.db.query.users.findMany()).filter((u) => u.id === noa.id)
    expect(row).toMatchObject({ role, email: noa.email })
    expect((await push(noa, [{ table: 'users', key: eli.id, updatedAt: new Date().toISOString(), row: me }])).rejected).toMatchObject([{ reason: 'forbidden' }])
    expect((await push(noa, [{ table: 'users', key: noa.id, updatedAt: new Date().toISOString(), deleted: true }])).rejected).toMatchObject([{ reason: 'forbidden' }])
  })

  it('refuses nonsense', async () => {
    expect((await call(pullRoute, 'GET', '/x?since=abc', { cookie: noa.cookie })).status).toBe(400)
    expect((await call(pushRoute, 'POST', '/x', { cookie: noa.cookie, body: { changes: [{ table: 'sessions', key: 'x', updatedAt: ago(1) }] } })).status).toBe(400)
    expect((await call(pullRoute, 'GET', '/x')).status).toBe(401)
  })
})
