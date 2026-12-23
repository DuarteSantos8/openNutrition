// Energy in and out for the Energy card in Stats: what was eaten (food and the supplements that
// count) against what Apple Health says was burned (resting + active), per day or, over a long
// period, per week. The balance only counts whole days that have both: a logged day whose energy is
// complete, the resting energy known, and not today, which is not over.
import { KCAL_PER_KG } from './expenditure'

export interface BalanceDayIn {
  date: string
  logged: boolean
  incomplete: boolean
  food: { energy?: number; protein?: number; carbohydrate?: number; fat?: number }
  supplements: { energy?: number }
}
export interface BurnedIn {
  date: string
  active: number | null
  basal: number | null
}
export interface BalanceCol {
  d: string
  basal?: number
  active?: number
  eaten?: number
  delta?: number
  open?: boolean
}
export interface BalanceSummary {
  /** whole days with a balance */
  days: number
  burned: number | null
  active: number | null
  eaten: number | null
  delta: number | null
  total: number | null
  kg: number | null
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function balanceDays(days: BalanceDayIn[], burned: BurnedIn[], today: string): BalanceCol[] {
  const by = new Map(burned.map((b) => [b.date, b]))
  return days.map((d) => {
    const b = by.get(d.date)
    const eaten = d.logged && d.food.energy !== undefined ? d.food.energy + (d.supplements.energy ?? 0) : undefined
    const basal = b?.basal ?? undefined
    const active = b?.active ?? undefined
    const open = d.date >= today
    const whole = !open && eaten !== undefined && !d.incomplete && basal !== undefined
    return { d: d.date, basal, active, eaten, open, delta: whole ? eaten! - (basal! + (active ?? 0)) : undefined }
  })
}

/** Over a long period one column a week (the mean of its days that have each value). */
export function byWeek(cols: BalanceCol[]): BalanceCol[] {
  const out: BalanceCol[] = []
  for (let i = 0; i < cols.length; i += 7) {
    const w = cols.slice(i, i + 7)
    const m = (k: 'basal' | 'active' | 'eaten' | 'delta') => mean(w.flatMap((c) => (c[k] === undefined ? [] : [c[k]!]))) ?? undefined
    out.push({ d: w[0].d, basal: m('basal'), active: m('active'), eaten: m('eaten'), delta: m('delta'), open: w.some((c) => c.open) })
  }
  return out
}

export type Macros = { protein: number | null; carbohydrate: number | null; fat: number | null }

/** The average macros of the days that have a balance, so they go with "eaten a day". */
export function balanceMacros(days: BalanceDayIn[], cols: BalanceCol[]): Macros {
  const whole = new Set(cols.filter((c) => c.delta !== undefined).map((c) => c.d))
  const ds = days.filter((d) => whole.has(d.date))
  const m = (k: 'protein' | 'carbohydrate' | 'fat') => mean(ds.flatMap((d) => (d.food[k] === undefined ? [] : [d.food[k]!])))
  return { protein: m('protein'), carbohydrate: m('carbohydrate'), fat: m('fat') }
}

export function balanceSummary(cols: BalanceCol[]): BalanceSummary {
  const whole = cols.filter((c) => c.delta !== undefined)
  const burnedDays = cols.filter((c) => !c.open && c.basal !== undefined)
  const total = whole.length ? whole.reduce((a, c) => a + c.delta!, 0) : null
  return {
    days: whole.length,
    burned: mean(burnedDays.map((c) => c.basal! + (c.active ?? 0))),
    active: mean(cols.filter((c) => !c.open && c.active !== undefined).map((c) => c.active!)),
    eaten: mean(whole.map((c) => c.eaten!)),
    delta: mean(whole.map((c) => c.delta!)),
    total,
    kg: total === null ? null : total / KCAL_PER_KG,
  }
}
