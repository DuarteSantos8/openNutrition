// Which meal is it now? The clock gives a first guess, but not everybody has lunch before three. Whoever puts food into
// lunch at half past three a few times gets lunch at that hour. It is kept on this device only and has no setting:
// the meal stands on the screen and can be changed there, and that is what it learns from.

/** [day, hour, meal]: one for each meal and hour of a day, however much was logged */
type Seen = [string, number, string]
const KEEP = 80
const LATEST = 10
/** as often as this at about that hour, and most of the time, before it counts */
const ENOUGH = 3

let user: string | null = null
const key = () => `on.mealTimes.${user}`

function read(): Seen[] {
  if (!user) return []
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key()) ?? '[]')
    return Array.isArray(v) ? v.filter((s): s is Seen => Array.isArray(s) && typeof s[0] === 'string' && typeof s[1] === 'number' && typeof s[2] === 'string') : []
  } catch {
    return []
  }
}

export function setMealTimesUser(id: string | null) {
  user = id
}

const planKey = () => `on.plannedTo.${user}`

/** Food waits on a day ahead: then Today leads to the shopping list. */
export function rememberPlanned(date: string) {
  try {
    if (user && date > (localStorage.getItem(planKey()) ?? '')) localStorage.setItem(planKey(), date)
  } catch {}
}
export function plannedAhead(today: string): boolean {
  try {
    return !!user && (localStorage.getItem(planKey()) ?? '') > today
  } catch {
    return false
  }
}

/** Food that was just sent: into a meal of the day that is running now? */
export function learnMeal(path: string, body: unknown, today: string) {
  if (!/^\/api\/v1\/(diary\/entries|saved-meals\/[^/]+\/log|ai\/analyses\/[^/]+\/confirm)$/.test(path)) return
  const { date, mealSlot } = (body ?? {}) as { date?: unknown; mealSlot?: unknown }
  if (typeof date === 'string' && date > today) rememberPlanned(date)
  if (date === today && typeof mealSlot === 'string') rememberMeal(today, mealSlot)
}

export function rememberMeal(day: string, meal: string, hour = new Date().getHours()) {
  if (!user) return
  const seen = read()
  if (seen.some((s) => s[0] === day && s[1] === hour && s[2] === meal)) return
  try {
    localStorage.setItem(key(), JSON.stringify([...seen, [day, hour, meal]].slice(-KEEP)))
  } catch {
    // no room or private mode: the clock decides
  }
}

/** The meal this person usually has at about that hour, null when there is none. */
export function usualMeal(ids: string[], hour: number): string | null {
  // only the latest ones, so that a new habit takes over within some days
  const near = read().filter(([, h, meal]) => ids.includes(meal) && Math.min(Math.abs(h - hour), 24 - Math.abs(h - hour)) <= 1).slice(-LATEST)
  const days = new Map<string, Set<string>>()
  for (const [day, , meal] of near) days.set(meal, (days.get(meal) ?? new Set()).add(day))
  const all = [...days.values()].reduce((n, d) => n + d.size, 0)
  for (const [meal, d] of days) if (d.size >= ENOUGH && d.size > all * 0.6) return meal
  return null
}
