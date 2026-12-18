import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { appConfig, foods, supplements } from '@/db/schema'
import { call, freshDb, signUp } from '../helpers'
import { GET as search, POST as contribute } from '@/app/api/v1/foods/route'
import { GET as categories } from '@/app/api/v1/foods/categories/route'
import { GET as recent } from '@/app/api/v1/foods/recent/route'
import { GET as sources } from '@/app/api/v1/sources/route'
import { PATCH as toggle } from '@/app/api/v1/admin/sources/route'
import { POST as externalSearch } from '@/app/api/v1/foods/external-search/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { GET as supplementsList } from '@/app/api/v1/supplements/route'
import { GET as supplementBarcode } from '@/app/api/v1/supplements/barcode/[code]/route'
import { GET as dsldSearch } from '@/app/api/v1/supplements/dsld/route'
import { POST as dsldImport } from '@/app/api/v1/supplements/dsld/[labelId]/route'
import { clearBarcodeCaches, lookupBarcode, upsertFoods } from '@/modules/foods/service'
import { resetSourceSettingsCache } from '@/modules/sources/settings'
import { resetRateLimits } from '@/server/ratelimit'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let admin: Awaited<ReturnType<typeof signUp>>
let alice: Awaited<ReturnType<typeof signUp>>

const base = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda',
  sourceId: '1',
  name: 'X',
  brand: null,
  category: null,
  barcode: null,
  barcodeAliases: [],
  basisUnit: 'g',
  nutrients: {},
  nutrientFlags: {},
  density: null,
  servings: [],
  defaultServingId: null,
  packageQuantity: null,
  packageUnit: null,
  ingredientsText: null,
  imageUrl: null,
  imageLicense: null,
  license: 'CC0-1.0',
  attribution: 'USDA',
  sourceUrl: null,
  language: 'en',
  qualityFlags: [],
  sourceUpdatedAt: null,
  ...o,
})

const names = async (q: string, cookie: string) =>
  (await call(search, 'GET', `/api/v1/foods?q=${encodeURIComponent(q)}`, { cookie })).json.items.map((f: { name: string }) => f.name)

async function setSource(id: string, enabled: boolean) {
  const r = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: admin.cookie, body: { id, enabled } })
  expect(r.status, JSON.stringify(r.json)).toBe(200)
}

beforeAll(async () => {
  h = await freshDb()
  admin = await signUp('admin')
  alice = await signUp('alice')
  await upsertFoods(h.db, [
    base({ sourceId: '100', name: 'Oats, rolled', category: 'Cereal Grains', nutrients: { energy: 379 } }),
    base({ source: 'swiss', sourceId: 'g1', name: 'Haferflocken', category: 'Getreide', nutrients: { energy: 370 }, license: 'FSVO', attribution: 'FSVO' }),
    base({ source: 'swiss', sourceId: 'g2', name: 'Haferflocken kernig', category: 'Getreide', nutrients: { energy: 365 }, license: 'FSVO', attribution: 'FSVO' }),
    base({ source: 'off', sourceId: 'o1', name: 'Nutella', barcode: '3017620422003', nutrients: { energy: 539 }, license: 'ODbL-1.0', attribution: 'Open Food Facts' }),
    base({ source: 'tfda', sourceId: 't1', name: 'Taiwanese radish', nutrients: { energy: 20 }, license: 'OGDL-1.0', attribution: 'TFDA' }),
    base({ source: 'user', sourceId: 'community-1', name: 'Community soup', nutrients: { energy: 100 }, license: 'AGPL', attribution: 'Community' }),
  ])
  await h.db.insert(supplements).values({
    source: 'dsld',
    sourceId: 'd1',
    brand: 'Now',
    name: 'Magnesium Glycinate',
    barcode: '3017620422003',
    license: 'Public domain',
    attribution: 'NIH DSLD',
    searchText: 'magnesium glycinate now',
  })
})
afterAll(() => h.close())

beforeEach(async () => {
  resetRateLimits()
  clearBarcodeCaches()
  await h.db.delete(appConfig).where(eq(appConfig.key, 'sources'))
  resetSourceSettingsCache()
  // a contribution from another account: its owner may keep seeing it when 'user' is switched off
  await h.db.delete(foods).where(and(eq(foods.source, 'user'), eq(foods.createdBy, alice.id)))
})

describe('database switches', () => {
  it('only the admin can toggle a known source', async () => {
    const denied = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: alice.cookie, body: { id: 'swiss', enabled: false } })
    expect(denied.status).toBe(403)
    const bad = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: admin.cookie, body: { id: 'nope', enabled: false } })
    expect(bad.status).toBe(400)
    expect(bad.json.error.code).toBe('invalid_source')
  })

  it('hides a switched-off database from search, categories and the sources list, and brings it back', async () => {
    expect(await names('hafer', alice.cookie)).toContain('Haferflocken')
    const catBefore = await call(categories, 'GET', '/api/v1/foods/categories', { cookie: alice.cookie })
    expect(catBefore.json.items.map((c: { name: string }) => c.name)).toContain('Getreide')
    const before = await (await sources()).json()
    expect(before.sources.find((s: { id: string }) => s.id === 'swiss')).toMatchObject({ enabled: true })

    await setSource('swiss', false)
    expect(await names('hafer', alice.cookie)).not.toContain('Haferflocken')
    const catAfter = await call(categories, 'GET', '/api/v1/foods/categories', { cookie: alice.cookie })
    expect(catAfter.json.items.map((c: { name: string }) => c.name)).not.toContain('Getreide')
    const after = await (await sources()).json()
    expect(after.sources.find((s: { id: string }) => s.id === 'swiss')).toMatchObject({ enabled: false, live: false })

    await setSource('swiss', true)
    expect(await names('hafer', alice.cookie)).toContain('Haferflocken')
  })

  it('keeps logged days and recent foods when their database is switched off', async () => {
    const found = await call(search, 'GET', '/api/v1/foods?q=hafer', { cookie: alice.cookie })
    const swissId = found.json.items.find((f: { source: string }) => f.source === 'swiss').id
    const logged = await call(addEntry, 'POST', '/api/v1/diary/entries', {
      cookie: alice.cookie,
      body: { date: '2026-10-01', mealSlot: 'breakfast', foodId: swissId, amount: 100, unit: 'g' },
    })
    expect(logged.status).toBe(201)

    await setSource('swiss', false)
    const d = await call(day, 'GET', '/api/v1/diary/2026-10-01', { cookie: alice.cookie, params: { date: '2026-10-01' } })
    const dayNames = (d.json.meals as { entries: { name: string }[] }[]).flatMap((m) => m.entries.map((e) => e.name))
    expect(dayNames).toContain('Haferflocken')
    const rec = await call(recent, 'GET', '/api/v1/foods/recent', { cookie: alice.cookie })
    expect(rec.json.items.map((f: { name: string }) => f.name)).toContain('Haferflocken')
  })

  it('turns offline lookups off with the database', async () => {
    await setSource('off', false)
    const list = await (await sources()).json()
    expect(list.sources.find((s: { id: string }) => s.id === 'off')).toMatchObject({ enabled: false, live: false })
    const r = await call(externalSearch, 'POST', '/api/v1/foods/external-search', { cookie: alice.cookie, body: { provider: 'off', q: 'nutella' } })
    expect(r.status).toBe(400)
    expect(r.json.error.code).toBe('provider_unavailable')
  })

  it('hides other people\'s community foods but keeps the person\'s own foods', async () => {
    const own = await call(contribute, 'POST', '/api/v1/foods', {
      cookie: alice.cookie,
      body: { name: 'Alice secret bar', basisUnit: 'g', nutrients: { energy: 400, protein: 30 } },
    })
    expect(own.status).toBe(201)
    expect(await names('community', alice.cookie)).toContain('Community soup')

    await setSource('user', false)
    expect(await names('community', alice.cookie)).not.toContain('Community soup')
    expect(await names('alice', alice.cookie)).toContain('Alice secret bar')
  })

  it('hides DSLD supplements and stops live label lookups when switched off', async () => {
    const before = await call(supplementsList, 'GET', '/api/v1/supplements?q=magnesium', { cookie: alice.cookie })
    expect(before.json.items.map((s: { name: string }) => s.name)).toContain('Magnesium Glycinate')
    const byBarcode = await call(supplementBarcode, 'GET', '/api/v1/supplements/barcode/3017620422003', { cookie: alice.cookie, params: { code: '3017620422003' } })
    expect(byBarcode.status).toBe(200)

    await setSource('dsld', false)
    const after = await call(supplementsList, 'GET', '/api/v1/supplements?q=magnesium', { cookie: alice.cookie })
    expect(after.json.items.map((s: { name: string }) => s.name)).not.toContain('Magnesium Glycinate')
    const hiddenBarcode = await call(supplementBarcode, 'GET', '/api/v1/supplements/barcode/3017620422003', { cookie: alice.cookie, params: { code: '3017620422003' } })
    expect(hiddenBarcode.status).toBe(404)
    const live = await call(dsldSearch, 'GET', '/api/v1/supplements/dsld?q=magnesium', { cookie: alice.cookie })
    expect(live.status).toBe(400)
    expect(live.json.error.code).toBe('provider_unavailable')
    const label = await call(dsldImport, 'POST', '/api/v1/supplements/dsld/abc', { cookie: alice.cookie, params: { labelId: 'abc' } })
    expect(label.status).toBe(400)
    expect(label.json.error.code).toBe('provider_unavailable')
  })

  it('hides barcode lookups and lets you add your own product with that barcode', async () => {
    expect((await lookupBarcode(h.db, alice.id, '3017620422003')).status).toBe('found')
    await setSource('off', false)
    expect((await lookupBarcode(h.db, alice.id, '3017620422003')).status).toBe('not_found')

    const own = await call(contribute, 'POST', '/api/v1/foods', {
      cookie: alice.cookie,
      body: { name: 'Alice copy bar', basisUnit: 'g', barcode: '3017620422003', nutrients: { energy: 500 } },
    })
    expect(own.status, JSON.stringify(own.json)).toBe(201)

    await setSource('off', true)
    expect((await lookupBarcode(h.db, alice.id, '3017620422003')).status).toBe('found')
  })

  it('hides USDA and TFDA foods when switched off', async () => {
    expect(await names('oats', alice.cookie)).toContain('Oats, rolled')
    await setSource('usda', false)
    expect(await names('oats', alice.cookie)).not.toContain('Oats, rolled')
    await setSource('usda', true)
    expect(await names('radish', alice.cookie)).toContain('Taiwanese radish')
    await setSource('tfda', false)
    expect(await names('radish', alice.cookie)).not.toContain('Taiwanese radish')
  })

  it('keeps two different switches when they are toggled one after another', async () => {
    await setSource('off', false)
    await setSource('usda', false)
    const off = (await (await sources()).json()).sources.filter((s: { enabled: boolean }) => !s.enabled).map((s: { id: string }) => s.id)
    expect(off.sort()).toEqual(['off', 'usda'])
    await setSource('off', true)
    const after = (await (await sources()).json()).sources
    expect(after.find((s: { id: string }) => s.id === 'off')).toMatchObject({ enabled: true })
    expect(after.find((s: { id: string }) => s.id === 'usda')).toMatchObject({ enabled: false })
  })
})
