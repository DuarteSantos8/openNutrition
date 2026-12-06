// Passkeys (WebAuthn credentials) of the accounts.
import { and, count, eq } from 'drizzle-orm'
import type { RepoCtx } from '.'

type NewPasskey = typeof import('@/db/schema').passkeys.$inferInsert

export function passkeysRepo({ db, dialect, t }: RepoCtx) {
  const p = t.passkeys
  const mine = (userId: string, id: string) => and(eq(p.id, id), eq(p.userId, userId))
  return {
    async byId(id: string) {
      const [r] = await db.select().from(p).where(eq(p.id, id)).limit(1)
      return r ?? null
    },
    ofUser: (userId: string) => db.select().from(p).where(eq(p.userId, userId)).orderBy(p.createdAt),
    async countOf(userId: string): Promise<number> {
      const [r] = await db.select({ n: count() }).from(p).where(eq(p.userId, userId))
      return Number(r?.n ?? 0)
    },
    async used(id: string, counter: number) {
      await db.update(p).set({ counter, lastUsedAt: new Date() }).where(eq(p.id, id))
    },
    async add(v: NewPasskey) {
      const [r] = await dialect.insertReturning(db, p, v)
      return r
    },
    /** false when the user has no passkey with this id */
    async rename(userId: string, id: string, name: string | null): Promise<boolean> {
      return (await dialect.updateReturning(db, p, { name }, mine(userId, id))).length > 0
    },
    async remove(userId: string, id: string) {
      await db.delete(p).where(mine(userId, id))
    },
  }
}
