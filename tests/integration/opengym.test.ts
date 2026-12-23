import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { DELETE as unlink, GET as linkStatus, POST as link } from '@/app/api/v1/integration/opengym/route'
import { POST as runSync } from '@/app/api/v1/integration/opengym/sync/route'
import { GET as weights, POST as addWeight } from '@/app/api/v1/body-weights/route'
import { candidates, remoteGoal, remoteMeasurements, remotePlan, remoteWeights, remoteWorkouts } from '@/modules/integration/opengym'
import { GET as measurements, POST as addMeasurement } from '@/app/api/v1/measurements/route'
import { GET as trainingRoute } from '@/app/api/v1/integration/opengym/training/route'
import { GET as me, PATCH as patchMe } from '@/app/api/v1/me/route'
import { resetRateLimits } from '@/server/ratelimit'

// a stand-in for an openGym server: health, config, pairing, /api/me and /api/data
let server: Server
let base = ''
const remote = { unit: 'kg', bodyweight: [] as { d: string; w: number }[], targetW: null as number | null, measurements: undefined as Record<string, unknown>[] | undefined }
let redeemed = 0
// set to hold back /api/data, so a test can do something while a sync waits for openGym
let hold: Promise<void> | null = null
let asked: (() => void) | null = null
beforeAll(async () => {
  server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const authed = req.headers.authorization === 'Bearer tok-1'
    if (req.url === '/api/health') return send(200, { ok: true, users: 3, writable: true })
    if (req.url === '/api/config') return send(200, { invite_only: true, allow_guest: false })
    if (req.url === '/api/pair/redeem' && req.method === 'POST') {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        if (JSON.parse(raw).code !== 'K7WQ2MZP' || redeemed++) return send(400, { error: 'invalid or expired code' })
        send(200, { token: 'tok-1', user: { id: 'u1', name: 'Duarte' } })
      })
      return
    }
    if (req.url === '/api/me') return authed ? send(200, { user: { id: 'u1', name: 'Duarte' } }) : send(401, { error: 'not signed in' })
    if (req.url === '/api/data') {
      asked?.()
      return void (hold ?? Promise.resolve()).then(() => (authed ? send(200, { state: remote, rev: 3 }) : send(401, {})))
    }
    send(404, {})
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise<void>((r) => server.close(() => r())))

let h: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => {
  h = await freshDb()
})
afterAll(() => h.close())
beforeEach(() => resetRateLimits()) // every test signs somebody up

const list = async (cookie: string) => (await call(weights, 'GET', '/api/v1/body-weights?from=2026-01-01&to=2026-12-31', { cookie })).json.items as { date: string; weightKg: number; source: string }[]

describe('openGym body weight link', () => {
  it('reads working volume and the best estimate per recognised lift, in kg', () => {
    const state = {
      unit: 'lb',
      customEx: [{ id: 'c1', name: 'Landmine press' }],
      workouts: [{
        d: '2026-10-08', name: 'Push', start: 0, end: 3_600_000,
        entries: [
          { id: '0025', sets: [{ w: 95, r: 10, phase: 'warmup', done: true }, { w: 185, r: 5, done: true }, { w: 205, r: 3, done: true }, { w: 225, r: 1, done: false }] },
          { id: 'c1', sets: [{ w: 60, r: 8, done: true }] },
          { id: '9999', sets: [{ w: 50, r: 12, done: true }] },
          { id: '0652', sets: [{ w: 0, r: 8, done: true }] },
        ],
      }],
    }
    const [w] = remoteWorkouts({ state }, '2026-10-10')
    expect(w.sets).toBe(6) // the undone single drops out, the warm-up still counts as a set
    const kg = (lb: number) => lb * 0.45359237
    expect(w.volumeKg).toBe(Math.round(kg(185) * 5 + kg(205) * 3 + kg(60) * 8 + kg(50) * 12))
    expect(w.lifts).toEqual([
      { id: '0025', key: 'bench', name: null, e1rm: Math.round(Math.max(kg(185) * (1 + 5 / 30), kg(205) * 1.1) * 10) / 10 },
      { id: 'c1', key: null, name: 'Landmine press', e1rm: Math.round(kg(60) * (1 + 8 / 30) * 10) / 10 },
    ])
  })

  it('summarises workouts and reads the plan for the coming days', () => {
    const state = {
      workouts: [
        { d: '2026-10-08', name: 'Push', start: 0, end: 52 * 60_000, prs: ['bench'], entries: [{ sets: [{ done: true }, { done: true }] }, { sets: [{ done: true }, { done: false }] }] },
        { d: '2024-01-01', name: 'Old', entries: [] },
        { d: 'nope', name: 'Bad' },
      ],
      routines: [{ id: 'r1', name: 'Pull' }, { id: 'r2', name: 'Legs' }],
      week: { '6': 'r1', '0': 'r2' },
      dayPlan: { '2026-10-12': 'rest' },
    }
    expect(remoteWorkouts({ state }, '2026-10-10')).toEqual([{ d: '2026-10-08', name: 'Push', minutes: 52, sets: 3, prs: 1, endMs: 52 * 60_000 }])
    const plan = remotePlan({ state }, '2026-10-10') // a Saturday
    expect(plan['2026-10-10']).toBe('Pull')
    expect(plan['2026-10-11']).toBe('Legs')
    expect(plan['2026-10-12']).toBe('rest')
    expect(plan['2026-10-13']).toBeUndefined()
  })
  it('reads a week whose days hold a list of routines, as openGym stores them now', () => {
    const state = {
      routines: [{ id: 'r1', name: 'Push' }, { id: 'r2', name: 'Core' }],
      week: { '6': ['r1', 'r2'], '0': ['gone'], '1': [] },
      dayPlan: { '2026-10-13': ['r2'], '2026-10-14': ['rest'] },
    }
    const plan = remotePlan({ state }, '2026-10-10') // a Saturday
    expect(plan['2026-10-10']).toBe('Push + Core')
    expect(plan['2026-10-11']).toBeUndefined() // a routine that no longer exists
    expect(plan['2026-10-12']).toBeUndefined()
    expect(plan['2026-10-13']).toBe('Core')
    expect(plan['2026-10-14']).toBe('rest')
  })
  it('reads the weight goal in kg', () => {
    expect(remoteGoal({ state: { unit: 'lb', targetW: 172 } })).toBe(78)
    expect(remoteGoal({ state: { unit: 'kg', targetW: null } })).toBeNull()
  })

  it('guesses where openGym lives from this server address', () => {
    expect(candidates('https://nutrition.example.ch', undefined)).toEqual(['https://gym.example.ch', 'https://opengym.example.ch', 'https://app.opengym.ch'])
    expect(candidates('https://nutrition.example.ch', 'gym.other.org')[0]).toBe('https://gym.other.org')
  })

  it('converts pounds and keeps one weight per day', () => {
    const m = remoteWeights({ state: { unit: 'lb', bodyweight: [{ d: '2026-10-01', w: 180 }, { d: '2026-10-01', w: 181 }, { d: 'bad', w: 1 }, { d: '2026-10-02', w: -3 }] } })
    expect([...m.entries()]).toEqual([['2026-10-01', 82.1]])
  })

  it('pairs with a code, imports weigh-ins, keeps manual ones and follows removals', async () => {
    const u = await signUp('og')
    await call(addWeight, 'POST', '/x', { cookie: u.cookie, body: { date: '2026-10-02', weightKg: 79.5 } })
    remote.bodyweight = [{ d: '2026-10-01', w: 80 }, { d: '2026-10-02', w: 80.4 }, { d: '2026-10-03', w: 80.2 }]

    const bad = await call(link, 'POST', '/x', { cookie: u.cookie, body: { baseUrl: base, code: 'WRONGCODE' } })
    expect(bad.status).toBe(400)
    const ok = await call(link, 'POST', '/x', { cookie: u.cookie, body: { baseUrl: base, code: 'k7wq 2mzp' } })
    expect(ok.status).toBe(200)
    expect(ok.json).toMatchObject({ linked: true, remoteName: 'Duarte', changed: 2 })
    let rows = await list(u.cookie)
    expect(rows.map((r) => [r.date, r.weightKg, r.source])).toEqual([
      ['2026-10-01', 80, 'opengym'],
      ['2026-10-02', 79.5, 'manual'],
      ['2026-10-03', 80.2, 'opengym'],
    ])

    remote.bodyweight = [{ d: '2026-10-01', w: 79.8 }, { d: '2026-10-02', w: 80.4 }]
    const s = await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect(s.json).toMatchObject({ changed: 1, removed: 1 })
    rows = await list(u.cookie)
    expect(rows.map((r) => [r.date, r.weightKg])).toEqual([['2026-10-01', 79.8], ['2026-10-02', 79.5]])

    // training days come along with the sync
    Object.assign(remote, { workouts: [{ d: '2026-10-03', name: 'Push', start: 0, end: 3_600_000, entries: [] }] })
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    const tr = await call(trainingRoute, 'GET', '/x?from=2026-10-01&to=2026-10-05', { cookie: u.cookie })
    expect(tr.json).toMatchObject({ linked: true, workouts: [{ d: '2026-10-03', name: 'Push', minutes: 60 }] })

    // the weight goal follows openGym, and leaves with it
    remote.targetW = 76.5
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect((await call(me, 'GET', '/x', { cookie: u.cookie })).json.user.settings).toMatchObject({ targetWeightKg: 76.5, targetWeightSource: 'opengym' })
    remote.targetW = null
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect((await call(me, 'GET', '/x', { cookie: u.cookie })).json.user.settings.targetWeightKg).toBeNull()
    // a goal set here stays when openGym has none
    await call(patchMe, 'PATCH', '/x', { cookie: u.cookie, body: { settings: { targetWeightKg: 75, targetWeightSource: 'manual' } } })
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect((await call(me, 'GET', '/x', { cookie: u.cookie })).json.user.settings.targetWeightKg).toBe(75)

    const st = await call(linkStatus, 'GET', '/x', { cookie: u.cookie })
    expect(st.json.lastSyncAt).toBeTruthy()
    await call(unlink, 'DELETE', '/x?removeImported=1', { cookie: u.cookie })
    rows = await list(u.cookie)
    expect(rows.map((r) => r.source)).toEqual(['manual'])
    expect((await call(linkStatus, 'GET', '/x', { cookie: u.cookie })).json.linked).toBe(false)
  })

  it('reads check-ins as one value per kind: sides averaged, never converted, nonsense dropped', () => {
    const m = remoteMeasurements({
      state: {
        unit: 'lb', // display only: openGym stores centimetres
        measurements: [
          { d: '2026-10-01', waist: 90, neck: null, upperArmLeft: 32, upperArmRight: 33, thighLeft: 59, calfLeft: 37, bodyFat: 18.4, bpSys: 120 },
          { d: '2026-10-02', waist: 0, hips: 900, chest: '96', bodyFat: 80 },
          { d: 'bad', waist: 90 },
          null,
        ],
      },
    })!
    expect([...m.values()]).toEqual([
      { date: '2026-10-01', kind: 'waist', value: 90 },
      { date: '2026-10-01', kind: 'arm', value: 32.5 },
      { date: '2026-10-01', kind: 'thigh', value: 59 },
      { date: '2026-10-01', kind: 'bodyFat', value: 18.4 },
    ])
    expect(remoteMeasurements({ state: { measurements: [] } })?.size).toBe(0)
    expect(remoteMeasurements({ state: {} })).toBeNull()
  })

  it('brings measurements over, keeps the ones entered here and follows corrections and removals', async () => {
    const u = await signUp('og-tape')
    const tape = async () =>
      ((await call(measurements, 'GET', '/x?from=2026-01-01&to=2026-12-31', { cookie: u.cookie })).json.items as { date: string; kind: string; value: number }[]).map((r) => [r.date, r.kind, r.value])
    await call(addMeasurement, 'POST', '/x', { cookie: u.cookie, body: { date: '2026-10-01', kind: 'waist', value: 88 } })
    redeemed = 0
    remote.measurements = [{ d: '2026-10-01', waist: 90, neck: 27.5 }, { d: '2026-10-05', waist: 89, thighLeft: 59, thighRight: 60 }]
    const ok = await call(link, 'POST', '/x', { cookie: u.cookie, body: { baseUrl: base, code: 'K7WQ2MZP' } })
    expect(ok.json).toMatchObject({ linked: true, measurements: 3 })
    expect(await tape()).toEqual([['2026-10-01', 'neck', 27.5], ['2026-10-01', 'waist', 88], ['2026-10-05', 'thigh', 59.5], ['2026-10-05', 'waist', 89]])

    // a typo fixed there is fixed here, a day deleted there goes, and a second sync is a no-op
    remote.measurements = [{ d: '2026-10-01', waist: 90, neck: 37.5 }]
    expect((await call(runSync, 'POST', '/x', { cookie: u.cookie })).json.measurements).toBe(3)
    expect(await tape()).toEqual([['2026-10-01', 'neck', 37.5], ['2026-10-01', 'waist', 88]])
    expect((await call(runSync, 'POST', '/x', { cookie: u.cookie })).json.measurements).toBe(0)

    // a value corrected here becomes yours: openGym no longer changes it
    await call(addMeasurement, 'POST', '/x', { cookie: u.cookie, body: { date: '2026-10-01', kind: 'neck', value: 37 } })
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect(await tape()).toContainEqual(['2026-10-01', 'neck', 37])

    // an openGym without the list leaves everything alone; disconnecting takes only what it brought
    remote.measurements = [{ d: '2026-10-07', hips: 87 }]
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    remote.measurements = undefined
    await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect(await tape()).toContainEqual(['2026-10-07', 'hips', 87])
    await call(unlink, 'DELETE', '/x?removeImported=1', { cookie: u.cookie })
    expect(await tape()).toEqual([['2026-10-01', 'neck', 37], ['2026-10-01', 'waist', 88]])
  })

  /** Runs `during` while a sync is waiting for openGym's answer, then lets the answer through. */
  const whileSyncing = async (start: () => Promise<unknown>, during: () => Promise<unknown>) => {
    let release = () => {}
    hold = new Promise((r) => (release = r))
    const reached = new Promise<void>((r) => (asked = r))
    const running = start()
    try {
      await reached
      await during()
    } finally {
      release()
      hold = asked = null
    }
    return running
  }
  const linked = async (name: string) => {
    const { opengymLinks } = await import('@/db/schema')
    const u = await signUp(name)
    await h.db.insert(opengymLinks).values({ userId: u.id, baseUrl: base, token: 'tok-1' })
    return u
  }
  const tapeOf = async (cookie: string) => (await call(measurements, 'GET', '/x?from=2026-01-01&to=2026-12-31', { cookie })).json.items as { kind: string; value: number }[]

  it('skips a day that does not exist and brings the rest', async () => {
    const u = await linked('og-dates')
    remote.bodyweight = [{ d: '2026-02-30', w: 81 }, { d: '2026-10-01', w: 80 }]
    remote.measurements = [{ d: '2026-02-30', waist: 91 }, { d: '2026-13-01', waist: 91 }, { d: '0000-01-01', waist: 91 }, { d: '2028-02-29', waist: 89 }, { d: '2026-10-01', waist: 90 }]
    const r = await call(runSync, 'POST', '/x', { cookie: u.cookie })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ changed: 1, imported: 1, measurements: 2 }) // the leap day is a real one
    expect(await tapeOf(u.cookie)).toMatchObject([{ kind: 'waist', value: 90 }])
  })

  it('disconnecting during a sync leaves nothing behind', async () => {
    const u = await linked('og-race')
    remote.bodyweight = [{ d: '2026-10-01', w: 80 }]
    remote.measurements = [{ d: '2026-10-01', waist: 90 }]
    const r = (await whileSyncing(
      () => call(runSync, 'POST', '/x', { cookie: u.cookie }),
      () => call(unlink, 'DELETE', '/x?removeImported=1', { cookie: u.cookie }),
    )) as { status: number }
    expect(r.status).toBe(404)
    expect(await list(u.cookie)).toEqual([])
    expect(await tapeOf(u.cookie)).toEqual([])
  })

  it('a page opened during a sync waits for it and shows what it brought', async () => {
    const u = await linked('og-wait')
    remote.measurements = [{ d: '2026-10-01', waist: 90 }]
    let page: Promise<{ kind: string; value: number }[]> | null = null
    await whileSyncing(
      () => call(runSync, 'POST', '/x', { cookie: u.cookie }),
      async () => {
        page = tapeOf(u.cookie)
        await new Promise((r) => setTimeout(r, 50)) // long enough to answer early, if it did not wait
      },
    )
    expect(await page!).toMatchObject([{ kind: 'waist', value: 90 }])
  })

  it('a value entered while a sync is writing stays yours', async () => {
    const { syncMeasurements, syncWeights } = await import('@/modules/integration/opengym')
    const { bodyMeasurements, bodyWeights } = await import('@/db/schema')
    const u = await signUp('og-edit')
    const day = { userId: u.id, date: '2026-10-01', source: 'opengym' as const }
    // the sync reads the rows, and before it writes the user corrects one
    const editedAfterRead = (table: typeof bodyWeights | typeof bodyMeasurements, edit: () => Promise<unknown>) =>
      new Proxy(h.db, {
        get: (db, key) =>
          key !== 'select'
            ? Reflect.get(db, key)
            : () => ({ from: () => ({ where: async () => { const rows = await db.select().from(table).where(eq(table.userId, u.id)); await edit(); return rows } }) }),
      })
    for (const there of [91, null]) {
      // 91: openGym has another value for the day; null: the day is gone there
      await h.db.delete(bodyMeasurements).where(eq(bodyMeasurements.userId, u.id))
      await h.db.delete(bodyWeights).where(eq(bodyWeights.userId, u.id))
      await h.db.insert(bodyMeasurements).values({ ...day, kind: 'waist', value: 90 })
      await h.db.insert(bodyWeights).values({ ...day, weightKg: 80 })
      const tape = editedAfterRead(bodyMeasurements, () => call(addMeasurement, 'POST', '/x', { cookie: u.cookie, body: { date: day.date, kind: 'waist', value: 88 } }))
      const scale = editedAfterRead(bodyWeights, () => call(addWeight, 'POST', '/x', { cookie: u.cookie, body: { date: day.date, weightKg: 79 } }))
      expect(await syncMeasurements(tape, u.id, remoteMeasurements({ state: { measurements: there ? [{ d: day.date, waist: there }] : [] } }))).toBe(0)
      expect(await syncWeights(scale, u.id, new Map(there ? [[day.date, there]] : []))).toMatchObject({ changed: 0, removed: 0, imported: 0 })
      expect(await tapeOf(u.cookie)).toMatchObject([{ kind: 'waist', value: 88 }])
      expect(await list(u.cookie)).toMatchObject([{ weightKg: 79, source: 'manual' }])
    }
    // the same for a day that had no weight when the sync looked
    const newDay = editedAfterRead(bodyWeights, () => call(addWeight, 'POST', '/x', { cookie: u.cookie, body: { date: '2026-10-02', weightKg: 78 } }))
    expect(await syncWeights(newDay, u.id, new Map([['2026-10-02', 80]]))).toMatchObject({ changed: 0, imported: 0 })
  })

  it('does not stall pages while openGym is down: one try, then a pause', async () => {
    const { syncIfStale } = await import('@/modules/integration/opengym')
    const { opengymLinks } = await import('@/db/schema')
    const u = await signUp('og-down')
    await h.db.insert(opengymLinks).values({ userId: u.id, baseUrl: 'http://127.0.0.1:9', token: 't' })
    await syncIfStale(h.db, u.id) // fails fast (connection refused) and records the attempt
    const t0 = Date.now()
    await Promise.all([syncIfStale(h.db, u.id), syncIfStale(h.db, u.id)])
    expect(Date.now() - t0).toBeLessThan(200)
    const st = await call(linkStatus, 'GET', '/x', { cookie: u.cookie })
    expect(st.json.lastError).toBeTruthy()
  })

  it('refuses servers that are not openGym', async () => {
    const u = await signUp('og2')
    const r = await call(link, 'POST', '/x', { cookie: u.cookie, body: { baseUrl: 'http://127.0.0.1:9', code: 'K7WQ2MZP' } })
    expect(r.status).toBe(400)
    expect(r.json.error.code).toBe('not_opengym')
  })
})
