// A person's own portions of a food ("my scoop", "my bowl").
import { and, asc, count, eq } from 'drizzle-orm'
import type { RepoCtx } from '.'

export function servingsRepo({ db, dialect, t }: RepoCtx) {
  const s = t.userServings
  return {
    list(userId: string, foodId?: string) {
      const where = foodId ? and(eq(s.userId, userId), eq(s.foodId, foodId)) : eq(s.userId, userId)
      return db.select().from(s).where(where).orderBy(asc(s.createdAt))
    },
    async countFor(userId: string, foodId: string): Promise<number> {
      const [r] = await db.select({ n: count() }).from(s).where(and(eq(s.userId, userId), eq(s.foodId, foodId)))
      return Number(r?.n ?? 0)
    },
    /** The same name again replaces the old size. */
    async put(v: { userId: string; foodId: string; label: string; quantity: number; unit: 'g' | 'ml' }) {
      const [r] = await dialect.upsertReturning(db, s, v, { target: [s.userId, s.foodId, s.label], set: { quantity: v.quantity, unit: v.unit } })
      return r
    },
    /** false when there was none */
    async remove(userId: string, id: string): Promise<boolean> {
      return (await dialect.deleteReturning(db, s, and(eq(s.id, id), eq(s.userId, userId)))).length > 0
    },
  }
}
