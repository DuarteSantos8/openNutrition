import { readFileSync } from 'node:fs'
import { and, eq } from 'drizzle-orm'
import { foods } from '@/db/schema'
import { offQuery } from '@/modules/sources/off'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { POST as external } from '@/app/api/v1/foods/external-search/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { countryCodes, offCountryTag } from '@/lib/offCountry'
import { resetRateLimits } from '@/server/ratelimit'

const nutella = JSON.parse(readFileSync(new URL('../fixtures/off-3017620422003.json', import.meta.url), 'utf8'))
let h: Awaited<ReturnType<typeof freshDb>>
let ola: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  ola = await signUp('ola')
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetRateLimits()
})
afterAll(() => h.close())

// the same product as the search service lists it: its own field names, brands as tags
const { brands: _b, categories_tags, allergens_tags, ...plain } = nutella.product
const hit = { ...plain, brands: ['xx:nutella', 'xx:ferrero'], categories: categories_tags, allergens: allergens_tags ?? ['en:milk', 'en:nuts'] }

const offSearch = () => {
  const f = vi.fn(async (_url: string) => new Response(JSON.stringify({ count: 1, hits: [hit] }), { status: 200 }))
  vi.stubGlobal('fetch', f)
  return f
}

describe('Open Food Facts country (#59)', () => {
  it('names countries the way Open Food Facts files them', () => {
    expect(offCountryTag('CH')).toBe('en:switzerland')
    expect(offCountryTag('GB')).toBe('en:united-kingdom')
    expect(offCountryTag('US')).toBe('en:united-states')
    expect(offCountryTag('CZ')).toBe('en:czech-republic')
    expect(offCountryTag('BA')).toBe('en:bosnia-and-herzegovina')
    expect(offCountryTag('LC')).toBe('en:saint-lucia')
    expect(offCountryTag('ch')).toBeNull()
    expect(offCountryTag('EU')).toBeNull()
    expect(countryCodes()).toContain('IT')
    expect(countryCodes()).not.toContain('EU')
    // each country once: East Germany and Metropolitan France are not separate entries
    const names = new Intl.DisplayNames(['de'], { type: 'region' })
    const shown = countryCodes().map((c) => names.of(c))
    expect(new Set(shown).size).toBe(shown.length)
    for (const c of ['DE', 'FR', 'RS', 'CH', 'GB', 'US', 'TL', 'CD']) expect(countryCodes()).toContain(c)
  })

  it('searches in the chosen country only when asked, and everywhere otherwise', async () => {
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { offCountry: 'IT' } } })).json.user.settings.offCountry).toBe('IT')
    let f = offSearch()
    expect((await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella', inCountry: true } })).status).toBe(200)
    const url = new URL(String(f.mock.calls[0][0]))
    expect(url.origin + url.pathname).toBe('https://search.openfoodfacts.org/search')
    expect(url.searchParams.get('q')).toBe('nutella countries:"en:italy"')
    f = offSearch()
    await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella' } })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('q')).toBe('nutella')
  })

  it('takes no country without one set, and refuses a made-up one', async () => {
    await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { offCountry: null } } })
    const f = offSearch()
    await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella', inCountry: true } })
    expect(new URL(String(f.mock.calls[0][0])).searchParams.get('q')).toBe('nutella')
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { offCountry: 'QQ' } } })).status).toBe(400)
    expect((await call(patchMe, 'PATCH', '/x', { cookie: ola.cookie, body: { settings: { offCountry: 'switzerland' } } })).status).toBe(400)
  })
})

describe('Open Food Facts search service', () => {
  it('keeps what people type out of the query language', () => {
    expect(offQuery('coca "cola: 1/2 (zero)')).toBe('coca cola 1 2 zero')
    expect(offQuery('mac AND cheese')).toBe('mac and cheese')
    expect(offQuery('crème fraîche 30%')).toBe('crème fraîche 30%')
    expect(offQuery('"":')).toBe('')
  })

  it('reads its brands, categories and allergens', async () => {
    offSearch()
    const r = await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella' } })
    expect(r.json.items[0]).toMatchObject({ source: 'off', brand: 'Nutella' })
    expect(r.json.items[0].scores.allergens.length).toBeGreaterThan(0)
  })

  it('does not let an older record from the search replace the one we have', async () => {
    const where = and(eq(foods.source, 'off'), eq(foods.sourceId, '3017620422003'))
    await h.db.update(foods).set({ sourceUpdatedAt: new Date('2030-01-01'), nutrients: { energy: 1 }, scores: { traces: ['gluten'] } }).where(where)
    offSearch()
    const r = await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella' } })
    expect(r.json.items).toHaveLength(1)
    expect(r.json.items[0].nutrients.energy).toBe(1)
    // a newer one does, and the traces the search knows nothing about stay
    await h.db.update(foods).set({ sourceUpdatedAt: new Date('2010-01-01') }).where(where)
    offSearch()
    const n = await call(external, 'POST', '/x', { cookie: ola.cookie, body: { provider: 'off', q: 'nutella' } })
    expect(n.json.items[0].nutrients.energy).toBeGreaterThan(500)
    expect(n.json.items[0].scores.traces).toEqual(['gluten'])
  })
})
