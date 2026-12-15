// The person's own date and clock, from their time zone setting (an IANA zone such as
// Europe/Zurich). Intl does the calendar maths, daylight saving time included.

/** The zone for anyone who has not set one: reminders and assistants agree on it. */
export const DEFAULT_TIME_ZONE = 'Europe/Zurich'

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * Local date and minutes after midnight in a time zone. With a day start (settings.dayStartHour) the
 * date is the person's day: before that hour it is still the day before, the clock stays the clock.
 */
export function localNow(now: Date, tz: string, dayStartHour = 0): { date: string; minutes: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const parts = fmt.formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0'
  const clock = { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) }
  const h = dayStartHour > 0 && dayStartHour <= 6 ? Math.floor(dayStartHour) : 0
  // by the local clock, not by subtracting hours: a day with a clock change is 23 or 25 hours long
  if (!h || clock.minutes >= h * 60) return clock
  return { date: new Date(Date.parse(`${clock.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), minutes: clock.minutes }
}

/**
 * Today for someone the server cannot ask (an assistant connected through MCP, a reminder): their
 * time zone setting and day start when set, else the default zone, and the answer says which it used.
 */
export function userToday(settings: { timezone?: string; dayStartHour?: number }, now = new Date()): { date: string; timezone: string; source: 'setting' | 'default' } {
  const tz = settings.timezone && isTimeZone(settings.timezone) ? settings.timezone : null
  const zone = tz ?? DEFAULT_TIME_ZONE
  return { date: localNow(now, zone, settings.dayStartHour).date, timezone: zone, source: tz ? 'setting' : 'default' }
}
