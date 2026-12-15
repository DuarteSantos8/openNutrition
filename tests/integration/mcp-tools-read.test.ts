// The read tools through the real endpoint and the SDK client, on a synthetic diary: what an
// assistant sees for "what did I eat today", history, foods, saved meals, body metrics, and that
// it only ever sees its own person's data.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Client } from '@modelcontextprotocol/client'
import { call, freshDb, signUp } from '../helpers'
import { callTool, enableMcp, mcpClient, mcpToken } from '../mcp-helpers'
import { POST as mcpPost } from '@/app/mcp/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { POST as saveMeal } from '@/app/api/v1/saved-meals/route'
import { POST as addWeight } from '@/app/api/v1/body-weights/route'
import { PUT as fav } from '@/app/api/v1/favourites/[foodId]/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'
import { users } from '@/db/schema'
import { getDay } from '@/modules/diary/service'
import { upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { resetConfig } from '@/server/config'

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let client: Client
let oats: string, yogurt: string, yogurt2: string
let bentoId: string, bobEntry: string, mealId: string, recipeId: string

const food = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const D = '2026-12-14'

beforeAll(async () => {
  enableMcp()
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  ;[{ id: oats }, { id: yogurt }, { id: yogurt2 }] = await upsertFoods(h.db, [
    food({ sourceId: 'oats', name: 'Rolled oats', nutrients: { energy: 379, protein: 13.2, carbohydrate: 67.7, fat: 6.5, fibre: 10.1 }, servings: [{ id: 'cup', label: '1 cup', quantity: 81, unit: 'g' }], defaultServingId: 'cup' }),
    food({ source: 'off', sourceId: '5411188112709', name: 'Mango yogurt alternative', brand: 'Alpro', barcode: '5411188112709', nutrients: { energy: 79, protein: 3.6, carbohydrate: 9.4, fat: 2.3 } }),
    food({ source: 'off', sourceId: '5411188000001', name: 'Mango yogurt alternative light', brand: 'Alpro', barcode: '5411188000001', nutrients: { energy: 52, protein: 3.6, carbohydrate: 5.1, fat: 1.8 } }),
  ])
  await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { timezone: 'Europe/Zurich' } } })
  await call(putTargets, 'PUT', '/x', { cookie: alice.cookie, body: { effectiveFrom: '2026-12-01', targets: { energy: 2400, protein: 160, carbohydrate: 250, fat: 80 } } })
  const o = await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: D, mealSlot: 'breakfast', foodId: oats, amount: 80, unit: 'g' } })
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: D, mealSlot: 'breakfast', foodId: yogurt, amount: 300, unit: 'g' } })
  const b = await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: D, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, custom: { name: 'Japanese mackerel bento', nutrients: { energy: 600, protein: 45 } } } })
  bentoId = b.json.entry.id
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-12-10', mealSlot: 'dinner', foodId: oats, amount: 50, unit: 'g' } })
  await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-12-03', mealSlot: 'dinner', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Pizza', nutrients: { energy: 1100, protein: 40 } } } })
  const m = await call(saveMeal, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Overnight oats', entryIds: [o.json.entry.id] } })
  mealId = m.json.meal.id
  const r = await call(createRecipe, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Porridge', servings: 2, ingredients: [{ foodId: oats, amount: 100, unit: 'g' }] } })
  recipeId = r.json.recipe?.id ?? r.json.id
  await call(addWeight, 'POST', '/x', { cookie: alice.cookie, body: { date: '2026-12-13', weightKg: 82.4 } })
  await call(fav, 'PUT', '/x', { cookie: alice.cookie, params: { foodId: yogurt } })
  bobEntry = (await call(add, 'POST', '/x', { cookie: bob.cookie, body: { date: D, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Bob secret', nutrients: { energy: 9999 } } } })).json.entry.id

  const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
  client = await mcpClient(mcpPost, t.access_token)
})
afterAll(async () => {
  await client?.close()
  process.env = { ...env }
  resetConfig()
  await h.close()
})

describe('tool list', () => {
  it('a read-only connection sees exactly the read tools, each marked read-only', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['compare_nutrition', 'get_body_metrics', 'get_day', 'get_diary_entry', 'get_eating_patterns', 'get_food', 'get_nutrient_report', 'get_nutrition_history', 'get_targets', 'list_my_foods', 'list_recipes', 'list_saved_meals', 'lookup_barcode', 'search_foods'].sort(),
    )
    for (const t of tools) {
      expect(t.annotations, t.name).toMatchObject({ readOnlyHint: true, destructiveHint: false })
      expect(t.title, t.name).toBeTruthy()
      expect(t.description!.length, t.name).toBeGreaterThan(40)
    }
  })
})

describe('schemas', () => {
  it('every input schema is portable: no constraint-free additionalProperties (strict clients refuse those)', async () => {
    const t = await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'])
    const all = await mcpClient(mcpPost, t.access_token)
    for (const tool of (await all.listTools()).tools) {
      const walk = (s: unknown, path: string) => {
        if (!s || typeof s !== 'object') return
        const o = s as Record<string, unknown>
        if ('additionalProperties' in o) expect(typeof o.additionalProperties === 'boolean' || Object.keys(o.additionalProperties as object).length > 0, `${tool.name} ${path}`).toBe(true)
        for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`)
      }
      walk(tool.inputSchema, 'inputSchema')
    }
    await all.close()
  })
})

describe('get_day', () => {
  it('meals with entry ids, totals equal to what Today shows, remaining against the day\'s targets', async () => {
    const r = await callTool(client, 'get_day', { date: D })
    expect(r.isError).toBe(false)
    const [user] = await h.db.select().from(users).where(eq(users.id, alice.id))
    const day = await getDay(h.db, user, D)
    expect(r.data.totals.energy_kcal).toBe(Math.round(day.totals.combined.totals.energy!))
    expect(r.data.totals.protein_g).toBeCloseTo(day.totals.combined.totals.protein!, 1)
    const lunch = r.data.meals.find((m: { id: string }) => m.id === 'lunch')
    expect(lunch.entries[0]).toMatchObject({ id: bentoId, name: 'Japanese mackerel bento', estimated: true, quick: true, nutrients: { energy_kcal: 600, protein_g: 45 } })
    expect(lunch.entries[0].nutrients).not.toHaveProperty('carbohydrate_g')
    expect(r.data.targets).toMatchObject({ energy_kcal: 2400, protein_g: 160 })
  })

  it('a value one entry does not state is a lower bound, never made up', async () => {
    const r = await callTool(client, 'get_day', { date: D })
    expect(r.data.partial).toEqual(expect.arrayContaining(['carbohydrate_g', 'fat_g']))
    expect(r.data.partial).not.toContain('energy_kcal')
  })

  it('"today" is the person\'s day in their time zone, and the answer says which day and zone', async () => {
    const r = await callTool(client, 'get_day', { date: 'today' })
    expect(r.data.timezone).toBe('Europe/Zurich')
    expect(r.data.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('an empty day says so', async () => {
    const r = await callTool(client, 'get_day', { date: '2026-11-01' })
    expect(r.data).toMatchObject({ logged: false, entry_count: 0 })
  })

  it('a malformed date is an error the assistant can read', async () => {
    const r = await callTool(client, 'get_day', { date: '14/12/2026' })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/YYYY-MM-DD/)
  })

  it('never shows another person\'s entries', async () => {
    const r = await callTool(client, 'get_day', { date: D })
    expect(JSON.stringify(r.data)).not.toContain('Bob secret')
    const e = await callTool(client, 'get_diary_entry', { id: bobEntry })
    expect(e.isError).toBe(true)
    expect(e.text).toMatch(/^not_found/)
  })
})

describe('entries, targets, history', () => {
  it('get_diary_entry gives one entry with the units it can be changed in', async () => {
    const r = await callTool(client, 'get_diary_entry', { id: bentoId })
    expect(r.data.entry).toMatchObject({ id: bentoId, date: D, meal: 'lunch', amount: 1, unit: 'serving', quick: true })
    expect(r.data.entry.units).toContain('serving')
  })

  it('get_targets: the day\'s targets and the ones set', async () => {
    const r = await callTool(client, 'get_targets', { date: D })
    expect(r.data.targets).toMatchObject({ energy_kcal: 2400, protein_g: 160, carbohydrate_g: 250, fat_g: 80 })
    expect(r.data.effective_from).toBe('2026-12-01')
  })

  it('get_nutrition_history averages logged days only and says how many there were', async () => {
    const r = await callTool(client, 'get_nutrition_history', { from: '2026-12-01', to: '2026-12-14' })
    expect(r.data.summary).toMatchObject({ days: 14, logged_days: 3 })
    expect(r.data.days).toHaveLength(3)
    expect(r.data.days.map((d: { date: string }) => d.date)).toEqual(['2026-12-03', '2026-12-10', D])
    expect(r.data.note).toMatch(/not counted as zero/)
  })

  it('long ranges come by week only (context stays small)', async () => {
    const r = await callTool(client, 'get_nutrition_history', { from: '2026-01-01', to: '2026-12-14' })
    expect(r.data.days).toBeUndefined()
    expect(r.data.weeks.length).toBeGreaterThan(40)
  })

  it('compare_nutrition: two ranges side by side with the difference', async () => {
    const r = await callTool(client, 'compare_nutrition', { a_from: '2026-12-08', a_to: '2026-12-14', b_from: '2026-12-01', b_to: '2026-12-07' })
    expect(r.data.a.logged_days).toBe(2)
    expect(r.data.b.logged_days).toBe(1)
    expect(r.data.difference.energy_kcal).toBe(r.data.a.average.energy_kcal - r.data.b.average.energy_kcal)
  })

  it('patterns and the nutrient report answer', async () => {
    expect((await callTool(client, 'get_eating_patterns', {})).isError).toBe(false)
    const n = await callTool(client, 'get_nutrient_report', { from: '2026-12-01', to: '2026-12-14' })
    expect(n.isError).toBe(false)
    expect(n.data.logged_days).toBe(3)
  })
})

describe('foods', () => {
  it('search_foods finds catalogue foods with ids, nutrients per basis and the units to log them in', async () => {
    const r = await callTool(client, 'search_foods', { query: 'rolled oats' })
    expect(r.data.items[0]).toMatchObject({ id: oats, name: 'Rolled oats', per: '100 g', nutrients: { energy_kcal: 379, protein_g: 13.2 } })
    expect(r.data.items[0].units).toEqual(expect.arrayContaining(['g', 'serving', 'serving:cup']))
  })

  it('flags close matches whose numbers differ, so the assistant asks', async () => {
    const r = await callTool(client, 'search_foods', { query: 'alpro mango' })
    expect(r.data.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([yogurt, yogurt2]))
    expect(r.data.ambiguous).toBe(true)
  })

  it('lookup_barcode finds a product in the catalogue; a wrong code says invalid', async () => {
    const r = await callTool(client, 'lookup_barcode', { barcode: '5411188112709' })
    expect(r.data).toMatchObject({ status: 'found', food: { id: yogurt, brand: 'Alpro' } })
    expect((await callTool(client, 'lookup_barcode', { barcode: '123' })).data.status).toBe('invalid')
  })

  it('get_food: everything known and every portion', async () => {
    const r = await callTool(client, 'get_food', { id: oats })
    expect(r.data.food.servings).toEqual([{ unit: 'serving:cup', label: '1 cup', grams_or_ml: 81 }])
    expect(r.data.food.nutrients.fibre_g).toBe(10.1)
  })

  it('list_my_foods: recent, frequent and favourites', async () => {
    expect((await callTool(client, 'list_my_foods', { kind: 'recent' })).data.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([oats, yogurt]))
    const f = await callTool(client, 'list_my_foods', { kind: 'frequent' })
    expect(f.data.items[0]).toMatchObject({ id: oats, times: 2 })
    expect((await callTool(client, 'list_my_foods', { kind: 'favourites' })).data.items.map((i: { id: string }) => i.id)).toEqual([yogurt])
  })
})

describe('saved meals, recipes, body', () => {
  it('list_saved_meals lists with totals; with an id, the items', async () => {
    const l = await callTool(client, 'list_saved_meals', {})
    expect(l.data.items[0]).toMatchObject({ id: mealId, name: 'Overnight oats', item_count: 1 })
    const one = await callTool(client, 'list_saved_meals', { id: mealId })
    expect(one.data.meal.items[0]).toMatchObject({ name: 'Rolled oats', amount: 80, unit: 'g' })
  })

  it('list_recipes lists; with an id, the ingredients', async () => {
    const l = await callTool(client, 'list_recipes', {})
    expect(l.data.items[0]).toMatchObject({ id: recipeId, name: 'Porridge', servings: 2 })
    const one = await callTool(client, 'list_recipes', { id: recipeId })
    expect(one.data.recipe.ingredients[0]).toMatchObject({ name: 'Rolled oats', amount: 100, unit: 'g' })
  })

  it('get_body_metrics: weigh-ins and measurements', async () => {
    const r = await callTool(client, 'get_body_metrics', { from: '2026-12-01', to: '2026-12-14' })
    expect(r.data.weights).toEqual([{ date: '2026-12-13', weight_kg: 82.4 }])
  })
})
