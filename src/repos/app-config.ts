// app_config: settings of the whole server (VAPID keys, the AI provider), one JSON value per key.
import { eq, sql } from 'drizzle-orm'
import type { RepoCtx } from '.'

export function appConfigRepo({ db, dialect, t }: RepoCtx) {
  const c = t.appConfig
  return {
    async get<T = unknown>(key: string): Promise<T | null> {
      const [row] = await db.select().from(c).where(eq(c.key, key))
      return row ? (row.value as T) : null
    },
    /** Stores the value unless the key has one already (two servers starting at once keep the first). */
    putIfAbsent: (key: string, value: unknown) => dialect.insertOrIgnore(db, c, { key, value }),
    set: (key: string, value: unknown) => dialect.upsert(db, c, { key, value }, { target: c.key, set: { value, updatedAt: new Date() } }),
    async remove(key: string) {
      await db.delete(c).where(eq(c.key, key))
    },
    /** The database answers at all (the health check). */
    async ping() {
      await db.execute(sql`select 1`)
    },
  }
}
