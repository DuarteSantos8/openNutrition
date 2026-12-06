// Meal photo analyses.
import { and, eq, isNotNull, lt } from 'drizzle-orm'
import type { RepoCtx } from '.'

type Tables = typeof import('@/db/schema')
type NewAnalysis = Tables['aiAnalyses']['$inferInsert']

export function aiRepo({ db, dialect, t }: RepoCtx) {
  const a = t.aiAnalyses
  return {
    /** Photos past their keep-until date. */
    expiredPhotos: () => db.select({ id: a.id, imagePath: a.imagePath }).from(a).where(and(isNotNull(a.imagePath), lt(a.imageExpiresAt, new Date()))),
    async forgetPhoto(id: string) {
      await db.update(a).set({ imagePath: null, imageExpiresAt: null }).where(eq(a.id, id))
    },
    async add(v: NewAnalysis) {
      const [r] = await dialect.insertReturning(db, a, v)
      return r
    },
    /** Finishes a pending analysis; null when it is no longer pending (discarded meanwhile). */
    async finish(id: string, set: Partial<NewAnalysis>) {
      const [r] = await dialect.updateReturning(db, a, set, and(eq(a.id, id), eq(a.status, 'pending')))
      return r ?? null
    },
    async own(userId: string, id: string) {
      const [r] = await db.select().from(a).where(and(eq(a.id, id), eq(a.userId, userId))).limit(1)
      return r ?? null
    },
    async byId(id: string) {
      const [r] = await db.select().from(a).where(eq(a.id, id))
      return r ?? null
    },
    async update(id: string, set: Partial<NewAnalysis>) {
      await db.update(a).set(set).where(eq(a.id, id))
    },
  }
}
