// #68: a phone that works on its own database and syncs with the person's server. Two databases:
// the server (the process db, reached through its routes) and the phone (a second PGlite, written the
// way the phone's own server writes it). A round is what lib/client/deviceSync.ts does over the network.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { createDb, type Db } from '@/db'
import { bodyWeights, diaryEntries, favouriteFoods, foods, recipes, savedMeals, users } from '@/db/schema'
import { POST as makeCode } from '@/app/api/v1/auth/device-code/route'
import { POST as pairRoute } from '@/app/api/v1/sync/pair/route'
import { GET as pullRoute, POST as pushRoute } from '@/app/api/v1/sync/route'
import { GET as meRoute } from '@/app/api/v1/me/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { DELETE as delEntry, PATCH as patchEntry } from '@/app/api/v1/diary/entries/[id]/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { batched, connect, disconnect, inbox, ordered, outbox, readState } from '@/modules/sync/device'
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
async function round(db: Db = phone.db, who: User = me, tok: () => string = () => token) {
  const auth = { headers: { authorization: `Bearer ${tok()}` } }
  const out = await outbox(db, who)
  const pushed = []
  for (const b of out.batches) {
    const r = await call(pushRoute, 'POST', '/x', { ...auth, body: b })
    expect(r.status, JSON.stringify(r.json)).toBe(200)
    pushed.push(JSON.parse(JSON.stringify(r.json)))
  }
  const s = await readState(db)
  const g = await call(pullRoute, 'GET', s!.serverCursor ? `/x?since=${s!.serverCursor}` : '/x', auth)
  expect(g.status).toBe(200)
  return inbox(db, who, { pairing: out.pairing, sentCursor: out.cursor, pushed, pulled: JSON.parse(JSON.stringify(g.json)) })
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

  it('catalogue foods are matched by source and source id: favourites and saved meals point at the right food on each side', async () => {
    const [phoneOats] = await phone.db.select().from(foods).where(and(eq(foods.source, 'usda'), eq(foods.sourceId, 'oats')))
    expect(phoneOats.id).not.toBe(oats)
    // the phone favourites its oats; the server gets a favourite of its own oats
    await phone.db.insert(favouriteFoods).values({ userId: me.id, foodId: phoneOats.id })
    expect((await round()).problems).toBe(0)
    expect((await server.db.select().from(favouriteFoods).where(eq(favouriteFoods.userId, noa.id))).map((f) => f.foodId)).toEqual([oats])
    // the server saves a meal with its oats and favourites rice, which the phone has never had
    const rice = (await upsertFoods(server.db, [catalogueFood({ sourceId: 'rice', name: 'Rice', nutrients: { energy: 360 } })]))[0].id
    await server.db.insert(favouriteFoods).values({ userId: noa.id, foodId: rice })
    const snap = { foodId: oats, source: 'usda', sourceId: 'oats', name: 'Oats', brand: null, basisUnit: 'g' as const, nutrients: { energy: 379 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null }
    const [meal] = await server.db.insert(savedMeals).values({ userId: noa.id, name: 'Porridge', items: [{ foodId: oats, recipeId: null, name: 'Oats', amount: 60, unit: 'g', snapshot: snap }] }).returning()
    expect((await round()).problems).toBe(0)
    const [down] = await phone.db.select().from(savedMeals).where(eq(savedMeals.id, meal.id))
    expect(down.items[0].foodId).toBe(phoneOats.id)
    const favs = (await phone.db.select().from(favouriteFoods).where(eq(favouriteFoods.userId, me.id))).map((f) => f.foodId).sort()
    expect(favs).toEqual([phoneOats.id, rice].sort()) // rice came along with the server's id
    // removing the oats favourite on the phone removes the server's
    await phone.db.delete(favouriteFoods).where(and(eq(favouriteFoods.userId, me.id), eq(favouriteFoods.foodId, phoneOats.id)))
    expect((await round()).problems).toBe(0)
    expect((await server.db.select().from(favouriteFoods).where(eq(favouriteFoods.userId, noa.id))).map((f) => f.foodId)).toEqual([rice])
  })

  it('an edit made here while a round is out is not undone by the server\'s older delete', async () => {
    const e = await phoneEntry(phone.db, { name: 'Pongal' })
    await round()
    await phone.db.update(diaryEntries).set({ amount: 4 }).where(eq(diaryEntries.id, e.id))
    const out = await outbox(phone.db, me) // the round goes out with amount 4 ...
    await new Promise((r) => setTimeout(r, 20))
    await call(delEntry, 'DELETE', '/x', { cookie: noa.cookie, params: { id: e.id } }) // ... the laptop deletes it ...
    const pushed = [(await call(pushRoute, 'POST', '/x', { ...bearer(), body: out.batches[0] })).json]
    expect(pushed[0].rejected).toMatchObject([{ key: e.id, reason: 'deleted' }])
    await new Promise((r) => setTimeout(r, 20))
    await phone.db.update(diaryEntries).set({ amount: 5 }).where(eq(diaryEntries.id, e.id)) // ... and the phone edits again, later
    const s = await readState(phone.db)
    const g = (await call(pullRoute, 'GET', `/x?since=${s!.serverCursor}`, bearer())).json
    await inbox(phone.db, me, { pairing: out.pairing, sentCursor: out.cursor, pushed: JSON.parse(JSON.stringify(pushed)), pulled: JSON.parse(JSON.stringify(g)) })
    expect((await entries(phone.db, me.id)).find((x) => x.id === e.id)?.amount).toBe(5)
    await round() // the later edit wins on the server too
    await same()
    expect((await entries(server.db, noa.id)).find((x) => x.id === e.id)?.amount).toBe(5)
  })

  it('answers that come back after "stop syncing" and a new connection are thrown away', async () => {
    const out = await outbox(phone.db, me)
    const g = (await call(pullRoute, 'GET', '/x', bearer())).json
    const before = await readState(phone.db)
    await disconnect(phone.db)
    await connect(phone.db, { server: before!.server, token, serverUserId: noa.id, serverName: 'noa' })
    await expect(inbox(phone.db, me, { pairing: out.pairing, sentCursor: out.cursor, pushed: [], pulled: JSON.parse(JSON.stringify(g)) })).rejects.toMatchObject({ code: 'stale' })
    const after = await readState(phone.db)
    expect(after).toMatchObject({ serverCursor: null, localCursor: null })
    expect(after!.pairing).not.toBe(out.pairing)
    // the new connection starts over cleanly
    expect((await round()).problems).toBe(0)
    await same()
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

describe('a phone connected for the first time', () => {
  it('takes the server\'s settings, though its own fresh account is newer', async () => {
    // on the server, some time ago: the day starts at 3
    expect((await call(patchMe, 'PATCH', '/x', { cookie: noa.cookie, body: { settings: { dayStartHour: 3 } } })).status).toBe(200)
    await new Promise((r) => setTimeout(r, 20))
    // a phone set up just now, with its defaults
    const p2 = await createDb('pglite:memory', { migrate: true })
    try {
      const [me2] = await p2.db.insert(users).values({ email: 'local@opennutrition.invalid', displayName: 'You', role: 'admin', settings: { ...DEFAULT_SETTINGS } }).returning()
      resetRateLimits()
      const { code } = (await call(makeCode, 'POST', '/x', { cookie: noa.cookie })).json
      const tok2 = (await call(pairRoute, 'POST', '/x', { body: { code, device: 'Pixel' } })).json.token
      await connect(p2.db, { server: 'https://192.168.1.11:3443', token: tok2, serverUserId: noa.id, serverName: 'noa' })
      expect((await round(p2.db, me2, () => tok2)).problems).toBe(0)
      const [p] = await p2.db.select().from(users).where(eq(users.id, me2.id))
      expect(p.settings.dayStartHour).toBe(3)
      expect(p.email).toBe('local@opennutrition.invalid')
      // and the next round leaves the server's as they are
      await round(p2.db, me2, () => tok2)
      const [s] = await server.db.select().from(users).where(eq(users.id, noa.id))
      expect(s.settings.dayStartHour).toBe(3)
    } finally {
      await p2.close()
    }
  })
})

describe('outbox batches', () => {
  it('each batch carries only the refs its changes point at, and is split before a kind goes over the limit', () => {
    const at = new Date().toISOString()
    const ref = (id: string) => ({ id, source: 'usda', sourceId: id })
    const refs = { foods: ['a', 'b', 'c', 'd'].map(ref), supplements: [] }
    const fav = (id: string) => ({ table: 'favourite_foods' as const, key: id, updatedAt: at, row: { foodId: id } })
    const list = batched([fav('a'), fav('b'), { table: 'body_weights', key: 'w', updatedAt: at, row: {} }, fav('c'), fav('own')], refs, 2)
    expect(list.map((b) => [b.changes.map((c) => c.key), b.refs.foods.map((f) => f.id)])).toEqual([
      [['a', 'b', 'w'], ['a', 'b']],
      [['c', 'own'], ['c']], // 'own' is the person's own food: no ref
    ])
  })
})

describe('a first round that overlaps other edits', () => {
  async function freshPhone(device: string) {
    const db = (await createDb('pglite:memory', { migrate: true }))
    const [who] = await db.db.insert(users).values({ email: 'local@opennutrition.invalid', displayName: 'You', role: 'admin', settings: { ...DEFAULT_SETTINGS } }).returning()
    resetRateLimits()
    const { code } = (await call(makeCode, 'POST', '/x', { cookie: noa.cookie })).json
    const tok = (await call(pairRoute, 'POST', '/x', { body: { code, device } })).json.token as string
    await connect(db.db, { server: 'https://192.168.1.11:3443', token: tok, serverUserId: noa.id, serverName: 'noa' })
    return { h: db, db: db.db, who, tok }
  }
  async function halfRound(p: Awaited<ReturnType<typeof freshPhone>>) {
    const auth = { headers: { authorization: `Bearer ${p.tok}` } }
    const out = await outbox(p.db, p.who)
    const pushed: unknown[] = []
    for (const b of out.batches) pushed.push(JSON.parse(JSON.stringify((await call(pushRoute, 'POST', '/x', { ...auth, body: b })).json)))
    const pulled = JSON.parse(JSON.stringify((await call(pullRoute, 'GET', '/x', auth)).json))
    return { finish: () => inbox(p.db, p.who, { pairing: out.pairing, sentCursor: out.cursor, pushed: pushed as never, pulled }) }
  }
  const settingsOf = async (db: Db, id: string) => (await db.select().from(users).where(eq(users.id, id)))[0].settings

  it('a server edit made after the first download is not overwritten by the copy the phone adopts', async () => {
    const p = await freshPhone('Tab')
    try {
      await call(patchMe, 'PATCH', '/x', { cookie: noa.cookie, body: { settings: { dayStartHour: 2 } } })
      const r = await halfRound(p)
      await new Promise((x) => setTimeout(x, 20))
      expect((await call(patchMe, 'PATCH', '/x', { cookie: noa.cookie, body: { settings: { dayStartHour: 4 } } })).status).toBe(200) // after the GET
      await r.finish()
      expect((await settingsOf(p.db, p.who.id)).dayStartHour).toBe(2) // adopted, with the server's time
      await round(p.db, p.who, () => p.tok)
      expect((await settingsOf(server.db, noa.id)).dayStartHour).toBe(4) // the later edit stays
      expect((await settingsOf(p.db, p.who.id)).dayStartHour).toBe(4) // and reaches the phone
    } finally {
      await p.h.close()
    }
  })

  it('a phone edit made while the first round is out is kept and goes up', async () => {
    const p = await freshPhone('Watch')
    try {
      await call(patchMe, 'PATCH', '/x', { cookie: noa.cookie, body: { settings: { dayStartHour: 1 } } })
      await new Promise((x) => setTimeout(x, 20))
      const r = await halfRound(p)
      await p.db.update(users).set({ settings: { ...DEFAULT_SETTINGS, dayStartHour: 5 } }).where(eq(users.id, p.who.id))
      await r.finish()
      expect((await settingsOf(p.db, p.who.id)).dayStartHour).toBe(5)
      await round(p.db, p.who, () => p.tok)
      expect((await settingsOf(server.db, noa.id)).dayStartHour).toBe(5)
    } finally {
      await p.h.close()
    }
  })

  it('a server answer without a deletion time removes nothing here', async () => {
    const p = await freshPhone('Old')
    try {
      await round(p.db, p.who, () => p.tok)
      const [e] = await p.db.insert(diaryEntries).values({ userId: p.who.id, date: '2026-12-08', mealSlot: 'lunch', sourceKind: 'custom', name: 'Rasam', amount: 1, unit: 'serving', nutrients: { energy: 60 }, snapshot: { foodId: null, source: 'custom', sourceId: null, name: 'Rasam', brand: null, basisUnit: 'serving', nutrients: { energy: 60 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null } }).returning()
      const out = await outbox(p.db, p.who)
      const s = await readState(p.db)
      const pulled = JSON.parse(JSON.stringify((await call(pullRoute, 'GET', `/x?since=${s!.serverCursor}`, { headers: { authorization: `Bearer ${p.tok}` } })).json))
      const pushed = [{ applied: 0, rejected: [{ table: 'diary_entries', key: e.id, reason: 'deleted' }], replaced: [{ table: 'diary_entries', key: e.id }], refs: { foods: [], supplements: [] } }]
      const r = await inbox(p.db, p.who, { pairing: out.pairing, sentCursor: out.cursor, pushed: pushed as never, pulled })
      expect(r.problems).toBe(2)
      expect((await entries(p.db, p.who.id)).map((x) => x.id)).toContain(e.id)
    } finally {
      await p.h.close()
    }
  })
})

describe('an account with nothing in it but its settings', () => {
  it('the first round still counts the adopted account as applied, so the screens reload it', async () => {
    const kai = await signUp('kai')
    await call(patchMe, 'PATCH', '/x', { cookie: kai.cookie, body: { settings: { dayStartHour: 2 } } })
    const p = await createDb('pglite:memory', { migrate: true })
    try {
      const [who] = await p.db.insert(users).values({ email: 'local@opennutrition.invalid', displayName: 'You', role: 'admin', settings: { ...DEFAULT_SETTINGS } }).returning()
      resetRateLimits()
      const { code } = (await call(makeCode, 'POST', '/x', { cookie: kai.cookie })).json
      const tok = (await call(pairRoute, 'POST', '/x', { body: { code, device: 'Phone' } })).json.token as string
      await connect(p.db, { server: 'https://192.168.1.11:3443', token: tok, serverUserId: kai.id, serverName: 'kai' })
      const r = await round(p.db, who, () => tok)
      expect(r.applied).toBe(1)
      expect((await p.db.select().from(users).where(eq(users.id, who.id)))[0].settings.dayStartHour).toBe(2)
    } finally {
      await p.close()
    }
  })
})

describe('inbox batches', () => {
  it('upserts in the order records point at each other, deletes after them the other way round', () => {
    const at = new Date().toISOString()
    const list = ordered([
      { table: 'body_weights', key: 'w', updatedAt: at, row: {} },
      { table: 'diary_entries', key: 'gone', updatedAt: at, deleted: true },
      { table: 'user_imports', key: 'i', updatedAt: at, row: {} },
      { table: 'user_imports', key: 'gone-import', updatedAt: at, deleted: true },
      { table: 'foods', key: 'f', updatedAt: at, row: {} },
    ])
    expect(list.map((c) => c.key)).toEqual(['i', 'f', 'w', 'gone', 'gone-import'])
  })
})
