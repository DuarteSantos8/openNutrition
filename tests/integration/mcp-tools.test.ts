// The MCP tools through the real endpoint and the official SDK client, one block per permission group.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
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
import { users, diaryEntries, foods, supplementIntakes } from '@/db/schema'
import { getDay } from '@/modules/diary/service'
import { clearBarcodeCaches, contributeFood, upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { resetConfig } from '@/server/config'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { resetRateLimits } from '@/server/ratelimit'

// One fixed moment for every block: 23:30 UTC on 15 December is already 16 December in Zurich, so
// "today" and "yesterday" are checked in the person's zone, and the fixed dates below (the 90-day
// "frequent" window, the dated-back target change) stay where they are whatever the real date.
const NOW = new Date('2026-12-15T23:30:00Z')
const TODAY_ZURICH = '2026-12-16'
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
  vi.setSystemTime(NOW)
})
afterAll(() => vi.useRealTimers())

// The read tools through the real endpoint and the SDK client, on a synthetic diary: what an
// assistant sees for "what did I eat today", history, foods, saved meals, body metrics, and that
// it only ever sees its own person's data.
describe('read tools', () => {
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
          if ('additionalProperties' in o) {
            // false, or a schema that constrains the extra values; never true or {} (anything goes)
            const ap = o.additionalProperties
            expect(ap === false || (!!ap && typeof ap === 'object' && Object.keys(ap).length > 0), `${tool.name} ${path}: ${JSON.stringify(ap)}`).toBe(true)
          }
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
      expect(r.data.date).toBe(TODAY_ZURICH)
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

    it('a report for a limit nutrient such as sodium answers without a list of sources', async () => {
      const r = await callTool(client, 'get_nutrient_report', { from: '2026-12-01', to: '2026-12-14', nutrient: 'sodium' })
      expect(r.isError).toBe(false)
      expect(r.data.items.length).toBeGreaterThan(0)
      expect(r.data.where_to_get_more).toBeUndefined()
      expect(r.data.where_to_get_more_note).toBe('sodium is a limit, not a target: no list of foods with more.')
    })

    it('the difference is taken before rounding', async () => {
      for (const [date, energy] of [['2026-10-05', 100.4], ['2026-10-12', 99.6]] as const) {
        await call(add, 'POST', '/x', { cookie: alice.cookie, body: { date, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name: 'Rounding probe', nutrients: { energy } } } })
      }
      const r = await callTool(client, 'compare_nutrition', { a_from: '2026-10-05', a_to: '2026-10-05', b_from: '2026-10-12', b_to: '2026-10-12' })
      expect(r.data.a.average.energy_kcal).toBe(r.data.b.average.energy_kcal)
      expect(r.data.difference.energy_kcal).toBe(1)
    })

    it('catalogue amounts per 100 ml say so', async () => {
      await upsertFoods(h.db, [food({ source: 'swiss', sourceId: 'milk1', name: 'Vollmilch', category: 'Milch und Milchprodukte', basisUnit: 'ml', nutrients: { energy: 65, iodine: 300 } })])
      const r = await callTool(client, 'get_nutrient_report', { from: '2026-12-01', to: '2026-12-14', nutrient: 'iodine' })
      const row = r.data.where_to_get_more.from_the_catalogue.find((c: { name: string }) => c.name === 'Vollmilch')
      expect(row).toMatchObject({ per_100ml: 300 })
      expect(row.per_100g).toBeUndefined()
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

    it('catalogue search and barcode lookup stay read-only and never call out', async () => {
      const fetchMock = vi.fn(async () => {
        throw new Error('no network')
      })
      vi.stubGlobal('fetch', fetchMock)
      try {
        const found = await callTool(client, 'search_foods', { query: 'rolled oats' })
        expect(found.data.items[0].id).toBe(oats)
        const miss = await callTool(client, 'lookup_barcode', { barcode: '4006381333931' })
        expect(miss.data).toMatchObject({ status: 'not_found', note: expect.stringMatching(/search_food_online/) })
        expect(fetchMock).not.toHaveBeenCalled()
        const { tools } = await client.listTools()
        for (const n of ['search_foods', 'lookup_barcode']) expect(tools.find((t) => t.name === n)!.annotations, n).toMatchObject({ readOnlyHint: true, openWorldHint: false })
      } finally {
        vi.unstubAllGlobals()
      }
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
})

// Logging and editing through the endpoint: quick estimated entries, foods, saved meals, edits,
// copies, notes, weigh-ins and catalogue foods; duplicates told apart from retries; and that
// what an assistant writes is what the app shows.
describe('logging and editing tools', () => {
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

    it('search_food_online needs the write permission and says when Open Food Facts was unreachable', async () => {
      expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain('search_food_online')
      const tool = (await writer.listTools()).tools.find((t) => t.name === 'search_food_online')
      expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true })
      try {
        vi.stubGlobal('fetch', vi.fn(async () => {
          throw new TypeError('fetch failed')
        }))
        const down = await callTool(writer, 'search_food_online', { barcode: '4006381333931' })
        expect(down.data).toMatchObject({ status: 'not_found', lookup_incomplete: true, note: expect.stringMatching(/could not be reached/) })
        clearBarcodeCaches()
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 0, status_verbose: 'product not found' }), { status: 404 })))
        const miss = await callTool(writer, 'search_food_online', { barcode: '5449000000996' })
        expect(miss.data.status).toBe('not_found')
        expect(miss.data).not.toHaveProperty('lookup_incomplete')
        const both = await callTool(writer, 'search_food_online', { query: 'x', barcode: '5449000000996' })
        expect(both.isError).toBe(true)
        expect((await callTool(writer, 'search_food_online', {})).isError).toBe(true)
      } finally {
        clearBarcodeCaches()
        vi.unstubAllGlobals()
        resetRateLimits()
      }
    })

    it('search_food_online by name stores what Open Food Facts finds so it can be logged, and an outage is an error', async () => {
      const product = JSON.parse(readFileSync(new URL('../fixtures/off-5449000000996.json', import.meta.url), 'utf8')).product
      try {
        const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ products: [product] })))
        vi.stubGlobal('fetch', fetchMock)
        const r = await callTool(writer, 'search_food_online', { query: 'coca cola' })
        expect(r.isError).toBe(false)
        expect(String(fetchMock.mock.calls[0][0])).toContain('search_terms=coca+cola')
        expect(r.data.items[0]).toMatchObject({ id: expect.any(String), brand: expect.stringMatching(/coca-cola/i) })
        const [stored] = await h.db.select().from(foods).where(eq(foods.id, r.data.items[0].id))
        expect(stored.source).toBe('off')
        const logged = await callTool(writer, 'log_foods', { date: '2027-02-03', meal: 'lunch', items: [{ food_id: r.data.items[0].id, amount: 330, unit: 'ml' }] })
        expect(logged.isError).toBe(false)
        expect(await entriesOn('2027-02-03')).toHaveLength(1)

        vi.stubGlobal('fetch', vi.fn(async () => {
          throw new TypeError('fetch failed')
        }))
        const down = await callTool(writer, 'search_food_online', { query: 'fanta' })
        expect(down.isError).toBe(true)
      } finally {
        vi.unstubAllGlobals()
        resetRateLimits()
      }
    })

    it('request_id and dry_run are on exactly the documented tools', async () => {
      const all = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'])).access_token)
      try {
        const { tools } = await all.listTools()
        const withProp = (p: string) => tools.filter((t) => p in ((t.inputSchema as { properties?: object }).properties ?? {})).map((t) => t.name).sort()
        expect(tools).toHaveLength(28)
        expect(withProp('request_id')).toEqual(['log_foods', 'log_quick_entry', 'log_saved_meal', 'update_diary_entry', 'copy_diary_entries', 'save_meal', 'save_custom_food', 'delete_diary_entries', 'delete_saved_meal'].sort())
        expect(withProp('dry_run')).toEqual(['log_foods', 'log_quick_entry', 'log_saved_meal'].sort())
      } finally {
        await all.close()
      }
    })

    it('a read-only connection cannot log, even when it calls the tool by name', async () => {
      expect((await reader.listTools()).tools.map((t) => t.name)).not.toContain('log_quick_entry')
      const r = await reader.callTool({ name: 'log_quick_entry', arguments: { date: '2026-11-19', meal: 'lunch', name: 'x', energy_kcal: 1 } }).catch((e: Error) => ({ isError: true, content: [{ type: 'text', text: e.message }] }))
      expect(r.isError).toBe(true)
      expect(await entriesOn('2026-11-19')).toHaveLength(0)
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
      const date = '2026-11-20'
      await callTool(writer, 'log_quick_entry', { date, meal: 'lunch', name: 'Japanese mackerel bento', energy_kcal: 600, protein_g: 45 })
      const r = await callTool(reader, 'get_day', { date })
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
      expect(r.data.entries[0].date).toBe('2026-12-15')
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

    it('a retried log whose answer could not be stored is not saved twice', async () => {
      const args = { date: '2026-10-02', meal: 'lunch', name: 'Curry', energy_kcal: 750, request_id: 'atomic-1' }
      await h.db.execute(sql`create or replace function test_refuse_store() returns trigger language plpgsql as $$ begin raise exception 'store refused'; end $$`)
      await h.db.execute(sql`create trigger test_refuse_store before update on idempotency_keys for each row execute function test_refuse_store()`)
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {}) // the refused store is logged
      try {
        expect((await callTool(writer, 'log_quick_entry', args)).isError).toBe(true)
        expect(await entriesOn('2026-10-02')).toHaveLength(0)
      } finally {
        logged.mockRestore()
        await h.db.execute(sql`drop trigger if exists test_refuse_store on idempotency_keys`)
        await h.db.execute(sql`drop function if exists test_refuse_store()`)
      }
      const again = await callTool(writer, 'log_quick_entry', args)
      expect(again.isError, again.text).toBe(false)
      expect(again.data.saved).toBe(true)
      expect(await entriesOn('2026-10-02')).toHaveLength(1)
    })

    it('every tool with request_id saves its change and answers a retry from the stored answer', async () => {
      resetRateLimits() // 16 changes: within the hourly write limit whatever ran before, and after
      const D2 = '2026-10-03'
      const twice = async (c: Client, tool: string, args: Record<string, unknown>) => {
        const a = await callTool(c, tool, args)
        expect(a.isError, `${tool}: ${a.text}`).toBe(false)
        const b = await callTool(c, tool, args)
        expect(b.data, tool).toMatchObject({ replayed: true })
        return a.data
      }
      const quick = await twice(writer, 'log_quick_entry', { date: D2, meal: 'lunch', name: 'Dal', energy_kcal: 400, request_id: 'every-quick' })
      const id = quick.entries[0].id
      await twice(writer, 'log_foods', { date: D2, meal: 'breakfast', items: [{ food_id: oats, amount: 40, unit: 'g' }], request_id: 'every-foods' })
      const edited = await twice(writer, 'update_diary_entry', { id, portion_factor: 0.5, request_id: 'every-update' })
      expect(edited.entry.amount).toBe(0.5)
      await twice(writer, 'copy_diary_entries', { entry_ids: [id], to_date: D2, to_meal: 'dinner', request_id: 'every-copy' })
      const meal = await twice(writer, 'save_meal', { name: 'Dal meal', entry_ids: [id], request_id: 'every-save-meal' })
      await twice(writer, 'log_saved_meal', { id: meal.meal.id, date: D2, meal: 'snacks', request_id: 'every-log-meal' })
      const food = await twice(cataloguer, 'save_custom_food', { name: 'Every granola', per: '100g', energy_kcal: 450, request_id: 'every-food-new' })
      await twice(cataloguer, 'save_custom_food', { id: food.food.id, name: 'Every granola', per: '100g', energy_kcal: 460, request_id: 'every-food-edit' })
      expect((await entriesOn(D2)).map((e) => e.mealSlot).sort()).toEqual(['breakfast', 'dinner', 'lunch', 'snacks'])
      resetRateLimits()
    })

    it('dry_run shows what would be saved and saves nothing', async () => {
      const r = await callTool(writer, 'log_foods', { date: '2026-12-05', meal: 'breakfast', items: [{ food_id: oats, amount: 80, unit: 'g' }], dry_run: true })
      expect(r.data).toMatchObject({ saved: false, dry_run: true })
      expect(r.data.entries[0].nutrients.energy_kcal).toBe(303)
      expect(await entriesOn('2026-12-05')).toHaveLength(0)
    })
  })

  describe('foods, edits, copies', () => {
    /** One cup of oats on its own day: an entry for the edit and copy tests. */
    const cupOfOats = async (date: string) => (await callTool(writer, 'log_foods', { date, meal: 'breakfast', items: [{ food_id: oats, amount: 1, unit: 'serving:cup' }] })).data.entries[0].id as string
    it('log_foods logs several foods at once, all or none', async () => {
      const r = await callTool(writer, 'log_foods', { date: '2026-12-06', meal: 'breakfast', items: [{ food_id: oats, amount: 1, unit: 'serving:cup' }, { food_id: oats, amount: 20, unit: 'g' }] })
      expect(r.data.entries).toHaveLength(2)
      expect(r.data.entries[0].nutrients.energy_kcal).toBe(Math.round(379 * 0.81))
      const bad = await callTool(writer, 'log_foods', { date: '2026-12-07', meal: 'breakfast', items: [{ food_id: oats, amount: 50, unit: 'g' }, { food_id: '00000000-0000-0000-0000-000000000000', amount: 1, unit: 'g' }] })
      expect(bad.isError).toBe(true)
      expect(await entriesOn('2026-12-07')).toHaveLength(0)
    })

    it('a unit the food cannot use is an error that lists the units it can', async () => {
      const r = await callTool(writer, 'log_foods', { date: '2026-12-07', meal: 'breakfast', items: [{ food_id: oats, amount: 1, unit: 'cup' }] })
      expect(r.isError).toBe(true)
    })

    it('"I only ate half": portion_factor halves the entry', async () => {
      const r = await callTool(writer, 'update_diary_entry', { id: await cupOfOats('2026-11-21'), portion_factor: 0.5 })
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
      const r = await callTool(writer, 'update_diary_entry', { id: await cupOfOats('2026-11-22'), meal: 'snacks', date: '2026-12-09', note: 'with cinnamon' })
      expect(r.data.entry).toMatchObject({ meal: 'snacks', date: '2026-12-09', note: 'with cinnamon' })
    })

    it('cannot touch someone else\'s entry', async () => {
      const r = await callTool(writer, 'update_diary_entry', { id: bobEntry, portion_factor: 2 })
      expect(r.text).toMatch(/^not_found/)
    })

    it('copy_diary_entries duplicates one entry, or copies a whole day', async () => {
      const id = await cupOfOats('2026-11-23')
      await cupOfOats('2026-11-24')
      await cupOfOats('2026-11-24')
      const one = await callTool(writer, 'copy_diary_entries', { entry_ids: [id], to_date: '2026-12-10' })
      expect(one.data.entries).toHaveLength(1)
      const all = await callTool(writer, 'copy_diary_entries', { from_date: '2026-11-24', to_date: '2026-12-11' })
      expect(all.data.entries).toHaveLength(2)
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

  describe('edits that must not lose or skip anything', () => {
    it('refuses inherited names such as toString in other', async () => {
      for (const other of [{ toString: 1 }, { constructor: 2 }]) {
        const r = await callTool(writer, 'log_quick_entry', { date: '2027-01-20', meal: 'lunch', name: 'Inherited', energy_kcal: 100, other })
        expect(r.isError).toBe(true)
        expect(r.text).toMatch(/^invalid_nutrient/)
      }
      expect(await entriesOn('2027-01-20')).toHaveLength(0)
    })

    it('null in other makes a further nutrient unknown again', async () => {
      const date = '2027-01-21'
      const q = await callTool(writer, 'log_quick_entry', { date, meal: 'lunch', name: 'Iron bowl', energy_kcal: 300, other: { iron_mg: 3 } })
      const id = q.data.entries[0].id
      expect((await callTool(reader, 'get_diary_entry', { id })).data.entry.nutrients.iron_mg).toBe(3)
      const u = await callTool(writer, 'update_diary_entry', { id, other: { iron_mg: null } })
      expect(u.isError).toBe(false)
      const e = (await callTool(reader, 'get_diary_entry', { id })).data.entry
      expect(e.nutrients).not.toHaveProperty('iron_mg')
      expect(e.nutrients.energy_kcal).toBe(300)
    })

    it('an entry from a removed meal is not silently skipped', async () => {
      const date = '2027-01-22'
      const q = await callTool(writer, 'log_quick_entry', { date, meal: 'lunch', name: 'Old brunch', energy_kcal: 250 })
      const id = q.data.entries[0].id
      await h.db.update(diaryEntries).set({ mealSlot: 'brunch' }).where(eq(diaryEntries.id, id))
      const refused = await callTool(writer, 'copy_diary_entries', { entry_ids: [id], to_date: '2027-01-23' })
      expect(refused.isError).toBe(true)
      expect(refused.text).toMatch(/^unknown_meal/)
      expect(await entriesOn('2027-01-23')).toHaveLength(0)
      const ok = await callTool(writer, 'copy_diary_entries', { entry_ids: [id], to_date: '2027-01-23', to_meal: 'lunch' })
      expect(ok.isError).toBe(false)
      expect(await entriesOn('2027-01-23')).toHaveLength(1)
    })

    it('editing a food keeps what the edit does not mention', async () => {
      const [user] = await h.db.select().from(users).where(eq(users.id, alice.id))
      const made = await contributeFood(h.db, user as never, { name: 'Muesli', brand: 'B', category: 'Cereal', basisUnit: 'g', nutrients: { energy: 400, protein: 10 }, servings: [{ label: 'bowl', quantity: 60, unit: 'g' }], packageQuantity: 500, density: 0.5 })
      const r = await callTool(cataloguer, 'save_custom_food', { id: made.id, name: 'Muesli', per: '100g', energy_kcal: 410 })
      expect(r.isError).toBe(false)
      const [row] = await h.db.select().from(foods).where(eq(foods.id, made.id))
      expect(row).toMatchObject({ category: 'Cereal', density: 0.5, packageQuantity: 500, brand: 'B', nutrients: { energy: 410, protein: 10 } })
      expect(row.servings).toHaveLength(1)
      const c = await callTool(cataloguer, 'save_custom_food', { id: made.id, name: 'Muesli', per: '100g', brand: null, protein_g: null })
      expect(c.isError).toBe(false)
      const [cleared] = await h.db.select().from(foods).where(eq(foods.id, made.id))
      expect(cleared.brand).toBeNull()
      expect(cleared.nutrients).toEqual({ energy: 410 })
      expect(cleared.servings).toHaveLength(1)
      const s = await callTool(cataloguer, 'save_custom_food', { id: made.id, name: 'Muesli', per: '100g', servings: [] })
      expect(s.isError).toBe(false)
      expect((await h.db.select().from(foods).where(eq(foods.id, made.id)))[0].servings).toEqual([])
    })

    it('editing a food keeps each stored serving in its own unit, and the basis and name when left out', async () => {
      const [user] = await h.db.select().from(users).where(eq(users.id, alice.id))
      const made = await contributeFood(h.db, user as never, { name: 'Iced tea', basisUnit: 'g', density: 1.02, nutrients: { energy: 30 }, servings: [{ label: 'glass', quantity: 250, unit: 'ml' }] })
      const stored = async () => (await h.db.select().from(foods).where(eq(foods.id, made.id)))[0]
      const r = await callTool(cataloguer, 'save_custom_food', { id: made.id, name: 'Iced tea', per: '100g', energy_kcal: 31 })
      expect(r.isError).toBe(false)
      expect(await stored()).toMatchObject({ basisUnit: 'g', servings: [{ label: 'glass', quantity: 250, unit: 'ml' }] })
      const p = await callTool(cataloguer, 'save_custom_food', { id: made.id, energy_kcal: 32 })
      expect(p.isError).toBe(false)
      expect(await stored()).toMatchObject({ name: 'Iced tea', basisUnit: 'g', nutrients: { energy: 32 }, servings: [{ label: 'glass', quantity: 250, unit: 'ml' }] })
      // an ml food stays one too: leaving per out never switches it to grams
      const juice = await contributeFood(h.db, user as never, { name: 'Juice', basisUnit: 'ml', nutrients: { energy: 45 }, servings: [] })
      expect((await callTool(cataloguer, 'save_custom_food', { id: juice.id, energy_kcal: 46 })).isError).toBe(false)
      expect((await h.db.select().from(foods).where(eq(foods.id, juice.id)))[0]).toMatchObject({ name: 'Juice', basisUnit: 'ml', nutrients: { energy: 46 } })
      // a new food still needs both
      const noPer = await callTool(cataloguer, 'save_custom_food', { name: 'Loose', energy_kcal: 100 })
      expect(noPer.isError).toBe(true)
      expect(noPer.text).toMatch(/^invalid_input/)
      expect((await callTool(cataloguer, 'save_custom_food', { per: '100g', energy_kcal: 100 })).text).toMatch(/^invalid_input/)
    })

    it('changing a food\'s basis replaces its label values', async () => {
      const [user] = await h.db.select().from(users).where(eq(users.id, alice.id))
      const made = await contributeFood(h.db, user as never, { name: 'Oat drink', basisUnit: 'g', nutrients: { energy: 100, protein: 10 }, servings: [{ label: 'glass', quantity: 200, unit: 'g' }], packageQuantity: 1000 })
      const stored = async () => (await h.db.select().from(foods).where(eq(foods.id, made.id)))[0]
      const missing = await callTool(cataloguer, 'save_custom_food', { id: made.id, per: '100ml' })
      expect(missing.isError).toBe(true)
      expect(missing.text).toMatch(/^invalid_input/)
      expect(missing.text).toMatch(/energy_kcal/)
      expect(await stored()).toMatchObject({ basisUnit: 'g', nutrients: { energy: 100, protein: 10 } })
      const r = await callTool(cataloguer, 'save_custom_food', { id: made.id, per: '100ml', energy_kcal: 50 })
      expect(r.isError).toBe(false)
      expect(await stored()).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 50 }, servings: [], packageQuantity: null })
    })

    it('a food stored per serving is refused without per, and a basis change with it', async () => {
      const [user] = await h.db.select().from(users).where(eq(users.id, alice.id))
      const made = await contributeFood(h.db, user as never, { name: 'Imported bar', basisUnit: 'g', nutrients: { energy: 180, protein: 4 }, servings: [] })
      await h.db.update(foods).set({ basisUnit: 'serving' }).where(eq(foods.id, made.id))
      const stored = async () => (await h.db.select().from(foods).where(eq(foods.id, made.id)))[0]
      for (const edit of [{ name: 'X' }, { energy_kcal: 260 }]) {
        const r = await callTool(cataloguer, 'save_custom_food', { id: made.id, ...edit })
        expect(r.isError).toBe(true)
        expect(r.text).toMatch(/^invalid_input/)
        expect(r.text).toMatch(/per serving/)
        expect(await stored()).toMatchObject({ name: 'Imported bar', basisUnit: 'serving', nutrients: { energy: 180, protein: 4 } })
      }
      const ok = await callTool(cataloguer, 'save_custom_food', { id: made.id, per: '100g', energy_kcal: 260 })
      expect(ok.isError).toBe(false)
      expect(await stored()).toMatchObject({ basisUnit: 'g', nutrients: { energy: 260 } })
    })

    it('entry ids in capitals work for copying and saving a meal', async () => {
      const made = await callTool(writer, 'log_quick_entry', { date: '2027-02-11', meal: 'lunch', name: 'Capital soup', energy_kcal: 150 })
      const id = made.data.entry?.id ?? (await entriesOn('2027-02-11'))[0].id
      const copy = await callTool(writer, 'copy_diary_entries', { entry_ids: [id.toUpperCase()], to_date: '2027-02-12', to_meal: 'lunch' })
      expect(copy.isError).toBe(false)
      expect(await entriesOn('2027-02-12')).toHaveLength(1)
      const meal = await callTool(writer, 'save_meal', { name: 'Capital soup', entry_ids: [id.toUpperCase()] })
      expect(meal.isError).toBe(false)
    })

    it('search_food_online needs at least two characters, and a refusal costs no rate limit', async () => {
      try {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ products: [] }))))
        for (let i = 0; i < 12; i++) {
          const r = await callTool(writer, 'search_food_online', { query: '茶' })
          expect(r.isError).toBe(true)
          expect(r.text).toMatch(/query/) // refused by the input schema, before the tool runs
        }
        expect((await callTool(writer, 'search_food_online', { query: 'tea' })).isError).toBe(false)
      } finally {
        vi.unstubAllGlobals()
        resetRateLimits()
      }
    })

    it('a whole-day copy says which entries it left out (their meal no longer exists)', async () => {
      const from = '2027-01-24'
      await callTool(writer, 'log_quick_entry', { date: from, meal: 'lunch', name: 'Soup', energy_kcal: 200 })
      const old = await callTool(writer, 'log_quick_entry', { date: from, meal: 'lunch', name: 'Old brunch', energy_kcal: 250 })
      await h.db.update(diaryEntries).set({ mealSlot: 'brunch' }).where(eq(diaryEntries.id, old.data.entries[0].id))
      const r = await callTool(writer, 'copy_diary_entries', { from_date: from, to_date: '2027-01-25' })
      expect(r.isError).toBe(false)
      expect(r.data.entries.map((e: { name: string }) => e.name)).toEqual(['Soup'])
      expect(r.data.skipped).toBe(1)
      expect(r.data.skipped_note).toMatch(/to_meal/)
      // only such entries: nothing could be copied, which is refused like the entry_ids path
      const only = '2027-01-26'
      const o = await callTool(writer, 'log_quick_entry', { date: only, meal: 'lunch', name: 'Old brunch', energy_kcal: 250 })
      await h.db.update(diaryEntries).set({ mealSlot: 'brunch' }).where(eq(diaryEntries.id, o.data.entries[0].id))
      const refused = await callTool(writer, 'copy_diary_entries', { from_date: only, to_date: '2027-01-27' })
      expect(refused.isError).toBe(true)
      expect(refused.text).toMatch(/^unknown_meal.*to_meal/)
      // with to_meal nothing is left out
      const moved = await callTool(writer, 'copy_diary_entries', { from_date: only, to_date: '2027-01-27', to_meal: 'lunch' })
      expect(moved.data.entries).toHaveLength(1)
      expect(moved.data).not.toHaveProperty('skipped')
    })
  })

  describe('the app shows what the assistant wrote', () => {
    it('Today\'s data has the entry, with the same totals', async () => {
      const date = '2026-11-25'
      await callTool(writer, 'log_quick_entry', { date, meal: 'lunch', name: 'Japanese mackerel bento', energy_kcal: 600, protein_g: 45 })
      const r = await call(day, 'GET', '/x', { cookie: alice.cookie, params: { date } })
      const lunch = r.json.meals.find((m: { id: string }) => m.id === 'lunch')
      expect(lunch.entries.map((e: { name: string }) => e.name)).toContain('Japanese mackerel bento')
      const viaMcp = await callTool(reader, 'get_day', { date })
      expect(viaMcp.data.totals.energy_kcal).toBe(Math.round(r.json.totals.combined.totals.energy))
    })
  })
})

// Deleting (its own permission, confirm required, all or nothing, the deleted entries come back
// for an undo), changing targets (its own permission, partial changes), and what is left of the
// day's targets.
describe('deleting and targets', () => {
  const env = { ...process.env }
  let h: Awaited<ReturnType<typeof freshDb>>
  let alice: Awaited<ReturnType<typeof signUp>>
  let bob: Awaited<ReturnType<typeof signUp>>
  let writer: Client, deleter: Client, planner: Client
  const D = '2026-12-15'

  const quick = (cookie: string, name: string, nutrients: Record<string, number>, date = D, mealSlot = 'lunch') =>
    call(add, 'POST', '/x', { cookie, body: { date, mealSlot, amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name, nutrients } } }).then((r) => r.json.entry.id as string)

  beforeAll(async () => {
    enableMcp()
    h = await freshDb()
    alice = await signUp('alice')
    bob = await signUp('bob')
    await call(putTargets, 'PUT', '/x', { cookie: alice.cookie, body: { effectiveFrom: '2026-12-01', targets: { energy: 2400, protein: 160, carbohydrate: 250, fat: 80 } } })
    writer = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write'])).access_token)
    deleter = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write', 'nutrition:delete'])).access_token)
    planner = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'targets:write'])).access_token)
    resetRateLimits()
  })
  afterAll(async () => {
    await Promise.all([writer, deleter, planner].map((c) => c?.close()))
    process.env = { ...env }
    resetConfig()
    await h.close()
  })

  describe('deleting', () => {
    it('a connection allowed to log but not to delete has no delete tools, and cannot delete', async () => {
      const id = await quick(alice.cookie, 'Kept', { energy: 100 })
      const names = (await writer.listTools()).tools.map((t) => t.name)
      expect(names).not.toContain('delete_diary_entries')
      expect(names).not.toContain('delete_saved_meal')
      const r = await writer.callTool({ name: 'delete_diary_entries', arguments: { ids: [id], confirm: true } }).catch((e: Error) => ({ isError: true, e }))
      expect(r.isError).toBe(true)
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, id))).toHaveLength(1)
    })

    it('ids are matched whatever their letter case', async () => {
      const id = await quick(alice.cookie, 'Upper case', { energy: 100 }, '2027-02-10')
      const got = await callTool(deleter, 'get_diary_entry', { id: id.toUpperCase() })
      expect(got.isError).toBe(false)
      expect(got.data.entry.id).toBe(id)
      const del = await callTool(deleter, 'delete_diary_entries', { ids: [id.toUpperCase(), id], confirm: true })
      expect(del.isError).toBe(false)
      expect(del.data.deleted).toEqual([expect.objectContaining({ id })])
    })

    it('is marked destructive and needs confirm: true', async () => {
      const t = (await deleter.listTools()).tools.find((x) => x.name === 'delete_diary_entries')!
      expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
      const id = await quick(alice.cookie, 'Still here', { energy: 100 })
      expect((await callTool(deleter, 'delete_diary_entries', { ids: [id] })).isError).toBe(true)
      expect((await callTool(deleter, 'delete_diary_entries', { ids: [id], confirm: false })).isError).toBe(true)
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, id))).toHaveLength(1)
    })

    it('removes the duplicate, answers with what was deleted and the new day totals; the app agrees', async () => {
      const a = await quick(alice.cookie, 'Croissant', { energy: 230, protein: 5 }, '2026-12-14', 'breakfast')
      const b = await quick(alice.cookie, 'Croissant', { energy: 230, protein: 5 }, '2026-12-14', 'breakfast')
      const r = await callTool(deleter, 'delete_diary_entries', { ids: [b], confirm: true })
      expect(r.data.deleted).toEqual([expect.objectContaining({ id: b, name: 'Croissant', meal: 'breakfast', date: '2026-12-14', amount: 1, unit: 'serving', nutrients: { energy_kcal: 230, protein_g: 5 } })])
      expect(r.data.days[0]).toMatchObject({ date: '2026-12-14', totals: { energy_kcal: 230 } })
      const app = await call(day, 'GET', '/x', { cookie: alice.cookie, params: { date: '2026-12-14' } })
      expect(app.json.meals.flatMap((m: { entries: { id: string }[] }) => m.entries.map((e) => e.id))).toEqual([a])
    })

    it('all or nothing: one id that is not this person\'s stops the whole delete', async () => {
      const mine = await quick(alice.cookie, 'Mine', { energy: 100 })
      const theirs = await quick(bob.cookie, 'Theirs', { energy: 100 })
      const r = await callTool(deleter, 'delete_diary_entries', { ids: [mine, theirs], confirm: true })
      expect(r.text).toMatch(/^not_found/)
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, mine))).toHaveLength(1)
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, theirs))).toHaveLength(1)
    })

    it('all or nothing also when one entry is removed by another request in between', async () => {
      const date = '2027-01-10'
      const a = await quick(alice.cookie, 'Race A', { energy: 100 }, date)
      const b = await quick(alice.cookie, 'Race B', { energy: 100 }, date)
      // the delete of "Race B" finds nothing to remove, as if another request had removed it first
      await h.db.execute(sql`create function race_skip() returns trigger language plpgsql as $$ begin if old.name = 'Race B' then return null; end if; return old; end $$`)
      await h.db.execute(sql`create trigger race_skip before delete on diary_entries for each row execute function race_skip()`)
      try {
        const r = await callTool(deleter, 'delete_diary_entries', { ids: [a, b], confirm: true })
        expect(r.text).toMatch(/^not_found/)
      } finally {
        await h.db.execute(sql`drop trigger race_skip on diary_entries`)
        await h.db.execute(sql`drop function race_skip()`)
      }
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, a))).toHaveLength(1)
    })

    it('a failed plan clean-up keeps the saved meal, so the delete can be retried', async () => {
      const e = await quick(alice.cookie, 'Plan oats', { energy: 300 }, '2027-01-11', 'breakfast')
      const s = await callTool(deleter, 'save_meal', { name: 'Plan oats', entry_ids: [e] })
      const mealId = s.data.meal.id as string
      expect((await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { mealPlan: [{ id: 'p1', mealId, slot: 'breakfast', days: [1] }] } } })).status).toBe(200)
      const planOf = async () => (await h.db.select({ s: users.settings }).from(users).where(eq(users.id, alice.id)))[0].s.mealPlan ?? []
      expect(await planOf()).toHaveLength(1)
      await h.db.execute(sql`create function plan_fail() returns trigger language plpgsql as $$ begin raise exception 'plan down'; end $$`)
      await h.db.execute(sql`create trigger plan_fail before update on users for each row execute function plan_fail()`)
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      try {
        const r = await callTool(deleter, 'delete_saved_meal', { id: mealId, confirm: true })
        expect(r.isError).toBe(true)
      } finally {
        logged.mockRestore()
        await h.db.execute(sql`drop trigger plan_fail on users`)
        await h.db.execute(sql`drop function plan_fail()`)
      }
      expect((await callTool(deleter, 'list_saved_meals', {})).data.items.map((m: { id: string }) => m.id)).toContain(mealId)
      const retry = await callTool(deleter, 'delete_saved_meal', { id: mealId, confirm: true })
      expect(retry.isError, retry.text).toBe(false)
      expect(await planOf()).toEqual([])
    })

    it('the same request_id answers a repeated delete with what was deleted', async () => {
      const id = await quick(alice.cookie, 'Once only', { energy: 100 }, '2027-01-12')
      const first = await callTool(deleter, 'delete_diary_entries', { ids: [id], confirm: true, request_id: 'del-entry-1' })
      expect(first.isError, first.text).toBe(false)
      const again = await callTool(deleter, 'delete_diary_entries', { ids: [id], confirm: true, request_id: 'del-entry-1' })
      expect(again.isError, again.text).toBe(false)
      expect(again.data).toMatchObject({ replayed: true })
      expect(again.data.deleted[0].id).toBe(id)

      const e = await quick(alice.cookie, 'Meal source', { energy: 100 }, '2027-01-12')
      const s = await callTool(deleter, 'save_meal', { name: 'Once meal', entry_ids: [e] })
      const args = { id: s.data.meal.id, confirm: true, request_id: 'del-meal-1' }
      const m1 = await callTool(deleter, 'delete_saved_meal', args)
      expect(m1.isError, m1.text).toBe(false)
      const m2 = await callTool(deleter, 'delete_saved_meal', args)
      expect(m2.isError, m2.text).toBe(false)
      expect(m2.data).toMatchObject({ replayed: true })
      expect(m2.data.deleted.id).toBe(s.data.meal.id)
    })

    it('delete_saved_meal removes a saved meal, not the entries it was made from', async () => {
      const e = await quick(alice.cookie, 'Oats', { energy: 300 }, '2026-12-13', 'breakfast')
      const s = await callTool(deleter, 'save_meal', { name: 'Oats', entry_ids: [e] })
      const r = await callTool(deleter, 'delete_saved_meal', { id: s.data.meal.id, confirm: true })
      expect(r.data).toMatchObject({ deleted: { id: s.data.meal.id, name: 'Oats' } })
      expect((await callTool(deleter, 'list_saved_meals', {})).data.items).toHaveLength(0)
      expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, e))).toHaveLength(1)
    })
  })

  describe('targets', () => {
    /** A person of its own with the usual targets from 2026-12-01, and a connection that may change them. */
    const planned = async () => {
      resetRateLimits()
      const p = await signUp('planner')
      await call(putTargets, 'PUT', '/x', { cookie: p.cookie, body: { effectiveFrom: '2026-12-01', targets: { energy: 2400, protein: 160, carbohydrate: 250, fat: 80 } } })
      return mcpClient(mcpPost, (await mcpToken(h.db, p.id, ['nutrition:read', 'targets:write'])).access_token)
    }
    it('needs its own permission', async () => {
      expect((await deleter.listTools()).tools.map((t) => t.name)).not.toContain('update_targets')
    })

    it('changes only what is named; null removes a target; from today on unless a day is given', async () => {
      const planner = await planned()
      const r = await callTool(planner, 'update_targets', { protein_g: 180, fat_g: null, effective_from: '2026-12-10', confirm: true })
      expect(r.isError).toBe(false)
      expect(r.data.before).toMatchObject({ energy_kcal: 2400, protein_g: 160, fat_g: 80 })
      expect(r.data.targets).toEqual({ energy_kcal: 2400, protein_g: 180, carbohydrate_g: 250 })
      const t = await callTool(planner, 'get_targets', { date: '2026-12-12' })
      expect(t.data.base).toEqual({ energy_kcal: 2400, protein_g: 180, carbohydrate_g: 250 })
      const earlier = await callTool(planner, 'get_targets', { date: '2026-12-05' })
      expect(earlier.data.base.protein_g).toBe(160)
      await planner.close()
    })

    it('a change dated back keeps later changes to other targets', async () => {
      const planner = await planned()
      await callTool(planner, 'update_targets', { energy_kcal: 1800, effective_from: '2026-12-12', confirm: true })
      const r = await callTool(planner, 'update_targets', { protein_g: 170, effective_from: '2026-12-11', confirm: true })
      expect(r.isError).toBe(false)
      expect((await callTool(planner, 'get_targets', { date: '2026-12-11' })).data.base).toMatchObject({ energy_kcal: 2400, protein_g: 170 })
      expect((await callTool(planner, 'get_targets', { date: '2026-12-13' })).data.base).toMatchObject({ energy_kcal: 1800, protein_g: 170 })
      await planner.close()
    })

    it('a change dated back needs confirm: true and says which versions it changed; it is marked destructive', async () => {
      const planner = await planned()
      const t = (await planner.listTools()).tools.find((x) => x.name === 'update_targets')!
      expect(t.annotations?.destructiveHint).toBe(true)
      // a later version to be changed too (the targets set 2026-12-01, and this one)
      expect((await callTool(planner, 'update_targets', { water_ml: 2500, effective_from: '2026-12-09', confirm: true })).isError).toBe(false)
      const no = await callTool(planner, 'update_targets', { fibre_g: 30, effective_from: '2026-12-02' })
      expect(no.isError).toBe(true)
      expect(no.text).toMatch(/^confirm_required/)
      const yes = await callTool(planner, 'update_targets', { fibre_g: 30, effective_from: '2026-12-02', confirm: true })
      expect(yes.data.changed_versions).toEqual(['2026-12-02', '2026-12-09'])
      await planner.close()
    })

    it('update_targets is not marked idempotent', async () => {
      const t = (await planner.listTools()).tools.find((x) => x.name === 'update_targets')!
      expect(t.annotations?.idempotentHint).toBe(false)
    })

    it('refuses an empty change and impossible values', async () => {
      expect((await callTool(planner, 'update_targets', {})).isError).toBe(true)
      expect((await callTool(planner, 'update_targets', { energy_kcal: 50000 })).isError).toBe(true)
    })
  })

  describe('remaining', () => {
    // a person of its own: the targets tests above change alice's
    let carol: Awaited<ReturnType<typeof signUp>>
    let carolClient: Client
    beforeAll(async () => {
      carol = await signUp('carol')
      await call(putTargets, 'PUT', '/x', { cookie: carol.cookie, body: { effectiveFrom: '2026-12-01', targets: { energy: 2400, protein: 180, carbohydrate: 250 } } })
      carolClient = await mcpClient(mcpPost, (await mcpToken(h.db, carol.id, ['nutrition:read', 'nutrition:write'])).access_token)
    })
    afterAll(() => carolClient?.close())

    it('get_day says what is left of each target; a value some entries lack is an upper bound', async () => {
      const date = '2026-12-20'
      await quick(carol.cookie, 'Bento', { energy: 600, protein: 45 }, date)
      await quick(carol.cookie, 'Rice', { energy: 300, protein: 6, carbohydrate: 66 }, date, 'dinner')
      const r = await callTool(carolClient, 'get_day', { date })
      expect(r.data.remaining.energy_kcal).toEqual({ target: 2400, consumed: 900, remaining: 1500, percent: 38, partial: false })
      expect(r.data.remaining.protein_g).toMatchObject({ target: 180, consumed: 51, remaining: 129 })
      expect(r.data.remaining.carbohydrate_g).toMatchObject({ consumed: 66, partial: true })
    })

    it('a log answer carries the new remaining too', async () => {
      const r = await callTool(carolClient, 'log_quick_entry', { date: '2026-12-21', meal: 'lunch', name: 'Salad', energy_kcal: 400, protein_g: 30 })
      expect(r.data.day.remaining.protein_g).toMatchObject({ consumed: 30, remaining: 150 })
    })

    it('get_day says the completeness fields describe food only when supplements count', async () => {
      const dora = await signUp('dora')
      await h.db.insert(supplementIntakes).values({
        userId: dora.id, date: '2027-01-14', servings: 1, countsTowardTotals: true, nutrients: { protein: 5 },
        snapshot: { supplementId: 'none', brand: null, name: 'Whey', category: 'protein', servingQuantity: 1, servingUnit: 'scoop', servingWeightG: null, barcode: null, source: 'custom', license: 'user', ingredients: [] },
      })
      await quick(dora.cookie, 'Toast', { energy: 200 }, '2027-01-14')
      const c = await mcpClient(mcpPost, (await mcpToken(h.db, dora.id, ['nutrition:read', 'nutrition:write'])).access_token)
      const r = await callTool(c, 'get_day', { date: '2027-01-14' })
      expect(r.data.supplements_included).toBe(true)
      expect(r.data.completeness_note).toMatch(/food entries only/)
      const w = await callTool(c, 'log_quick_entry', { date: '2027-01-14', meal: 'dinner', name: 'Soup', energy_kcal: 100 })
      expect(w.data.day).toMatchObject({ supplements_included: true, totals_food_only: expect.any(Object) })
      expect(w.data.day.completeness_note).toMatch(/food entries only/)
      await c.close()
    })

    it('get_day gives what is left of the water target', async () => {
      const [{ id: water }] = await upsertFoods(h.db, [{
        source: 'usda', sourceId: 'water', name: 'Water', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'ml',
        nutrients: { energy: 0 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
        ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
        qualityFlags: [], sourceUpdatedAt: null,
      }])
      const erin = await signUp('erin')
      const c = await mcpClient(mcpPost, (await mcpToken(h.db, erin.id, ['nutrition:read', 'targets:write'])).access_token)
      await callTool(c, 'update_targets', { water_ml: 2000, effective_from: '2027-01-12' })
      await call(add, 'POST', '/x', { cookie: erin.cookie, body: { date: '2027-01-12', mealSlot: 'drinks', foodId: water, amount: 500, unit: 'ml' } })
      const r = await callTool(c, 'get_day', { date: '2027-01-12' })
      expect(r.data.remaining.water_ml).toEqual({ target: 2000, consumed: 500, remaining: 1500, percent: 25, partial: false })
      await c.close()
    })

    it('remaining gives targets as stored and water in whole ml', async () => {
      const [{ id: water }] = await upsertFoods(h.db, [{
        source: 'usda', sourceId: 'water-2', name: 'Water', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'ml',
        nutrients: { energy: 0 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
        ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
        qualityFlags: [], sourceUpdatedAt: null,
      }])
      // carol's later targets (her other days here are in December)
      await call(putTargets, 'PUT', '/x', { cookie: carol.cookie, body: { effectiveFrom: '2027-01-15', targets: { energy: 2400.5, water: 2000.5 } } })
      await quick(carol.cookie, 'Bento', { energy: 1000 }, '2027-01-15')
      await call(add, 'POST', '/x', { cookie: carol.cookie, body: { date: '2027-01-15', mealSlot: 'drinks', foodId: water, amount: 333.3, unit: 'ml' } })
      const r = await callTool(carolClient, 'get_day', { date: '2027-01-15' })
      expect(r.data.remaining.energy_kcal.target).toBe(r.data.targets.energy_kcal)
      expect(r.data.remaining.energy_kcal.target).toBe(2400.5)
      // the day's ml are whole already; a fractional water target must not make remaining fractional
      expect(r.data.remaining.water_ml).toMatchObject({ target: 2000.5, consumed: 333, remaining: 1668 })
    })

    it('fractional targets come back as stored', async () => {
      const fay = await signUp('fay')
      const c = await mcpClient(mcpPost, (await mcpToken(h.db, fay.id, ['nutrition:read', 'targets:write'])).access_token)
      const r = await callTool(c, 'update_targets', { sugars_g: 12.5, effective_from: '2027-01-10' })
      expect(r.data.targets.sugars_g).toBe(12.5)
      expect((await callTool(c, 'get_targets', { date: '2027-01-10' })).data.base.sugars_g).toBe(12.5)
      expect((await callTool(c, 'get_day', { date: '2027-01-10' })).data.remaining.sugars_g.target).toBe(12.5)
      await c.close()
    })
  })
})
