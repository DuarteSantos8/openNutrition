// "Usually with": foods that keep showing up in the same meal as something already in it (the coffee
// that comes with the toast). From the last 90 days, at least three times and in at least half of the
// meals with that food. Your usual amount comes along.
import { and, desc, eq, gte, inArray, isNotNull, lte, ne } from 'drizzle-orm'
import type { Db } from '@/db'
import type { NutrientMap } from '@/lib/nutrients/registry'
import { diaryEntries } from '@/db/schema'
import { DRINKS_SLOT } from './service'

const LOOK_BACK = 90

export interface Companion {
  foodId: string
  name: string
  amount: number
  unit: string
  energy: number | null
  /** of that amount, so it can be shown at once when it is logged without a connection */
  nutrients: NutrientMap
  with: string
}

const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

export async function companions(db: Db, userId: string, date: string): Promise<Record<string, Companion[]>> {
  const today = await db
    .select({ slot: diaryEntries.mealSlot, foodId: diaryEntries.foodId, name: diaryEntries.name })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, date), isNotNull(diaryEntries.foodId)))
  if (!today.length) return {}
  const inPast = and(gte(diaryEntries.date, addDays(date, -LOOK_BACK)), lte(diaryEntries.date, addDays(date, -1)))
  const past = await db
    .select({ date: diaryEntries.date, slot: diaryEntries.mealSlot, foodId: diaryEntries.foodId })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inPast, isNotNull(diaryEntries.foodId)))
  // past meals as sets of foods
  const meals = new Map<string, Set<string>>()
  for (const e of past) {
    if (e.slot === DRINKS_SLOT) continue
    const k = `${e.date}|${e.slot}`
    meals.set(k, (meals.get(k) ?? new Set()).add(e.foodId!))
  }
  // eaten today already, in whatever meal: it was moved there, or that was enough of it
  const eaten = new Set(today.map((e) => e.foodId!))
  const best: { slot: string; foodId: string; with: string }[] = []
  for (const slot of new Set(today.map((e) => e.slot))) {
    if (slot === DRINKS_SLOT) continue
    const here = today.filter((e) => e.slot === slot)
    const found = new Map<string, { score: number; with: string }>()
    for (const anchor of here) {
      const withAnchor = [...meals.values()].filter((m) => m.has(anchor.foodId!))
      if (withAnchor.length < 3) continue
      const counts = new Map<string, number>()
      for (const m of withAnchor) for (const f of m) if (!eaten.has(f)) counts.set(f, (counts.get(f) ?? 0) + 1)
      for (const [f, n] of counts) {
        const share = n / withAnchor.length
        if (n >= 3 && share >= 0.5 && share > (found.get(f)?.score ?? 0)) found.set(f, { score: share, with: anchor.name })
      }
    }
    for (const [foodId, v] of [...found.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 2)) best.push({ slot, foodId, with: v.with })
  }
  if (!best.length) return {}
  // the latest entry of each of them, for its usual amount: names and nutrients of only these few are read
  const last = await db
    .selectDistinctOn([diaryEntries.foodId], { foodId: diaryEntries.foodId, name: diaryEntries.name, amount: diaryEntries.amount, unit: diaryEntries.unit, nutrients: diaryEntries.nutrients })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.foodId, best.map((b) => b.foodId)), inPast, ne(diaryEntries.mealSlot, DRINKS_SLOT)))
    .orderBy(diaryEntries.foodId, desc(diaryEntries.date), desc(diaryEntries.createdAt))
  const lastOf = new Map(last.map((e) => [e.foodId!, e]))
  const out: Record<string, Companion[]> = {}
  for (const b of best) {
    const e = lastOf.get(b.foodId)
    if (e) (out[b.slot] ??= []).push({ foodId: b.foodId, name: e.name, amount: e.amount, unit: e.unit, energy: e.nutrients.energy ?? null, nutrients: e.nutrients, with: b.with })
  }
  return out
}
