// Weekly check-ins and the daily intake and weight they are based on.
import { and, count, desc, eq, gte, lte, sql } from 'drizzle-orm'
import type { RepoCtx } from '.'

type Tables = typeof import('@/db/schema')
type NewCheckIn = Tables['checkIns']['$inferInsert']

export function checkinRepo({ db, dialect, t }: RepoCtx) {
  const d = t.diaryEntries
  const c = t.checkIns
  return {
    /** Per logged day: energy eaten, how many entries, and how many of them have no energy value. */
    async dailyEnergy(userId: string, from: string, to: string) {
      const rows = await db
        .select({
          date: d.date,
          kcal: sql<number>`coalesce(sum(${dialect.jsonNum(d.nutrients, 'energy')}), 0)`.mapWith(Number),
          entries: count(),
          unknown: sql<number>`sum(case when ${dialect.jsonHas(d.nutrients, 'energy')} then 0 else 1 end)`.mapWith(Number),
        })
        .from(d)
        .where(and(eq(d.userId, userId), gte(d.date, from), lte(d.date, to)))
        .groupBy(d.date)
      return rows.map((r) => ({ ...r, entries: Number(r.entries) }))
    },
    weightsBetween: (userId: string, from: string, to: string) => {
      const bw = t.bodyWeights
      return db
        .select({ date: bw.date, kg: bw.weightKg })
        .from(bw)
        .where(and(eq(bw.userId, userId), gte(bw.date, from), lte(bw.date, to)))
    },
    recent: (userId: string, limit: number) => db.select().from(c).where(eq(c.userId, userId)).orderBy(desc(c.date)).limit(limit),
    /** One check-in per day: deciding again replaces it. */
    async put(v: NewCheckIn) {
      const [r] = await dialect.upsertReturning(db, c, v, { target: [c.userId, c.date], set: v })
      return r
    },
  }
}
