import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { DELETE as delEntry, PATCH as patchEntry } from '@/app/api/v1/diary/entries/[id]/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'
import { PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { POST as contribute } from '@/app/api/v1/foods/route'
import { DELETE as unfav, PUT as fav } from '@/app/api/v1/favourites/[foodId]/route'
import { PUT as putNote } from '@/app/api/v1/diary/[date]/note/route'
import { DELETE as deleteMe } from '@/app/api/v1/me/route'
import { upsertFoods } from '@/modules/foods/service'
import { SYNC_TABLES } from '@/db/schema'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>>
let eli: Awaited<ReturnType<typeof signUp>>
let oats: string

type Row = Record<string, unknown>
const rows = async <T = Row>(q: ReturnType<typeof sql>): Promise<T[]> => {
  const r = await h.db.execute(q)
  return ((r as unknown as { rows?: T[] }).rows ?? (r as unknown as T[]))
}
const log = (user: string, table?: string) =>
  rows<{ table_name: string; row_key: string; change_xid: string; deleted: boolean }>(
    sql`select table_name, row_key, change_xid::text, deleted from sync_log where user_id = ${user}::uuid ${table ? sql`and table_name = ${table}` : sql``} order by change_xid`,
  )
const one = async (user: string, table: string, key: string) => (await log(user, table)).find((r) => r.row_key === key)
const catalogueFood = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})

beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
  eli = await signUp('eli')
  oats = (await upsertFoods(h.db, [catalogueFood({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379, protein: 13 } })]))[0].id
})
afterAll(() => h.close())

const D = '2026-12-08'

describe('sync change tracking', () => {
  it('every tracked table exists with an updated_at column and the triggers', async () => {
    for (const t of SYNC_TABLES) {
      const cols = await rows<{ column_name: string }>(sql`select column_name from information_schema.columns where table_name = ${t} and column_name = 'updated_at'`)
      expect(cols, t).toHaveLength(1)
      const trg = await rows<{ tgname: string }>(sql`select tgname from pg_trigger where tgrelid = ${t}::regclass and tgname like '%sync%'`)
      expect(trg.length, t).toBeGreaterThanOrEqual(4)
    }
  })

  it('logs a diary entry when it is added, changed and deleted, and only for its owner', async () => {
    const id = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'breakfast', foodId: oats, amount: 50, unit: 'g' } })).json.entry.id
    const added = await one(noa.id, 'diary_entries', id)
    expect(added).toMatchObject({ deleted: false })
    expect(await one(eli.id, 'diary_entries', id)).toBeUndefined()

    const before = (await rows<{ updated_at: Date }>(sql`select updated_at from diary_entries where id = ${id}::uuid`))[0].updated_at
    await h.db.execute(sql`update diary_entries set updated_at = '2020-01-01' where id = ${id}::uuid`) // stamped anyway
    expect(new Date((await rows<{ updated_at: string }>(sql`select updated_at from diary_entries where id = ${id}::uuid`))[0].updated_at).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime())

    expect((await call(patchEntry, 'PATCH', '/x', { cookie: noa.cookie, params: { id }, body: { amount: 60 } })).status).toBe(200)
    const changed = await one(noa.id, 'diary_entries', id)
    expect(BigInt(changed!.change_xid)).toBeGreaterThan(BigInt(added!.change_xid))

    expect((await call(delEntry, 'DELETE', '/x', { cookie: noa.cookie, params: { id } })).status).toBeLessThan(300)
    const gone = await one(noa.id, 'diary_entries', id)
    expect(gone).toMatchObject({ deleted: true })
    expect(BigInt(gone!.change_xid)).toBeGreaterThan(BigInt(changed!.change_xid))
    expect((await log(noa.id, 'diary_entries')).filter((r) => r.row_key === id)).toHaveLength(1) // one row per record
  })

  it('an update that changes nothing is not a change', async () => {
    const id = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'lunch', foodId: oats, amount: 40, unit: 'g' } })).json.entry.id
    const a = await one(noa.id, 'diary_entries', id)
    const t0 = (await rows<{ updated_at: string }>(sql`select updated_at::text from diary_entries where id = ${id}::uuid`))[0].updated_at
    await h.db.execute(sql`update diary_entries set amount = amount where id = ${id}::uuid`)
    expect(await one(noa.id, 'diary_entries', id)).toEqual(a)
    expect((await rows<{ updated_at: string }>(sql`select updated_at::text from diary_entries where id = ${id}::uuid`))[0].updated_at).toBe(t0)
  })

  it('a sync applying another device\'s change keeps that device\'s time, and is still logged', async () => {
    const id = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: D, mealSlot: 'dinner', foodId: oats, amount: 30, unit: 'g' } })).json.entry.id
    const a = await one(noa.id, 'diary_entries', id)
    await h.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('opennutrition.sync_apply', 'on', true)`)
      await tx.execute(sql`update diary_entries set amount = 35, updated_at = '2026-12-08T07:15:00Z' where id = ${id}::uuid`)
    })
    expect(new Date((await rows<{ updated_at: string }>(sql`select updated_at from diary_entries where id = ${id}::uuid`))[0].updated_at).toISOString()).toBe('2026-12-08T07:15:00.000Z')
    expect(BigInt((await one(noa.id, 'diary_entries', id))!.change_xid)).toBeGreaterThan(BigInt(a!.change_xid))
    // the setting ends with its transaction
    await h.db.execute(sql`update diary_entries set amount = 36 where id = ${id}::uuid`)
    expect(new Date((await rows<{ updated_at: string }>(sql`select updated_at from diary_entries where id = ${id}::uuid`))[0].updated_at).getFullYear()).toBeGreaterThan(2026 - 1)
    expect((await rows<{ updated_at: string }>(sql`select updated_at::text from diary_entries where id = ${id}::uuid`))[0].updated_at).not.toContain('07:15:00')
  })

  it('an ingredient change is a change of its recipe', async () => {
    const r = await call(createRecipe, 'POST', '/x', { cookie: noa.cookie, body: { name: 'Porridge', servings: 1, ingredients: [{ foodId: oats, amount: 80, unit: 'g' }] } })
    const id = r.json.recipe.id
    const a = await one(noa.id, 'recipes', id)
    expect(a).toMatchObject({ deleted: false })
    expect(await log(noa.id, 'recipe_ingredients')).toHaveLength(0) // never logged on their own
    await h.db.execute(sql`update recipe_ingredients set amount = 90 where recipe_id = ${id}::uuid`)
    const b = await one(noa.id, 'recipes', id)
    expect(BigInt(b!.change_xid)).toBeGreaterThan(BigInt(a!.change_xid))
    expect((await call(putRecipe, 'PUT', '/x', { cookie: noa.cookie, params: { id }, body: { name: 'Porridge', servings: 2, ingredients: [{ foodId: oats, amount: 100, unit: 'g' }] } })).status).toBe(200)
    expect(BigInt((await one(noa.id, 'recipes', id))!.change_xid)).toBeGreaterThan(BigInt(b!.change_xid))
  })

  it('tracks own foods, not the catalogue', async () => {
    expect((await rows(sql`select 1 from sync_log where row_key = ${oats}`))).toHaveLength(0)
    await upsertFoods(h.db, [catalogueFood({ sourceId: 'oats', name: 'Rolled oats', nutrients: { energy: 380 } })])
    expect((await rows(sql`select 1 from sync_log where row_key = ${oats}`))).toHaveLength(0)
    const id = (await call(contribute, 'POST', '/x', { cookie: noa.cookie, body: { name: 'Granola', basisUnit: 'g', nutrients: { energy: 450 }, servings: [] } })).json.food.id
    expect(await one(noa.id, 'foods', id)).toMatchObject({ deleted: false })
  })

  it('keys favourites by food and day notes by date', async () => {
    await call(fav, 'PUT', '/x', { cookie: noa.cookie, params: { foodId: oats } })
    expect(await one(noa.id, 'favourite_foods', oats)).toMatchObject({ deleted: false })
    await call(unfav, 'DELETE', '/x', { cookie: noa.cookie, params: { foodId: oats } })
    expect(await one(noa.id, 'favourite_foods', oats)).toMatchObject({ deleted: true })
    await call(fav, 'PUT', '/x', { cookie: noa.cookie, params: { foodId: oats } })
    expect(await one(noa.id, 'favourite_foods', oats)).toMatchObject({ deleted: false }) // back again

    await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: 'Dinner out' } })
    expect(await one(noa.id, 'day_notes', D)).toMatchObject({ deleted: false })
    await call(putNote, 'PUT', '/x', { cookie: noa.cookie, params: { date: D }, body: { text: '' } })
    expect(await one(noa.id, 'day_notes', D)).toMatchObject({ deleted: true })
  })

  it('a deleted account leaves nothing behind, and other accounts keep theirs', async () => {
    const u = await signUp('gone')
    await call(addEntry, 'POST', '/x', { cookie: u.cookie, body: { date: D, mealSlot: 'breakfast', foodId: oats, amount: 50, unit: 'g' } })
    await call(contribute, 'POST', '/x', { cookie: u.cookie, body: { name: 'Bar', basisUnit: 'g', nutrients: { energy: 400 }, servings: [] } })
    await call(createRecipe, 'POST', '/x', { cookie: u.cookie, body: { name: 'Bowl', servings: 1, ingredients: [{ foodId: oats, amount: 80, unit: 'g' }] } })
    expect((await log(u.id)).length).toBeGreaterThanOrEqual(4)
    const noaBefore = await log(noa.id)
    expect((await call(deleteMe, 'DELETE', '/x', { cookie: u.cookie, body: { password: 'correct horse battery' } })).status).toBe(200)
    expect(await log(u.id)).toEqual([])
    expect(await log(noa.id)).toEqual(noaBefore)
  })

  it('reading from the last snapshot\'s xmin returns what changed since, and nothing older', async () => {
    const cursor = (await rows<{ x: string }>(sql`select pg_snapshot_xmin(pg_current_snapshot())::text as x`))[0].x
    const id = (await call(addEntry, 'POST', '/x', { cookie: eli.cookie, body: { date: D, mealSlot: 'breakfast', foodId: oats, amount: 20, unit: 'g' } })).json.entry.id
    const since = await rows<{ row_key: string }>(sql`select row_key from sync_log where user_id = ${eli.id}::uuid and change_xid >= ${cursor}::bigint`)
    expect(since.map((r) => r.row_key)).toEqual([id])
  })
})
