import { describe, expect, it } from 'vitest'
import { cleanPlan, isLogged, plannedOn, weekdayOf, withSkip } from '@/lib/mealPlan'

const plan = [
  { id: 'a', mealId: 'oats', slot: 'breakfast', days: [1, 2, 3, 4, 5] },
  { id: 'b', mealId: 'pancakes', slot: 'breakfast', days: [0, 6] },
  { id: 'c', mealId: 'rice', slot: 'lunch', days: [1, 3] },
]

describe('meal plan', () => {
  it('knows the weekday of a date, 0 = Sunday', () => {
    expect(weekdayOf('2026-12-07')).toBe(1)
    expect(weekdayOf('2026-12-13')).toBe(0)
    expect(weekdayOf('2026-12-12')).toBe(6)
  })

  it('puts on a day only what is planned for its weekday', () => {
    expect(plannedOn(plan, '2026-12-07').map((p) => p.id)).toEqual(['a', 'c'])
    expect(plannedOn(plan, '2026-12-08').map((p) => p.id)).toEqual(['a'])
    expect(plannedOn(plan, '2026-12-13').map((p) => p.id)).toEqual(['b'])
    expect(plannedOn(undefined, '2026-12-07')).toEqual([])
  })

  it('counts a planned meal as eaten only from that meal in that slot', () => {
    expect(isLogged(plan[0], [{ savedMealId: 'oats', mealSlot: 'breakfast' }])).toBe(true)
    expect(isLogged(plan[0], [{ savedMealId: 'oats', mealSlot: 'lunch' }])).toBe(false)
    expect(isLogged(plan[0], [{ savedMealId: null, mealSlot: 'breakfast' }, { mealSlot: 'breakfast' }])).toBe(false)
  })

  it('tidies days, merges repeats and drops lines without a day', () => {
    expect(
      cleanPlan([
        { id: 'a', mealId: 'm', slot: 's', days: [3, 1, 3, 9, -1] },
        { id: 'b', mealId: 'm', slot: 's', days: [0] },
        { id: 'c', mealId: 'm', slot: 't', days: [] },
      ]),
    ).toEqual([{ id: 'a', mealId: 'm', slot: 's', days: [0, 1, 3] }])
  })

  it('leaves a meal out on one date only, and takes that back', () => {
    const without = withSkip(plan, 'a', '2026-12-07', true)
    expect(plannedOn(without, '2026-12-07').map((p) => p.id)).toEqual(['c'])
    expect(plannedOn(without, '2026-12-14').map((p) => p.id)).toEqual(['a', 'c'])
    expect(plannedOn(withSkip(without, 'a', '2026-12-07', false), '2026-12-07').map((p) => p.id)).toEqual(['a', 'c'])
    // kept once each, the latest 31
    const many = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))
    const [line] = cleanPlan([{ ...plan[0], skip: [...many, many[39]] }])
    expect(line.skip).toHaveLength(31)
    expect(line.skip!.at(-1)).toBe('2026-02-09')
    expect(cleanPlan([{ ...plan[0], skip: [] }])[0]).not.toHaveProperty('skip')
  })

  it('rests from the first to the last day of a pause', () => {
    const pause = { from: '2026-12-07', to: '2026-12-08' }
    expect(['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09'].map((d) => plannedOn(plan, d, pause).length)).toEqual([1, 0, 0, 2])
  })

  it('planned once more: back on a day it was left out', () => {
    const [line, ...rest] = cleanPlan([{ ...plan[0], skip: ['2026-12-07'] }, { ...plan[0], id: 'z' }])
    expect(rest).toEqual([])
    expect(line).not.toHaveProperty('skip')
  })
})
