import { describe, expect, it } from 'vitest'
import { OFF_REFRESH_DAYS_DEFAULT, OFF_REFRESH_DAYS_MAX, offRefreshDays } from '@/lib/offRefresh'

describe('off refresh days', () => {
  it('defaults to 30 days when the setting is absent', () => {
    expect(OFF_REFRESH_DAYS_DEFAULT).toBe(30)
    expect(offRefreshDays(undefined)).toBe(30)
    expect(offRefreshDays({})).toBe(30)
  })

  it('keeps 0 as never and guards odd stored values', () => {
    expect(offRefreshDays({ offRefreshDays: 0 })).toBe(0)
    expect(offRefreshDays({ offRefreshDays: 7 })).toBe(7)
    expect(offRefreshDays({ offRefreshDays: OFF_REFRESH_DAYS_MAX + 5 })).toBe(OFF_REFRESH_DAYS_MAX)
    expect(offRefreshDays({ offRefreshDays: -3 })).toBe(30)
    expect(offRefreshDays({ offRefreshDays: Number.NaN })).toBe(30)
  })
})
