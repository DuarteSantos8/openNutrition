// idempotency_keys: the stored answers of retried writes, and the claims that keep a reminder
// from going out twice (keys starting with push:).
import { and, eq, lt } from 'drizzle-orm'
import type { RepoCtx } from '.'

export function idempotencyRepo({ db, dialect, t }: RepoCtx) {
  const k = t.idempotencyKeys
  const byKey = (userId: string, key: string) => and(eq(k.userId, userId), eq(k.key, key))
  return {
    async find(userId: string, key: string) {
      const [row] = await db.select().from(k).where(byKey(userId, key)).limit(1)
      return row ?? null
    },
    /** Reserves the key for a write that is about to run: false if someone has it already. */
    reserve: (userId: string, key: string) => dialect.claim(db, k, { userId, key, status: 0, response: null }),
    /** Claims a one-time event (a reminder of a day): true for the first caller only. */
    claim: (userId: string, key: string) => dialect.claim(db, k, { userId, key, status: 200, response: null }),
    async takeOver(userId: string, key: string) {
      await db.update(k).set({ createdAt: new Date() }).where(byKey(userId, key))
    },
    async finish(userId: string, key: string, status: number, response: unknown) {
      await db.update(k).set({ status, response }).where(byKey(userId, key))
    },
    async release(userId: string, key: string) {
      await db.delete(k).where(byKey(userId, key))
    },
    async pruneOlderThan(at: Date) {
      await db.delete(k).where(lt(k.createdAt, at))
    },
  }
}
