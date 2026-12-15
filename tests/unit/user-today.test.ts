// "Today" for a person, from their time zone setting: what assistants (and reminders) use when no
// client sends its own date.
import { describe, expect, it } from 'vitest'
import { DEFAULT_TIME_ZONE, isTimeZone, userToday } from '@/lib/userToday'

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

  it('without a time zone it says so and uses the default zone', () => {
    expect(userToday({}, new Date('2026-10-10T23:30:00Z'))).toEqual({ date: '2026-10-11', timezone: 'Europe/Zurich', source: 'default' })
    expect(userToday({ timezone: 'Not/AZone' }, new Date('2026-10-10T23:30:00Z')).source).toBe('default')
  })

  it('without a time zone assistants use the same default as reminders', () => {
    expect(userToday({}, new Date('2026-12-15T23:30:00Z'))).toEqual({ date: '2026-12-16', timezone: 'Europe/Zurich', source: 'default' })
    expect(DEFAULT_TIME_ZONE).toBe('Europe/Zurich')
  })

  it('a day start follows the local clock on DST days', () => {
    const z = { timezone: 'Europe/Zurich', dayStartHour: 4 }
    // 02:30 UTC on Mar 29 is 04:30 CEST (clocks went forward at 02:00 CET): the day has started
    expect(userToday(z, new Date('2026-03-29T02:30:00Z')).date).toBe('2026-03-29')
    // 02:30 UTC on Oct 25 is 03:30 CET: before 04:00, still the day before
    expect(userToday(z, new Date('2026-10-25T02:30:00Z')).date).toBe('2026-10-24')
  })

  it('knows a real IANA zone from a made-up one', () => {
    expect(isTimeZone('Europe/Zurich')).toBe(true)
    expect(isTimeZone('America/Argentina/Buenos_Aires')).toBe(true)
    expect(isTimeZone('Mars/Olympus')).toBe(false)
  })
})
