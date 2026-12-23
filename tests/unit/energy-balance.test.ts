import { describe, expect, it } from 'vitest'
import { balanceDays, balanceMacros, balanceSummary, byWeek } from '@/lib/energyBalance'
import { burnedPayload, readWindow } from '@/lib/client/healthBurn'

const day = (date: string, energy?: number, incomplete = false) => ({ date, logged: energy !== undefined, incomplete, food: energy === undefined ? {} : { energy }, supplements: {} })

describe('energy balance', () => {
  const days = [day('2026-10-01', 2000), day('2026-10-02', 2600), day('2026-10-03', 1800, true), day('2026-10-04'), day('2026-10-05', 900)]
  const burned = [
    { date: '2026-10-01', active: 500, basal: 1700 },
    { date: '2026-10-02', active: 300, basal: 1700 },
    { date: '2026-10-03', active: 400, basal: 1700 },
    { date: '2026-10-04', active: 200, basal: 1700 },
    { date: '2026-10-05', active: 100, basal: 900 },
  ]
  const cols = balanceDays(days, burned, '2026-10-05')
  it('gives a balance only to whole, complete days with both sides', () => {
    expect(cols.map((c) => c.delta)).toEqual([-200, 600, undefined, undefined, undefined])
    expect(cols[4].open).toBe(true)
    expect(cols[3]).toMatchObject({ basal: 1700, active: 200, eaten: undefined })
  })
  it('sums up the period, with the weight it is worth', () => {
    const s = balanceSummary(cols)
    expect(s).toMatchObject({ days: 2, eaten: 2300, delta: 200, total: 400 })
    expect(s.burned).toBe((2200 + 2000 + 2100 + 1900) / 4)
    expect(s.kg).toBeCloseTo(400 / 7700)
  })
  it('averages the macros of the same whole days', () => {
    const ds = [{ ...day('2026-10-01', 2000), food: { energy: 2000, protein: 100, fat: 60 } }, { ...day('2026-10-02', 2000), food: { energy: 2000, protein: 140 } }, { ...day('2026-10-03', 1000), food: { energy: 1000, protein: 999 } }]
    const c = balanceDays(ds, [{ date: '2026-10-01', active: 0, basal: 2000 }, { date: '2026-10-02', active: 0, basal: 2000 }], '2026-10-09')
    expect(balanceMacros(ds, c)).toEqual({ protein: 120, carbohydrate: null, fat: 60 })
  })
  it('a resting energy the phone does not have means no balance', () => {
    expect(balanceDays([day('2026-10-01', 2000)], [{ date: '2026-10-01', active: 500, basal: null }], '2026-10-09')[0].delta).toBeUndefined()
  })
  it('groups a long period by week', () => {
    const w = byWeek(balanceDays(Array.from({ length: 10 }, (_, i) => day(`2026-10-${String(i + 1).padStart(2, '0')}`, 2000)), [], '2026-10-10'))
    expect(w.map((c) => c.d)).toEqual(['2026-10-01', '2026-10-08'])
    expect(w[1].open).toBe(true)
    expect(w[0].eaten).toBe(2000)
  })
})

describe('reading from Apple Health', () => {
  it('reads a long way back the first time, then from just before the last read', () => {
    expect(readWindow('2026-12-21', null)).toEqual({ from: '2025-11-16', to: '2026-12-21' })
    expect(readWindow('2026-12-21', '2026-12-20')).toEqual({ from: '2026-12-17', to: '2026-12-21' })
  })
  it('sends every day of the window, a day with nothing as nulls', () => {
    expect(burnedPayload('2026-12-19', '2026-12-21', [{ date: '2026-12-20', active: 300 }])).toEqual([
      { date: '2026-12-19', active: null, basal: null },
      { date: '2026-12-20', active: 300, basal: null },
      { date: '2026-12-21', active: null, basal: null },
    ])
  })
})
