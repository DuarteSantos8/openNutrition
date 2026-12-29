import { describe, expect, it } from 'vitest'
import { historyTotals } from '@/lib/historyTotals'

describe('history totals after an offline upgrade (#209)', () => {
  it('keeps ordinary food, zero and missing values distinct', () => {
    expect(historyTotals({ food: { energy: 100, fat: 0 }, supplements: {} })).toEqual({ energy: 100, fat: 0 })
    expect(historyTotals({ food: {}, supplements: {} }).energy).toBeUndefined()
  })

  it('adds the counted supplement map once without changing cached food', () => {
    const row = { food: { energy: 100 }, supplements: { energy: 90, protein: 20 } }
    expect(historyTotals(row)).toEqual({ energy: 190, protein: 20 })
    expect(row.food).toEqual({ energy: 100 })
    expect(historyTotals({ food: {}, supplements: row.supplements })).toEqual(row.supplements)
  })

  it('uses a supplied combined total directly', () => {
    const combined = { energy: 190 }
    expect(historyTotals({ food: { energy: 100 }, supplements: { energy: 90 }, combined })).toBe(combined)
  })
})
