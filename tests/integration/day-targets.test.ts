import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { GET as getTargets, PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { GET as history } from '@/app/api/v1/analytics/history/route'
import { PATCH as patchMe } from '@/app/api/v1/me/route'
import { PUT as putDay } from '@/app/api/v1/me/targets/day/route'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await call(putTargets, 'PUT', '/x', { cookie: alice.cookie, body: { effectiveFrom: '2026-10-01', targets: { energy: 2500, protein: 170, carbohydrate: 280, fat: 80 } } })
  await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { dayTargets: { enabled: true, source: 'weekdays', weekdays: [1, 3, 5], extraKcal: 200 } } } })
})
afterAll(() => h.close())

describe('training-day targets through the API', () => {
  it('a Monday is a training day, a Sunday a rest day; the base stays what was set', async () => {
    const mon = await call(getTargets, 'GET', '/x?date=2026-10-19', { cookie: alice.cookie })
    expect(mon.json.current).toMatchObject({ energy: 2700, carbohydrate: 330, protein: 170 })
    expect(mon.json.base).toMatchObject({ energy: 2500 })
    expect(mon.json.day).toEqual({ training: true, delta: 200, scheduled: true, marked: false })
    const sun = await call(getTargets, 'GET', '/x?date=2026-10-18', { cookie: alice.cookie })
    expect(sun.json.day).toEqual({ training: false, delta: -150, scheduled: false, marked: false })
  })
  it('history judges each day by its own target', async () => {
    const r = await call(history, 'GET', '/x?from=2026-10-12&to=2026-10-18', { cookie: alice.cookie })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2700, 2350, 2700, 2350, 2700, 2350, 2350])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
  })
  it('a day marked by hand: skip Wednesday, train Thursday, and the week still adds up (#91)', async () => {
    const day = (date: string, training: boolean | null) => call(putDay, 'PUT', '/x', { cookie: alice.cookie, body: { date, training } })
    const wed = await day('2026-10-14', false)
    expect(wed.status).toBe(200)
    expect(wed.json).toEqual({ training: false, scheduled: true, marked: true })
    expect((await day('2026-10-15', true)).json).toEqual({ training: true, scheduled: false, marked: true })
    const thu = await call(getTargets, 'GET', '/x?date=2026-10-15', { cookie: alice.cookie })
    expect(thu.json.current).toMatchObject({ energy: 2700, carbohydrate: 330 })
    expect(thu.json.day).toEqual({ training: true, delta: 200, scheduled: false, marked: true })
    const r = await call(history, 'GET', '/x?from=2026-10-12&to=2026-10-18', { cookie: alice.cookie })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2700, 2350, 2350, 2700, 2700, 2350, 2350])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
    // tapping again, or marking a day as what the schedule says, puts it back on the schedule
    expect((await day('2026-10-15', false)).json).toEqual({ training: false, scheduled: false, marked: false })
    expect((await day('2026-10-14', null)).json).toEqual({ training: true, scheduled: true, marked: false })
    const back = await call(getTargets, 'GET', '/x?date=2026-10-15', { cookie: alice.cookie })
    expect(back.json.day).toEqual({ training: false, delta: -150, scheduled: false, marked: false })
    expect((await day('2026-10-15', 'yes' as unknown as boolean)).status).toBe(400)
  })
  it('a custom week: each weekday its own amount, and a week that does not have seven days is refused', async () => {
    const perDay = [0, -100, -100, -100, -100, -100, 500]
    const ok = await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay } } } })
    expect(ok.status).toBe(200)
    const sat = await call(getTargets, 'GET', '/x?date=2026-10-24', { cookie: alice.cookie })
    expect(sat.json.current).toMatchObject({ energy: 3000, carbohydrate: 405, protein: 170 })
    expect(sat.json.day).toEqual({ training: null, delta: 500, scheduled: null, marked: false })
    const r = await call(history, 'GET', '/x?from=2026-10-12&to=2026-10-18', { cookie: alice.cookie })
    const energy = r.json.days.map((d: { targets: { energy: number } }) => d.targets.energy)
    expect(energy).toEqual([2400, 2400, 2400, 2400, 2400, 3000, 2500])
    expect(energy.reduce((a: number, b: number) => a + b, 0)).toBe(7 * 2500)
    const bad = await call(patchMe, 'PATCH', '/x', { cookie: alice.cookie, body: { settings: { dayTargets: { enabled: true, source: 'custom', weekdays: [], extraKcal: 200, perDay: [0, 100] } } } })
    expect(bad.status).toBe(400)
    // my own week has no training or rest days to switch
    const own = await call(putDay, 'PUT', '/x', { cookie: alice.cookie, body: { date: '2026-10-24', training: true } })
    expect(own.status).toBe(409)
  })
})
