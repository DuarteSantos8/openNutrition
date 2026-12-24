// What is ticked off on the shopping list. Kept on this device, so a look at another screen (or a phone that
// throws the app out) in the middle of the shop costs nothing. There is nothing to sync: the list is worked out
// anew from the plan every time.
export interface Bought {
  /** how much of it was on the list then */
  n: number
  at: number
}
export type Ticks = Record<string, Bought>

/** By then the next shop is a new one: the same oats are to be bought again. */
const FORGET = 2 * 86_400_000

const place = (userId: string) => `on.shop.${userId}`

/** Still ticked: also when a day has passed and less of it is planned, but not when more has been planned since. */
export const isBought = (ticks: Ticks, key: string, n: number) => !!ticks[key] && ticks[key].n >= n

/** `n`: how much is on the list; null takes the tick away again. */
export function withTick(ticks: Ticks, key: string, n: number | null): Ticks {
  const next = { ...ticks }
  if (n === null) delete next[key]
  else next[key] = { n, at: Date.now() }
  return next
}

export function parseTicks(raw: string | null, now: number): Ticks {
  try {
    const all = Object.entries((JSON.parse(raw ?? '{}') ?? {}) as Ticks)
    return Object.fromEntries(all.filter(([, b]) => typeof b?.n === 'number' && Math.abs(now - b.at) < FORGET))
  } catch {
    return {}
  }
}

export function readTicks(userId: string): Ticks {
  try {
    return parseTicks(localStorage.getItem(place(userId)), Date.now())
  } catch {
    return {}
  }
}

export function writeTicks(userId: string, ticks: Ticks) {
  try {
    if (Object.keys(ticks).length) localStorage.setItem(place(userId), JSON.stringify(ticks))
    else localStorage.removeItem(place(userId))
  } catch {
    // no storage: they last as long as the page is open
  }
}
