import { beforeEach, describe, expect, it, vi } from 'vitest'
import { learnMeal, rememberMeal, setMealTimesUser, usualMeal } from '@/lib/client/mealTimes'

const ids = ['breakfast', 'lunch', 'dinner', 'snacks']
let store: Record<string, string>
beforeEach(() => {
  store = {}
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) })
  setMealTimesUser('a')
})
const days = (n: number, meal: string, hour: number, from = 1) => {
  for (let i = 0; i < n; i++) rememberMeal(`2026-11-${String(from + i).padStart(2, '0')}`, meal, hour)
}

describe('which meal is it now', () => {
  it('learns a late lunch after three days, an hour more or less, and nothing for other hours', () => {
    days(2, 'lunch', 15)
    expect(usualMeal(ids, 15)).toBeNull()
    days(3, 'lunch', 15)
    expect(usualMeal(ids, 15)).toBe('lunch')
    expect(usualMeal(ids, 16)).toBe('lunch')
    expect(usualMeal(ids, 18)).toBeNull()
  })
  it('much food on one day is one time', () => {
    for (let i = 0; i < 9; i++) rememberMeal('2026-11-01', 'lunch', 15)
    expect(usualMeal(ids, 15)).toBeNull()
  })
  it('whoever writes down the whole day in the evening gets no meal out of it', () => {
    for (let d = 1; d <= 9; d++) for (const m of ['breakfast', 'lunch', 'dinner']) days(1, m, 21, d)
    expect(usualMeal(ids, 21)).toBeNull()
  })
  it('a new habit takes over', () => {
    days(9, 'lunch', 15)
    days(8, 'dinner', 15, 10)
    expect(usualMeal(ids, 15)).toBe('dinner')
  })
  it('midnight is next to eleven, a meal that is gone does not count, another account has its own', () => {
    days(4, 'snacks', 23)
    expect(usualMeal(ids, 0)).toBe('snacks')
    expect(usualMeal(['breakfast', 'lunch'], 23)).toBeNull()
    setMealTimesUser('b')
    expect(usualMeal(ids, 23)).toBeNull()
  })
  it('only what is eaten today teaches: not the day before, not a plan, not a change', () => {
    const now = new Date().getHours()
    for (const today of ['2026-11-01', '2026-11-02', '2026-11-03']) {
      learnMeal('/api/v1/diary/entries', { date: '2026-10-30', mealSlot: 'dinner' }, today)
      learnMeal('/api/v1/diary/copy', { date: today, mealSlot: 'dinner' }, today)
      learnMeal('/api/v1/diary/entries', { date: today }, today)
    }
    expect(usualMeal(ids, now)).toBeNull()
    for (const today of ['2026-11-01', '2026-11-02', '2026-11-03']) learnMeal('/api/v1/saved-meals/x/log', { date: today, mealSlot: 'lunch' }, today)
    expect(usualMeal(ids, now)).toBe('lunch')
  })
  it('odd storage is no trouble', () => {
    for (const v of ['', '{', '7', '[1,null,["a"]]']) {
      store['on.mealTimes.a'] = v
      expect(usualMeal(ids, 12)).toBeNull()
    }
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } })
    expect(() => rememberMeal('2026-11-01', 'lunch', 12)).not.toThrow()
  })
})
