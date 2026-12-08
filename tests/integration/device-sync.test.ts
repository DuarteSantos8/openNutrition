// #68: a phone that works on its own database and syncs with the person's server. Two databases:
// the server (the process db, reached through its routes) and the phone (a second PGlite, written the
// way the phone's own server writes it). A round is what lib/client/deviceSync.ts does over the network.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { createDb, type Db } from '@/db'
import { bodyWeights, diaryEntries, foods, recipes, users } from '@/db/schema'
import { POST as makeCode } from '@/app/api/v1/auth/device-code/route'
import { POST as pairRoute } from '@/app/api/v1/sync/pair/route'
import { GET as pullRoute, POST as pushRoute } from '@/app/api/v1/sync/route'
import { GET as meRoute } from '@/app/api/v1/me/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { DELETE as delEntry, PATCH as patchEntry } from '@/app/api/v1/diary/entries/[id]/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { connect, inbox, outbox, readState } from '@/modules/sync/device'
import { DEFAULT_SETTINGS } from '@/modules/account/service'
import { upsertFoods } from '@/modules/foods/service'
import { resetRateLimits } from '@/server/ratelimit'
import type { User } from '@/server/session'
import type { NormalizedFood } from '@/modules/sources/types'

let server: Awaited<ReturnType<typeof freshDb>>
let phone: Awaited<ReturnType<typeof createDb>>
let me: User // the phone's own person (no sign-in there)
let noa: Awaited<ReturnType<typeof signUp>>
let token: string
let oats: string

const catalogueFood = (o: Partial<NormalizedFood>): NormalizedFood => ({
  source: 'usda', sourceId: '1', name: 'X', brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: {}, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null, ...o,
})
const bearer = () => ({ headers: { authorization: `Bearer ${token}` } })

/** What the page does: outbox here, POST there, GET there, inbox here. */
async function round() {
  const out = await outbox(phone.db, me)
  const pushed = []
  for (const changes of out.batches) {
    const r = await call(pushRoute, 'POST', '/x', { ...bearer(), body: { changes } })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    pushed.push(JSON.parse(JSON.stringify(r.json)))
  }
  const s = await readState(phone.db)
  const g = await call(pullRoute, 'GET', s!.serverCursor ? `/x?since=${s!.serverCursor}` : '/x', bearer())
  expect(g.status).toBe(200)
  return inbox(phone.db, me, { sentCursor: out.cursor, pushed, pulled: JSON.parse(JSON.stringify(g.json)) })
}

/** a diary entry as the phone's own server writes it */
async function phoneEntry(db: Db, over: Partial<typeof diaryEntries.$inferInsert> = {}) {
  const [r] = await db
    .insert(diaryEntries)
    .values({ userId: me.id, date: '2026-12-08', mealSlot: 'breakfast', sourceKind: 'custom', name: 'Idli', amount: 2, unit: 'serving', nutrients: { energy: 120 }, snapshot: { foodId: null, source: 'custom', sourceId: null, name: 'Idli', brand: null, basisUnit: 'serving', nutrients: { energy: 60 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null }, ...over })
    .returning()
  return r
}
const entries = async (db: Db, userId: string) =>
  (await db.select({ id: diaryEntries.id, name: diaryEntries.name, amount: diaryEntries.amount }).from(diaryEntries).where(eq(diaryEntries.userId, userId))).sort((a, b) => a.id.localeCompare(b.id))
const weights = async (db: Db, userId: string) =>
  (await db.select({ id: bodyWeights.id, date: bodyWeights.date, kg: bodyWeights.weightKg }).from(bodyWeights).where(eq(bodyWeights.userId, userId))).sort((a, b) => a.date.localeCompare(b.date))
const same = async () => expect(await entries(phone.db, me.id)).toEqual(await entries(server.db, noa.id))

beforeAll(async () => {
  server = await freshDb()
  noa = await signUp('noa')
  oats = (await upsertFoods(server.db, [catalogueFood({ sourceId: 'oats', name: 'Oats', nutrients: { energy: 379 } })]))[0].id
  phone = await createDb('pglite:memory', { migrate: true })
  ;[me] = await phone.db.insert(users).values({ email: 'local@opennutrition.invalid', displayName: 'You', role: 'admin', settings: { ...DEFAULT_SETTINGS } }).returning()
  // the phone's own catalogue: the same oats under another id
  await phone.db.insert(foods).values({ source: 'usda', sourceId: 'oats', name: 'Oats', basisUnit: 'g', nutrients: { energy: 379 }, license: 'CC0-1.0', attribution: 'USDA', searchText: 'oats' })
}, 120_000)
afterAll(async () => {
  await phone.close()
  await server.close()
})

describe('pairing', () => {
  it('trades a sign-in code for a token that can only sync', async () => {
    resetRateLimits()
    expect((await call(pairRoute, 'POST', '/x', { body: { code: 'AAAA-BBBB-CCCC' } })).status).toBe(401)
    const { code } = (await call(makeCode, 'POST', '/x', { cookie: noa.cookie })).json
    const r = await call(pairRoute, 'POST', '/x', { body: { code, device: 'iPhone' }, headers: { origin: 'capacitor://localhost' } })
    expect(r.status).toBe(201)
    expect(r.json.user.id).toBe(noa.id)
    token = r.json.token
    expect((await call(pairRoute, 'POST', '/x', { body: { code } })).status).toBe(401) // once only
    expect((await call(meRoute, 'GET', '/x', bearer())).status).toBe(403) // nothing but sync
    expect((await call(pullRoute, 'GET', '/x', bearer())).status).toBe(200)
  })
})

describe('a phone and its server', () => {
  it('first round: what the phone logged before connecting goes up, the server\'s comes down, the server\'s settings stay', async () => {
    // on the server: an entry, a weight, a setting
    await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: '2026-12-07', mealSlot: 'lunch', foodId: oats, amount: 80, unit: 'g' } })
    await server.db.insert(bodyWeights).values({ userId: noa.id, date: '2026-12-07', weightKg: 63.3 })
    await call(patchMe, 'PATCH', '/x', { cookie: noa.cookie, body: { settings: { weeklySummary: true } } })
    // on the phone, before connecting: an entry and a weight on another day
    await phoneEntry(phone.db)
    await phone.db.insert(bodyWeights).values({ userId: me.id, date: '2026-12-08', weightKg: 63.1 })

    await connect(phone.db, { server: 'https://192.168.1.11:3443', token, serverUserId: noa.id, serverName: 'noa' })
    const r = await round()
    expect(r.problems).toBe(0)
    await same()
    expect(await entries(phone.db, me.id)).toHaveLength(2)
    expect(await weights(phone.db, me.id)).toEqual(await weights(server.db, noa.id))
    expect((await weights(phone.db, me.id)).map((w) => w.kg)).toEqual([63.3, 63.1])
    // the server's weekly-summary switch reached the phone; the phone's fresh defaults did not reach the server
    const [s] = await server.db.select().from(users).where(eq(users.id, noa.id))
    const [p] = await phone.db.select().from(users).where(eq(users.id, me.id))
    expect(s.settings.weeklySummary).toBe(true)
    expect(p.settings.weeklySummary).toBe(true)
    expect(p.email).toBe('local@opennutrition.invalid') // the account itself stays the phone's
    // the server's entry points at its oats; the phone has its own oats, so it keeps the copy (snapshot) only
    const down = (await phone.db.select().from(diaryEntries).where(eq(diaryEntries.name, 'Oats')))[0]
    expect(down.snapshot.name).toBe('Oats')
  })

  it('a second round with nothing new changes nothing', async () => {
    const before = { p: await entries(phone.db, me.id), s: await entries(server.db, noa.id) }
    const r = await round()
    expect(r.problems).toBe(0)
    expect(await entries(phone.db, me.id)).toEqual(before.p)
    expect(await entries(server.db, noa.id)).toEqual(before.s)
    // and the round after that sends nothing at all
    await round()
    expect((await outbox(phone.db, me)).batches).toEqual([])
  })

  it('offline on both sides: edits, new entries and deletes on each side all arrive', async () => {
    const [a, b] = await entries(server.db, noa.id)
    // phone: edits a, deletes b, logs a new one
    await phone.db.update(diaryEntries).set({ amount: 3 }).where(eq(diaryEntries.id, a.id))
    await phone.db.delete(diaryEntries).where(eq(diaryEntries.id, b.id))
    const fresh = await phoneEntry(phone.db, { name: 'Dosa', mealSlot: 'dinner' })
    // server (the laptop): logs one, which the phone has never seen
    const lap = (await call(addEntry, 'POST', '/x', { cookie: noa.cookie, body: { date: '2026-12-08', mealSlot: 'snacks', foodId: oats, amount: 30, unit: 'g' } })).json.entry
    await round()
    await same()
    const ids = (await entries(server.db, noa.id)).map((e) => e.id)
    expect(ids).toContain(fresh.id)
    expect(ids).toContain(lap.id)
    expect(ids).not.toContain(b.id)
    expect((await entries(server.db, noa.id)).find((e) => e.id === a.id)!.amount).toBe(3)
    // the laptop deletes the phone's new entry; the phone hears of it
    await call(delEntry, 'DELETE', '/x', { cookie: noa.cookie, params: { id: fresh.id } })
    await round()
    await same()
    expect((await entries(phone.db, me.id)).map((e) => e.id)).not.toContain(fresh.id)
  })

  it('the same entry changed on both: the later change wins on both', async () => {
    // one the server's own edit screen can change (the oats it logged)
    const a = (await entries(server.db, noa.id)).find((e) => e.name === 'Oats')!
    await phone.db.update(diaryEntries).set({ amount: 7 }).where(eq(diaryEntries.id, a.id)) // the phone first
    await new Promise((r) => setTimeout(r, 20))
    expect((await call(patchEntry, 'PATCH', '/x', { cookie: noa.cookie, params: { id: a.id }, body: { amount: 9 } })).status).toBe(200)
    await round()
    await same()
    expect((await entries(phone.db, me.id)).find((e) => e.id === a.id)!.amount).toBe(9)
    // now the phone is later
    await phone.db.update(diaryEntries).set({ amount: 11 }).where(eq(diaryEntries.id, a.id))
    await round()
    await same()
    expect((await entries(server.db, noa.id)).find((e) => e.id === a.id)!.amount).toBe(11)
  })

  it('one weight a day: two devices weighed in on the same day, the later one stays on both', async () => {
    await server.db.insert(bodyWeights).values({ userId: noa.id, date: '2026-12-09', weightKg: 62.8 })
    await new Promise((r) => setTimeout(r, 20))
    await phone.db.insert(bodyWeights).values({ userId: me.id, date: '2026-12-09', weightKg: 62.6 })
    await round()
    expect(await weights(phone.db, me.id)).toEqual(await weights(server.db, noa.id))
    expect((await weights(server.db, noa.id)).find((w) => w.date === '2026-12-09')!.kg).toBe(62.6)
  })

  it('a recipe made offline with an own food arrives whole', async () => {
    const [food] = await phone.db.insert(foods).values({ source: 'user', sourceId: 'x', createdBy: me.id, status: 'active', name: 'Paneer', basisUnit: 'g', nutrients: { energy: 265, protein: 18 }, license: 'user', attribution: 'me', searchText: 'paneer' }).returning()
    const snapshot = { foodId: food.id, source: 'user', sourceId: 'x', name: 'Paneer', brand: null, basisUnit: 'g' as const, nutrients: { energy: 265 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null }
    const [rec] = await phone.db.insert(recipes).values({ userId: me.id, name: 'Paneer bhurji', servings: 2 }).returning()
    const { recipeIngredients } = await import('@/db/schema')
    await phone.db.insert(recipeIngredients).values({ recipeId: rec.id, foodId: food.id, amount: 200, unit: 'g', snapshot })
    const r = await round()
    expect(r.problems).toBe(0)
    const [up] = await server.db.select().from(recipes).where(and(eq(recipes.id, rec.id), eq(recipes.userId, noa.id)))
    expect(up.name).toBe('Paneer bhurji')
    const ings = await server.db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, rec.id))
    expect(ings).toMatchObject([{ foodId: food.id, amount: 200 }]) // the own food went first
    const [f] = await server.db.select().from(foods).where(eq(foods.id, food.id))
    expect(f).toMatchObject({ createdBy: noa.id, source: 'user' })
  })

  it('a token that was revoked stops the phone, and nothing on the phone is lost', async () => {
    const { apiTokens } = await import('@/db/schema')
    await server.db.update(apiTokens).set({ revokedAt: new Date() })
    await phoneEntry(phone.db, { name: 'Upma' })
    const r = await call(pushRoute, 'POST', '/x', { ...bearer(), body: { changes: [] } })
    expect(r.status).toBe(401)
    expect((await entries(phone.db, me.id)).map((e) => e.name)).toContain('Upma')
  })
})
