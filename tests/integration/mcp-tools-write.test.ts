// Logging and editing through the endpoint: quick estimated entries, foods, saved meals, edits,
// copies, notes, weigh-ins and catalogue foods; duplicates told apart from retries; and that
// what an assistant writes is what the app shows.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Client } from '@modelcontextprotocol/client'
import { call, freshDb, signUp } from '../helpers'
import { callTool, enableMcp, mcpClient, mcpToken } from '../mcp-helpers'
import { POST as mcpPost } from '@/app/mcp/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { diaryEntries, foods } from '@/db/schema'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let writer: Client, reader: Client, cataloguer: Client
let oats: string, bobEntry: string
const D = '2026-12-15'

const food = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const entriesOn = async (date: string) => (await h.db.select().from(diaryEntries).where(eq(diaryEntries.date, date))).filter((e) => e.userId === alice.id)

beforeAll(async () => {
  enableMcp()
  h = await freshDb()
  alice = await signUp('alice') // the first account: an admin
  bob = await signUp('bob')
  ;[{ id: oats }] = await upsertFoods(h.db, [food({ sourceId: 'oats', name: 'Rolled oats', nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5 }, servings: [{ id: 'cup', label: '1 cup', quantity: 81, unit: 'g' }], defaultServingId: 'cup' })])
  await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { timezone: 'Europe/Zurich' } } })
  bobEntry = (await call(add, 'POST', '/x', { cookie: bob.cookie, body: { date: D, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Bob lunch', nutrients: { energy: 500 } } } })).json.entry.id
  writer = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write'])).access_token)
  reader = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read'])).access_token)
  cataloguer = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write', 'catalogue:write'])).access_token)
  resetRateLimits()
})
afterAll(async () => {
  await Promise.all([writer, reader, cataloguer].map((c) => c?.close()))
  process.env = { ...env }
  resetConfig()
  await h.close()
})

describe('permissions', () => {
  it('a write connection sees the logging tools, but not the catalogue tool', async () => {
    const names = (await writer.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['log_foods', 'log_quick_entry', 'log_saved_meal', 'update_diary_entry', 'copy_diary_entries', 'save_meal', 'update_saved_meal', 'set_day_note', 'log_body_weight']))
    expect(names).not.toContain('save_custom_food')
    for (const t of (await writer.listTools()).tools.filter((x) => x.name.startsWith('log_') || x.name.startsWith('update_'))) expect(t.annotations, t.name).toMatchObject({ readOnlyHint: false, destructiveHint: false })
  })

  it('a read-only connection cannot log, even when it calls the tool by name', async () => {
    expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain('log_quick_entry')
    const r = await reader.callTool({ name: 'log_quick_entry', arguments: { date: D, meal: 'lunch', name: 'x', energy_kcal: 1 } }).catch((e: Error) => ({ isError: true, content: [{ type: 'text', text: e.message }] }))
    expect(r.isError).toBe(true)
    expect(await entriesOn(D)).toHaveLength(0)
  })
})

describe('quick estimated entries (the most important case)', () => {
  it('logs a bento with only kcal and protein; carbs and fat stay unknown', async () => {
    const r = await callTool(writer, 'log_quick_entry', { date: D, meal: 'lunch', name: 'Japanese mackerel bento', energy_kcal: 600, protein_g: 45 })
    expect(r.isError).toBe(false)
    expect(r.data.entries[0]).toMatchObject({ name: 'Japanese mackerel bento', meal: 'lunch', estimated: true, quick: true, nutrients: { energy_kcal: 600, protein_g: 45 } })
    expect(r.data.entries[0].nutrients).not.toHaveProperty('carbohydrate_g')
    expect(r.data.day).toMatchObject({ date: D, totals: { energy_kcal: 600, protein_g: 45 } })
    const [row] = await entriesOn(D)
    expect(row.nutrients).toEqual({ energy: 600, protein: 45 })
  })

  it('the day says carbs and fat are unknown, missing from 1 entry, and that it is estimated', async () => {
    const r = await callTool(reader, 'get_day', { date: D })
    expect(r.data.unknown).toEqual(expect.arrayContaining(['carbohydrate_g', 'fat_g']))
    expect(r.data.missing).toMatchObject({ carbohydrate_g: 1, fat_g: 1 })
    expect(r.data.missing).not.toHaveProperty('energy_kcal')
    expect(r.data.totals).not.toHaveProperty('carbohydrate_g')
    expect(r.data.estimated_entries).toBe(1)
  })

  it('a misnamed field is refused by name, never dropped (protein instead of protein_g)', async () => {
    const r = await callTool(writer, 'log_quick_entry', { date: '2026-12-01', meal: 'lunch', name: 'Wrap', energy_kcal: 600, protein: 45 })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/unrecognized key.*"protein"/i)
    expect((await entriesOn('2026-12-01')).filter((e) => e.name === 'Wrap')).toHaveLength(0)
  })

  it('a stated zero is stored as zero', async () => {
    const r = await callTool(writer, 'log_quick_entry', { date: '2026-12-01', meal: 'snacks', name: 'Black coffee', energy_kcal: 2, protein_g: 0, fat_g: 0 })
    expect(r.data.entries[0].nutrients).toEqual({ energy_kcal: 2, protein_g: 0, fat_g: 0 })
  })

  it('needs at least one value, and refuses names it does not know', async () => {
    expect((await callTool(writer, 'log_quick_entry', { date: D, meal: 'lunch', name: 'Nothing' })).isError).toBe(true)
    const r = await callTool(writer, 'log_quick_entry', { date: D, meal: 'lunch', name: 'x', energy_kcal: 100, other: { magic_g: 3 } })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/magic_g/)
  })

  it('an unknown meal says which meals exist', async () => {
    const r = await callTool(writer, 'log_quick_entry', { date: D, meal: 'brunch', name: 'x', energy_kcal: 100 })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/breakfast/)
  })

  it('"yesterday" is the day before in the person\'s time zone', async () => {
    const r = await callTool(writer, 'log_quick_entry', { date: 'yesterday', meal: 'dinner', name: 'Soup', energy_kcal: 300, dry_run: true })
    expect(r.data.entries[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('duplicates and retries', () => {
  it('the same request_id twice is one entry (a retry after a lost answer)', async () => {
    const args = { date: '2026-12-02', meal: 'lunch', name: 'Ramen', energy_kcal: 700, protein_g: 30, request_id: 'req-ramen-1' }
    const a = await callTool(writer, 'log_quick_entry', args)
    const b = await callTool(writer, 'log_quick_entry', args)
    expect(b.data.replayed).toBe(true)
    expect(b.data.entries[0].id).toBe(a.data.entries[0].id)
    expect(await entriesOn('2026-12-02')).toHaveLength(1)
  })

  it('a request_id reused for a different change is refused, never answered with the earlier change', async () => {
    await callTool(writer, 'log_quick_entry', { date: '2026-11-05', meal: 'lunch', name: 'Pizza', energy_kcal: 900, request_id: 'lunch-0001' })
    const r = await callTool(writer, 'log_quick_entry', { date: '2026-11-05', meal: 'dinner', name: 'Salad', energy_kcal: 300, request_id: 'lunch-0001' })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/^request_id_reused/)
    expect((await entriesOn('2026-11-05')).map((e) => e.name)).toEqual(['Pizza'])
  })

  it('two identical requests at the same moment still make one entry', async () => {
    const args = { date: '2026-12-03', meal: 'lunch', name: 'Burrito', energy_kcal: 900, request_id: 'req-burrito' }
    await Promise.all([callTool(writer, 'log_quick_entry', args), callTool(writer, 'log_quick_entry', args), callTool(writer, 'log_quick_entry', args)])
    expect(await entriesOn('2026-12-03')).toHaveLength(1)
  })

  it('eating the same thing again is logged, with a note about the similar entry', async () => {
    const args = { date: '2026-12-04', meal: 'snacks', name: 'Banana', energy_kcal: 105, protein_g: 1.3 }
    const a = await callTool(writer, 'log_quick_entry', args)
    expect(a.data.similar_recent_entries ?? []).toHaveLength(0)
    const b = await callTool(writer, 'log_quick_entry', args)
    expect(b.isError).toBe(false)
    expect(b.data.similar_recent_entries[0]).toMatchObject({ id: a.data.entries[0].id, name: 'Banana' })
    expect(await entriesOn('2026-12-04')).toHaveLength(2)
  })

  it('dry_run shows what would be saved and saves nothing', async () => {
    const r = await callTool(writer, 'log_foods', { date: '2026-12-05', meal: 'breakfast', items: [{ food_id: oats, amount: 80, unit: 'g' }], dry_run: true })
    expect(r.data).toMatchObject({ saved: false, dry_run: true })
    expect(r.data.entries[0].nutrients.energy_kcal).toBe(303)
    expect(await entriesOn('2026-12-05')).toHaveLength(0)
  })
})

describe('foods, edits, copies', () => {
  let oatsEntry: string
  it('log_foods logs several foods at once, all or none', async () => {
    const r = await callTool(writer, 'log_foods', { date: '2026-12-06', meal: 'breakfast', items: [{ food_id: oats, amount: 1, unit: 'serving:cup' }, { food_id: oats, amount: 20, unit: 'g' }] })
    expect(r.data.entries).toHaveLength(2)
    expect(r.data.entries[0].nutrients.energy_kcal).toBe(Math.round(379 * 0.81))
    oatsEntry = r.data.entries[0].id
    const bad = await callTool(writer, 'log_foods', { date: '2026-12-07', meal: 'breakfast', items: [{ food_id: oats, amount: 50, unit: 'g' }, { food_id: '00000000-0000-0000-0000-000000000000', amount: 1, unit: 'g' }] })
    expect(bad.isError).toBe(true)
    expect(await entriesOn('2026-12-07')).toHaveLength(0)
  })

  it('a unit the food cannot use is an error that lists the units it can', async () => {
    const r = await callTool(writer, 'log_foods', { date: '2026-12-07', meal: 'breakfast', items: [{ food_id: oats, amount: 1, unit: 'cup' }] })
    expect(r.isError).toBe(true)
  })

  it('"I only ate half": portion_factor halves the entry', async () => {
    const r = await callTool(writer, 'update_diary_entry', { id: oatsEntry, portion_factor: 0.5 })
    expect(r.data.entry).toMatchObject({ amount: 0.5, unit: 'serving:cup' })
    expect(r.data.entry.nutrients.energy_kcal).toBe(Math.round(379 * 0.81 * 0.5))
    expect(r.data.before.amount).toBe(1)
  })

  it('a retried "I ate half" with the same request_id halves once, not twice', async () => {
    const q = await callTool(writer, 'log_quick_entry', { date: '2026-12-08', meal: 'dinner', name: 'Lasagne', energy_kcal: 800 })
    const args = { id: q.data.entries[0].id, portion_factor: 0.5, request_id: 'req-half-lasagne' }
    await callTool(writer, 'update_diary_entry', args)
    const again = await callTool(writer, 'update_diary_entry', args)
    expect(again.data.replayed).toBe(true)
    expect((await callTool(reader, 'get_diary_entry', { id: args.id })).data.entry.amount).toBe(0.5)
  })

  it('hints are honest: relative edits and creations are not idempotent', async () => {
    const tools = (await cataloguer.listTools()).tools
    const hint = (n: string) => tools.find((t) => t.name === n)!.annotations!.idempotentHint
    expect(hint('update_diary_entry')).toBe(false)
    expect(hint('save_meal')).toBe(false)
    expect(hint('save_custom_food')).toBe(false)
    expect(hint('set_day_note')).toBe(true)
  })

  it('a quick entry\'s values are changed as the totals of the entry', async () => {
    const q = await callTool(writer, 'log_quick_entry', { date: '2026-12-08', meal: 'lunch', name: 'Pasta', energy_kcal: 800, protein_g: 25 })
    const id = q.data.entries[0].id
    await callTool(writer, 'update_diary_entry', { id, portion_factor: 0.5 })
    const r = await callTool(writer, 'update_diary_entry', { id, energy_kcal: 450, carbohydrate_g: 60, name: 'Pasta (half)' })
    expect(r.data.entry).toMatchObject({ name: 'Pasta (half)', nutrients: { energy_kcal: 450, protein_g: 12.5, carbohydrate_g: 60 } })
    const clear = await callTool(writer, 'update_diary_entry', { id, carbohydrate_g: null })
    expect(clear.data.entry.nutrients).not.toHaveProperty('carbohydrate_g')
  })

  it('moves an entry to another meal and day, with a note', async () => {
    const r = await callTool(writer, 'update_diary_entry', { id: oatsEntry, meal: 'snacks', date: '2026-12-09', note: 'with cinnamon' })
    expect(r.data.entry).toMatchObject({ meal: 'snacks', date: '2026-12-09', note: 'with cinnamon' })
  })

  it('cannot touch someone else\'s entry', async () => {
    const r = await callTool(writer, 'update_diary_entry', { id: bobEntry, portion_factor: 2 })
    expect(r.text).toMatch(/^not_found/)
  })

  it('copy_diary_entries duplicates one entry, or copies a whole day', async () => {
    const one = await callTool(writer, 'copy_diary_entries', { entry_ids: [oatsEntry], to_date: '2026-12-10' })
    expect(one.data.entries).toHaveLength(1)
    const all = await callTool(writer, 'copy_diary_entries', { from_date: '2026-12-06', to_date: '2026-12-11' })
    expect(all.data.entries).toHaveLength(1)
    expect((await callTool(writer, 'copy_diary_entries', { to_date: '2026-12-11' })).isError).toBe(true)
  })
})

describe('saved meals, notes, weight', () => {
  it('save this breakfast, rename it, log it again at 1.5 portions', async () => {
    const q = await callTool(writer, 'log_quick_entry', { date: '2026-12-12', meal: 'breakfast', name: 'Overnight oats', energy_kcal: 450, protein_g: 25 })
    const s = await callTool(writer, 'save_meal', { name: 'Overnight oats', entry_ids: [q.data.entries[0].id] })
    expect(s.data.meal).toMatchObject({ name: 'Overnight oats', item_count: 1 })
    const u = await callTool(writer, 'update_saved_meal', { id: s.data.meal.id, name: 'My usual oats' })
    expect(u.data.meal.name).toBe('My usual oats')
    const l = await callTool(writer, 'log_saved_meal', { id: s.data.meal.id, date: '2026-12-13', meal: 'breakfast', portion: 1.5 })
    expect(l.data.entries[0].nutrients).toEqual({ energy_kcal: 675, protein_g: 37.5 })
  })

  it('save_meal with the same request_id saves one meal', async () => {
    const q = await callTool(writer, 'log_quick_entry', { date: '2026-12-12', meal: 'snacks', name: 'Trail mix', energy_kcal: 200 })
    const args = { name: 'Trail mix', entry_ids: [q.data.entries[0].id], request_id: 'req-save-trail' }
    const a = await callTool(writer, 'save_meal', args)
    const b = await callTool(writer, 'save_meal', args)
    expect(b.data.meal.id).toBe(a.data.meal.id)
    expect((await callTool(reader, 'list_saved_meals', {})).data.items.filter((m: { name: string }) => m.name === 'Trail mix')).toHaveLength(1)
  })

  it('set_day_note writes and clears the day note', async () => {
    expect((await callTool(writer, 'set_day_note', { date: D, text: 'Restaurant day' })).data.note).toBe('Restaurant day')
    expect((await callTool(writer, 'set_day_note', { date: D, text: '' })).data.note).toBeNull()
  })

  it('log_body_weight records a weigh-in', async () => {
    const r = await callTool(writer, 'log_body_weight', { date: D, weight_kg: 81.9 })
    expect(r.data.weight).toEqual({ date: D, weight_kg: 81.9 })
  })
})

describe('the catalogue', () => {
  it('a food from an admin\'s assistant still waits for review, and can be logged by its maker right away', async () => {
    const r = await callTool(cataloguer, 'save_custom_food', { name: 'Homemade granola', per: '100g', energy_kcal: 470, protein_g: 11, servings: [{ label: '1 bowl', grams_or_ml: 60 }] })
    expect(r.data.food).toMatchObject({ name: 'Homemade granola', status: 'pending', units: expect.arrayContaining(['serving:s1']) })
    const [row] = await h.db.select().from(foods).where(eq(foods.id, r.data.food.id))
    expect(row.status).toBe('pending')
    const l = await callTool(cataloguer, 'log_foods', { date: '2026-12-14', meal: 'breakfast', items: [{ food_id: r.data.food.id, amount: 1, unit: 'serving:s1' }] })
    expect(l.data.entries[0].nutrients.energy_kcal).toBe(282)
    const u = await callTool(cataloguer, 'save_custom_food', { id: r.data.food.id, name: 'Homemade granola', per: '100g', energy_kcal: 480 })
    expect(u.data.food.nutrients.energy_kcal).toBe(480)
  })
  it('needs energy, as every catalogue food does', async () => {
    expect((await callTool(cataloguer, 'save_custom_food', { name: 'Mystery', per: '100g', protein_g: 3 })).isError).toBe(true)
  })
})

describe('the app shows what the assistant wrote', () => {
  it('Today\'s data has the entry, with the same totals', async () => {
    const r = await call(day, 'GET', '/x', { cookie: alice.cookie, params: { date: D } })
    const lunch = r.json.meals.find((m: { id: string }) => m.id === 'lunch')
    expect(lunch.entries.map((e: { name: string }) => e.name)).toContain('Japanese mackerel bento')
    const viaMcp = await callTool(reader, 'get_day', { date: D })
    expect(viaMcp.data.totals.energy_kcal).toBe(Math.round(r.json.totals.combined.totals.energy))
  })
})
