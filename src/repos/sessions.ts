// Sign-in sessions (the cookie's hash) and API tokens: who is calling.
import { and, eq, gt, isNull, lt, ne } from 'drizzle-orm'
import type { RepoCtx } from '.'

export function sessionsRepo({ db, t }: RepoCtx) {
  const s = t.sessions
  const u = t.users
  const tok = t.apiTokens
  return {
    async create(v: { id: string; userId: string; expiresAt: Date; userAgent: string | null }) {
      await db.insert(s).values(v)
    },
    async deleteExpired(now = new Date()) {
      await db.delete(s).where(lt(s.expiresAt, now))
    },
    /** The session with this id that has not expired, with its user. */
    async live(id: string, now = new Date()) {
      const [r] = await db.select({ user: u, session: s }).from(s).innerJoin(u, eq(u.id, s.userId)).where(and(eq(s.id, id), gt(s.expiresAt, now))).limit(1)
      return r ?? null
    },
    async extend(id: string, expiresAt: Date) {
      await db.update(s).set({ lastSeenAt: new Date(), expiresAt }).where(eq(s.id, id))
    },
    ofUser: (userId: string) => db.select().from(s).where(eq(s.userId, userId)),
    async remove(id: string) {
      await db.delete(s).where(eq(s.id, id))
    },
    async removeOthers(userId: string, keepId: string) {
      await db.delete(s).where(and(eq(s.userId, userId), ne(s.id, keepId)))
    },
    /** An API token that is not revoked, with its user. */
    async token(tokenHash: string) {
      const [r] = await db.select({ user: u, token: tok }).from(tok).innerJoin(u, eq(u.id, tok.userId)).where(and(eq(tok.tokenHash, tokenHash), isNull(tok.revokedAt))).limit(1)
      return r ?? null
    },
    async tokenUsed(id: string) {
      await db.update(tok).set({ lastUsedAt: new Date() }).where(eq(tok.id, id))
    },
  }
}
