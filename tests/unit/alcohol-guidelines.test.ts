import { describe, expect, it } from 'vitest'
import { alcoholNotices, canadaZone, dailyLimit, defaultGuideline, guidelineSex } from '@/lib/alcoholGuidelines'

describe('alcohol guidelines', () => {
  it('picks Italy for Italian and the UK otherwise, a stored choice wins', () => {
    expect(defaultGuideline('it')).toBe('it')
    expect(defaultGuideline('en')).toBe('uk')
    expect(defaultGuideline('de', 'ca')).toBe('ca')
    expect(defaultGuideline('it', 'nonsense')).toBe('it')
  })
  it('compares an average week with the UK limit of 14 units of 8 g', () => {
    expect(alcoholNotices('uk', 'male', 112, [])).toEqual([{ kind: 'week', ok: true, limit: 112 }])
    expect(alcoholNotices('uk', 'female', 113, [])).toEqual([{ kind: 'week', ok: false, limit: 112 }])
    expect(alcoholNotices('uk', 'male', null, [])).toEqual([])
  })
  it('puts a week in the Canadian zone: up to 2 drinks, 3 to 6, 7 or more', () => {
    expect(canadaZone(26.9)).toBe('low')
    expect(canadaZone(27)).toBe('moderate')
    expect(canadaZone(80)).toBe('moderate')
    expect(canadaZone(94.2)).toBe('high')
  })
  it('counts the days above the Italian daily limit, 2 units for men and 1 for the rest', () => {
    expect(alcoholNotices('it', 'male', 50, [24, 25, 0])).toEqual([{ kind: 'day', ok: false, limit: 24, n: 1 }])
    expect(alcoholNotices('it', 'female', 50, [12, 13])).toEqual([{ kind: 'day', ok: false, limit: 12, n: 1 }])
    expect(alcoholNotices('it', 'female', 0, [0, 12])).toEqual([{ kind: 'day', ok: true, limit: 12, n: 0 }])
    expect(dailyLimit('it', 'male')).toBe(24)
    expect(dailyLimit('uk', 'male')).toBeNull()
  })
  it('takes the sex from the profile, the lower limit when unknown', () => {
    expect(guidelineSex({ sex: 'male' })).toBe('male')
    expect(guidelineSex({ sex: 'other', calcAs: 'male' })).toBe('male')
    expect(guidelineSex({ sex: 'other' })).toBe('female')
    expect(guidelineSex(null)).toBe('female')
  })
  it('warns about days of 60 g or more with any guideline', () => {
    expect(alcoholNotices('ca', 'male', 10, [59, 60, 90]).at(-1)).toEqual({ kind: 'episode', n: 2 })
    expect(alcoholNotices('uk', 'male', 10, [59])).not.toContainEqual(expect.objectContaining({ kind: 'episode' }))
  })
})
