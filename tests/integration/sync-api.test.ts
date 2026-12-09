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

describe('sync API: review findings', () => {
  const snap = (o: Row = {}): Row => ({ foodId: null, source: 'custom', sourceId: null, name: 'Chai', brand: null, basisUnit: 'serving', nutrients: { energy: 90 }, flags: {}, density: null, servings: [{ id: 'entry', label: 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry', packageQuantity: null, license: null, attribution: null, capturedFrom: null, ...o })

  it('a cursor out of the bigint range is refused, not a server error', async () => {
    expect((await call(pullRoute, 'GET', '/x?since=9999999999999999999', { cookie: noa.cookie })).status).toBe(400)
    expect((await call(pullRoute, 'GET', '/x?since=9223372036854775807', { cookie: noa.cookie })).status).toBe(200)
  })

  it('a second delete of a record already gone keeps the later time: an edit between the two deletes cannot bring it back', async () => {
    const id = crypto.randomUUID()
    await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(40), row: phoneEntry({ name: 'Twice gone' }) }])
    expect((await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(30), deleted: true }])).applied).toBe(1)
    expect((await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(10), deleted: true }])).applied).toBe(1)
    // an edit at -20 min: after the first delete, before the second
    const r = await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(20), row: phoneEntry({ name: 'Back?' }) }])
    expect(r.rejected).toMatchObject([{ reason: 'deleted' }])
    expect(Date.parse(r.rejected[0].at)).toBeGreaterThan(Date.parse(ago(11)))
    // an older second delete does not weaken it
    await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(35), deleted: true }])
    expect((await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(15), row: phoneEntry() }])).rejected).toMatchObject([{ reason: 'deleted' }])
  })

  it('account settings are checked like the account screen checks them, and must be whole', async () => {
    const me = (await pull(noa)).changes.users[0]
    const at = () => new Date(Date.now() + 5).toISOString()
    for (const settings of [{ ...me.settings, mealSlots: null }, { ...me.settings, photoRetentionDays: 'never' }, { weeklySummary: true }]) {
      const r = await push(noa, [{ table: 'users', key: noa.id, updatedAt: at(), row: { ...me, settings } }])
      expect(r.rejected, JSON.stringify(settings)).toMatchObject([{ reason: 'invalid' }])
    }
    expect((await push(noa, [{ table: 'users', key: noa.id, updatedAt: at(), row: { ...me, locale: 'xx' } }])).rejected).toMatchObject([{ reason: 'invalid' }])
    // settings the screen does not know stay as they are
    expect((await push(noa, [{ table: 'users', key: noa.id, updatedAt: at(), row: { ...me, settings: { ...me.settings, somethingNew: 1 } } }])).applied).toBe(1)
    expect((await pull(noa)).changes.users[0].settings.somethingNew).toBe(1)
  })

  it('saved meals: items must be a list of sound copies; a food or recipe out of reach keeps only its copy', async () => {
    const at = ago(5)
    const bad = [{}, [{ name: 'x', amount: 1, unit: 'serving', snapshot: snap({ nutrients: { energy: 'lots' } }) }], [{ name: 'x', amount: -1, unit: 'serving', snapshot: snap() }]]
    for (const items of bad) {
      const r = await push(noa, [{ table: 'saved_meals', key: crypto.randomUUID(), updatedAt: at, row: { name: 'Bad', items } }])
      expect(r.rejected, JSON.stringify(items)).toMatchObject([{ reason: 'invalid' }])
    }
    const id = crypto.randomUUID()
    const elisRecipe = (await call(createRecipe, 'POST', '/x', { cookie: eli.cookie, body: { name: 'Eli dal', servings: 2, ingredients: [{ foodId: oats, amount: 100, unit: 'g' }] } })).json.recipe.id
    const r = await push(noa, [{ table: 'saved_meals', key: id, updatedAt: at, row: { name: 'Breakfast', items: [
      { foodId: oats, recipeId: null, name: 'Oats', amount: 50, unit: 'g', snapshot: snap({ foodId: oats, basisUnit: 'g', nutrients: { energy: 379 } }) },
      { foodId: crypto.randomUUID(), recipeId: null, name: 'Gone', amount: 1, unit: 'serving', snapshot: snap() },
      { foodId: null, recipeId: elisRecipe, name: 'Eli dal', amount: 1, unit: 'serving', snapshot: snap() },
    ] } }])
    expect(r).toMatchObject({ applied: 1, rejected: [] })
    const meal = (await pull(noa)).changes.saved_meals.find((m) => m.id === id)!
    expect(meal.items.map((i: Row) => [i.foodId, i.recipeId])).toEqual([[oats, null], [null, null], [null, null]])
  })

  it('own foods stored per serving (as imports make them) are taken', async () => {
    const id = crypto.randomUUID()
    const r = await push(noa, [{ table: 'foods', key: id, updatedAt: ago(5), row: { name: 'Lifesum lasagne', brand: null, basisUnit: 'serving', nutrients: { energy: 540 }, servings: [] } }])
    expect(r).toMatchObject({ applied: 1, rejected: [] })
    expect((await pull(noa)).changes.foods.find((f) => f.id === id)).toMatchObject({ basisUnit: 'serving', packageQuantity: null })
  })

  it('an imported own food keeps its import:<id>: source id, only when that import is the person\'s', async () => {
    const imp = crypto.randomUUID()
    const elis = crypto.randomUUID()
    const stats = { entries: 0, weights: 0, days: 0, skipped: 0, duplicates: 0, from: null, to: null }
    await push(noa, [{ table: 'user_imports', key: imp, updatedAt: ago(6), row: { app: 'lifesum', fileNames: [], stats } }])
    await push(eli, [{ table: 'user_imports', key: elis, updatedAt: ago(6), row: { app: 'lifesum', fileNames: [], stats } }])
    const mine = crypto.randomUUID()
    const theirs = crypto.randomUUID()
    const food = (sourceId: string) => ({ name: 'Imported', brand: null, basisUnit: 'g', nutrients: { energy: 100 }, servings: [], sourceId })
    // the food comes first in the batch; the import it belongs to is applied before it anyway
    await push(eli, [
      { table: 'foods', key: crypto.randomUUID(), updatedAt: ago(5), row: food(`import:${elis}:9`) },
    ])
    const r = await push(noa, [
      { table: 'foods', key: mine, updatedAt: ago(5), row: food(`import:${imp}:0`) },
      { table: 'foods', key: theirs, updatedAt: ago(5), row: food(`import:${elis}:1`) },
    ])
    expect(r).toMatchObject({ applied: 2, rejected: [] })
    const fs = (await pull(noa)).changes.foods
    expect(fs.find((f) => f.id === mine)!.sourceId).toBe(`import:${imp}:0`)
    expect(fs.find((f) => f.id === theirs)!.sourceId).toBe(theirs)
  })

  it('recipe ingredients must be sound copies of their food', async () => {
    const r = await push(noa, [{ table: 'recipes', key: crypto.randomUUID(), updatedAt: ago(5), row: { name: 'NaN soup', servings: 1, ingredients: [{ foodId: null, amount: 100, unit: 'g', snapshot: snap({ basisUnit: 'g', nutrients: { energy: 'x' } }) }] } }])
    expect(r.rejected).toMatchObject([{ reason: 'invalid' }])
  })

  it('catalogue ids are swapped by source and source id, both ways', async () => {
    // the phone knows the same oats under another id
    const phoneOats = crypto.randomUUID()
    const refs = { foods: [{ id: phoneOats, source: 'usda', sourceId: 'oats' }], supplements: [] }
    const r = await call(pushRoute, 'POST', '/x', { cookie: eli.cookie, body: { refs, changes: [
      { table: 'favourite_foods', key: phoneOats, updatedAt: ago(5), row: { foodId: phoneOats } },
      { table: 'diary_entries', key: crypto.randomUUID(), updatedAt: ago(5), row: phoneEntry({ foodId: phoneOats }) },
    ] } })
    expect(r.json).toMatchObject({ applied: 2, rejected: [] })
    const p = (await call(pullRoute, 'GET', '/x', { cookie: eli.cookie })).json
    expect(p.changes.favourite_foods.map((f: Row) => f.foodId)).toEqual([oats])
    // a losing change gets the server's record back, with the catalogue records it points at
    const lost = await call(pushRoute, 'POST', '/x', { cookie: eli.cookie, body: { refs, changes: [{ table: 'favourite_foods', key: phoneOats, updatedAt: ago(60), row: { foodId: phoneOats } }] } })
    expect(lost.json.rejected).toMatchObject([{ reason: 'newer', key: phoneOats }])
    expect(lost.json.refs.foods.map((f: Row) => [f.id, f.sourceId])).toEqual([[oats, 'oats']])
    // removing it from the phone, by the phone's id
    const del = await call(pushRoute, 'POST', '/x', { cookie: eli.cookie, body: { refs, changes: [{ table: 'favourite_foods', key: phoneOats, updatedAt: ago(1), deleted: true }] } })
    expect(del.json).toMatchObject({ applied: 1, rejected: [] })
    expect((await call(pullRoute, 'GET', '/x', { cookie: eli.cookie })).json.changes.favourite_foods ?? []).toEqual([])
  })
})

describe('sync API: second review', () => {
  const snap = (o: Row = {}): Row => ({ foodId: null, source: 'custom', sourceId: null, name: 'Chai', brand: null, basisUnit: 'serving', nutrients: { energy: 90 }, flags: {}, density: null, servings: [{ id: 'entry', label: 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry', packageQuantity: null, license: null, attribution: null, capturedFrom: null, ...o })

  it('a saved-meal item whose amount cannot be worked out is refused (the list would break on it)', async () => {
    for (const item of [
      { name: 'Bogus', amount: 1, unit: 'bogus', snapshot: snap() },
      { name: 'No serving', amount: 1, unit: 'serving', snapshot: snap({ basisUnit: 'g', servings: [], defaultServingId: null }) },
    ]) {
      const r = await push(noa, [{ table: 'saved_meals', key: crypto.randomUUID(), updatedAt: ago(5), row: { name: 'Meal', items: [item] } }])
      expect(r.rejected, item.unit).toMatchObject([{ reason: 'invalid' }])
    }
  })

  it('an imported food sent in the same batch as its import (food first) keeps its import id, and stays private on an admin account', async () => {
    const imp = crypto.randomUUID()
    const food = crypto.randomUUID()
    const stats = { entries: 0, weights: 0, days: 0, skipped: 0, duplicates: 0, from: null, to: null }
    const r = await push(noa, [
      { table: 'foods', key: food, updatedAt: ago(5), row: { name: 'Imported muesli', brand: null, basisUnit: 'g', nutrients: { energy: 380 }, servings: [], sourceId: `import:${imp}:0` } },
      { table: 'user_imports', key: imp, updatedAt: ago(6), row: { app: 'lifesum', fileNames: [], stats } },
    ])
    expect(r).toMatchObject({ applied: 2, rejected: [] })
    const f = (await pull(noa)).changes.foods.find((x) => x.id === food)!
    expect(f).toMatchObject({ sourceId: `import:${imp}:0`, status: 'pending' }) // noa is the admin: still not published
  })

  it('a diary entry keeps the saved meal it was logged from, sent in the same batch (entry first); one of another account is cleared', async () => {
    const meal = { name: 'Chai break', items: [{ foodId: null, recipeId: null, name: 'Chai', amount: 1, unit: 'serving', snapshot: snap() }] }
    const mine = crypto.randomUUID()
    const elis = crypto.randomUUID()
    expect(await push(eli, [{ table: 'saved_meals', key: elis, updatedAt: ago(5), row: meal }])).toMatchObject({ applied: 1, rejected: [] })
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()]
    const r = await push(noa, [
      { table: 'diary_entries', key: a, updatedAt: ago(4), row: phoneEntry({ savedMealId: mine, sourceKind: 'saved_meal' }) },
      { table: 'diary_entries', key: b, updatedAt: ago(4), row: phoneEntry({ savedMealId: elis, sourceKind: 'saved_meal' }) },
      { table: 'saved_meals', key: mine, updatedAt: ago(5), row: meal },
    ])
    expect(r).toMatchObject({ applied: 3, rejected: [] })
    const entries = (await pull(noa)).changes.diary_entries
    expect(entries.find((e) => e.id === a)!.savedMealId).toBe(mine)
    expect(entries.find((e) => e.id === b)!.savedMealId).toBeNull()
  })
})

describe('sync API: JSON columns are checked for what their readers need', () => {
  const ingredient = { name: 'Vitamin D3', amount: 60000, unit: 'IU', form: null, amountBasis: 'nutrient', nutrientCode: 'vitamin_d', elementalAmount: 1500, elementalSource: 'declared' }
  const suppSnap = (o: Row = {}): Row => ({ supplementId: null, name: 'D3 sachet', brand: null, category: 'vitamin', servingQuantity: 1, servingUnit: 'sachet', servingWeightG: null, barcode: null, source: 'user', license: 'user-contributed', ingredients: [ingredient], ...o })
  const refused = async (changes: Row[]) => expect((await push(noa, changes)).rejected).toMatchObject([{ reason: 'invalid' }])

  it('diary entries: nutrients must be numbers, flags known words, the copy sound', async () => {
    for (const over of [{ nutrients: { energy: 'x' } }, { nutrients: { energy: Number.MAX_VALUE * 10 } }, { nutrientFlags: { energy: 'guess' } }, { snapshot: { name: 'No basis' } }])
      await refused([{ table: 'diary_entries', key: crypto.randomUUID(), updatedAt: ago(3), row: phoneEntry(over) }])
    // a nutrient that is not known stays missing, not zero
    const id = crypto.randomUUID()
    expect(await push(noa, [{ table: 'diary_entries', key: id, updatedAt: ago(3), row: phoneEntry({ nutrients: { protein: 5 } }) }])).toMatchObject({ applied: 1, rejected: [] })
    expect((await pull(noa)).changes.diary_entries.find((e) => e.id === id)!.nutrients).toEqual({ protein: 5 })
  })

  it('the stack: a schedule has times, days and servings, or is none at all', async () => {
    const supp = crypto.randomUUID()
    await push(noa, [{ table: 'supplements', key: supp, updatedAt: ago(4), row: { name: 'D3 sachet', brand: null, category: 'vitamin', form: 'powder', servingQuantity: 1, servingUnit: 'sachet', ingredients: [{ ...ingredient, notes: null }] } }])
    for (const schedule of [{}, { times: ['25:00'], days: [], servings: 1 }, { times: [], days: [9], servings: 1 }])
      await refused([{ table: 'user_supplements', key: crypto.randomUUID(), updatedAt: ago(3), row: { supplementId: supp, schedule } }])
    expect(await push(noa, [{ table: 'user_supplements', key: crypto.randomUUID(), updatedAt: ago(3), row: { supplementId: supp, schedule: null } }])).toMatchObject({ applied: 1, rejected: [] })
  })

  it('supplement intakes: the label copy has its ingredients list (empty is fine)', async () => {
    const intake = (o: Row): Row => ({ date: D, takenAt: ago(3), servings: 1, nutrients: {}, snapshot: suppSnap(), ...o })
    for (const over of [{ snapshot: {} }, { snapshot: suppSnap({ ingredients: undefined }) }, { snapshot: suppSnap({ ingredients: [{ ...ingredient, amount: 'lots' }] }) }, { nutrients: { calcium: 'x' } }])
      await refused([{ table: 'supplement_intakes', key: crypto.randomUUID(), updatedAt: ago(3), row: intake(over) }])
    expect(await push(noa, [{ table: 'supplement_intakes', key: crypto.randomUUID(), updatedAt: ago(3), row: intake({ snapshot: suppSnap({ ingredients: [] }) }) }])).toMatchObject({ applied: 1, rejected: [] })
  })

  it('targets, check-ins and imports: numbers where the screens add them up', async () => {
    await refused([{ table: 'nutrition_targets', key: crypto.randomUUID(), updatedAt: ago(3), row: { effectiveFrom: '2026-01-01', targets: { energy: 'x' } } }])
    await refused([{ table: 'check_ins', key: crypto.randomUUID(), updatedAt: ago(3), row: { date: '2026-01-02', tdee: 2200, trendKg: 70, previous: { energy: 2000 }, proposed: { energy: -5 }, applied: null, explanation: {}, status: 'skipped' } }])
    await refused([{ table: 'user_imports', key: crypto.randomUUID(), updatedAt: ago(3), row: { app: 'lifesum', fileNames: [], stats: {} } }])
  })

  it('targets a check-in stored past the target screen limits still sync', async () => {
    // 10,000 kcal with no protein or fat leaves 2,500 g carbs, past the 2,000 g a person may type
    const big = { energy: 10000, protein: 0, fat: 0, carbohydrate: 2500 }
    const r = await push(noa, [
      { table: 'check_ins', key: crypto.randomUUID(), updatedAt: ago(3), row: { date: '2026-01-03', tdee: 9800, trendKg: 70, previous: { energy: 10000 }, proposed: big, applied: big, explanation: {}, status: 'accepted' } },
      { table: 'nutrition_targets', key: crypto.randomUUID(), updatedAt: ago(3), row: { effectiveFrom: '2026-01-03', targets: big } },
    ])
    expect(r).toMatchObject({ applied: 2, rejected: [] })
    // the server writes them with no upper limit, so neither does the sync; finite and not negative is all
    const huge = { energy: 2_000_000, carbohydrate: 500_000 }
    const h = await push(noa, [{ table: 'check_ins', key: crypto.randomUUID(), updatedAt: ago(3), row: { date: '2026-01-04', tdee: 2_000_000, trendKg: 70, previous: big, proposed: huge, applied: null, explanation: {}, status: 'skipped' } }])
    expect(h).toMatchObject({ applied: 1, rejected: [] })
    await refused([{ table: 'nutrition_targets', key: crypto.randomUUID(), updatedAt: ago(3), row: { effectiveFrom: '2026-01-05', targets: { energy: -1 } } }])
  })
})

