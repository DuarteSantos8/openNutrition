// Every way of adding food to the diary goes through the API client; this tells which meals got something.
// The meal note listens (components/MealNoteFlow.tsx), so no screen that logs has to know about it.

export interface Logged {
  date: string
  meal: string
  /** the new entry, when the answer names it; a write still waiting offline has a `pending:` id */
  id?: string
}

const LOGS = /^\/api\/v1\/(diary\/(entries(\/[^/]+\/duplicate)?|copy|autoplan)|saved-meals\/[^/]+\/log|ai\/analyses\/[^/]+\/confirm)$/
export const LOGGED = 'on:logged'
export const UNLOGGED = 'on:unlogged'

/** The entry a call took out of the diary, or null. */
export const unloggedBy = (method: string, path: string) => {
  const id = method === 'DELETE' ? /^\/api\/v1\/diary\/entries\/([^/]+)$/.exec(path)?.[1] : undefined
  return id ? decodeURIComponent(id) : null
}

type Row = { id?: string; date?: string; mealSlot?: string }

export function loggedBy(method: string, path: string, body: unknown, answer: unknown): Logged[] {
  if (method !== 'POST' || !LOGS.test(path)) return []
  const a = (answer ?? {}) as { entry?: Row; entries?: Row[] }
  // nothing copied (an empty day before) is nothing added
  if (a.entries && !a.entries.length) return []
  const rows = (a.entry ? [a.entry] : (a.entries ?? [])).flatMap((e) => (e.date && e.mealSlot ? [{ date: e.date, meal: e.mealSlot, id: e.id }] : []))
  if (rows.length) return rows
  const b = (body ?? {}) as { date?: string; mealSlot?: string; toDate?: string; toMeal?: string }
  const date = b.date ?? b.toDate
  const meal = b.mealSlot ?? b.toMeal
  return date && meal ? [{ date, meal }] : []
}
