// "Today" for a person, from their time zone setting: what assistants (and reminders) use when no
// client sends its own date.
import { describe, expect, it } from 'vitest'
import { isTimeZone, userToday } from '@/lib/userToday'

describe('userToday', () => {
  it('uses the time zone setting, not the server clock', () => {
    // 23:30 UTC on Oct 10 is already Oct 11 in Zurich (CEST, +2)
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-10-10T23:30:00Z'))).toEqual({ date: '2026-10-11', timezone: 'Europe/Zurich', source: 'setting' })
  })

  it('handles the night the clocks go back (Oct 25, 2026)', () => {
    // 00:30 local CEST (+2) = 22:30 UTC Oct 24; 02:30 the second time (CET, +1) = 01:30 UTC Oct 25
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-10-24T22:30:00Z')).date).toBe('2026-10-25')
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-10-25T01:30:00Z')).date).toBe('2026-10-25')
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-10-25T22:59:00Z')).date).toBe('2026-10-25')
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-10-25T23:00:00Z')).date).toBe('2026-10-26')
  })

  it('handles the night the clocks go forward (Mar 29, 2026)', () => {
    // 00:30 local CET (+1) = 23:30 UTC Mar 28; 23:30 local CEST (+2) = 21:30 UTC Mar 29
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-03-28T23:30:00Z')).date).toBe('2026-03-29')
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-03-29T21:30:00Z')).date).toBe('2026-03-29')
    expect(userToday({ timezone: 'Europe/Zurich' }, new Date('2026-03-29T22:00:00Z')).date).toBe('2026-03-30')
  })

  it('a day that starts at 04:00 keeps 03:00 on the evening before', () => {
    // 03:00 Zurich (CET, +1) on Dec 16 = 02:00 UTC
    expect(userToday({ timezone: 'Europe/Zurich', dayStartHour: 4 }, new Date('2026-12-16T02:00:00Z')).date).toBe('2026-12-15')
  })

  it('without a time zone it says so and uses UTC', () => {
    expect(userToday({}, new Date('2026-10-10T23:30:00Z'))).toEqual({ date: '2026-10-10', timezone: 'UTC', source: 'utc' })
    expect(userToday({ timezone: 'Not/AZone' }, new Date('2026-10-10T23:30:00Z')).source).toBe('utc')
  })

  it('knows a real IANA zone from a made-up one', () => {
    expect(isTimeZone('Europe/Zurich')).toBe(true)
    expect(isTimeZone('America/Argentina/Buenos_Aires')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
  })
})
