// Database connection.
//
// DATABASE_URL selects the driver:
//   postgres://user:pass@host:5432/db  -> PostgreSQL via postgres.js (production)
//   pglite:memory                       -> in-process Postgres (WASM), in memory (tests)
//   pglite:./data/pglite                -> in-process Postgres persisted to a directory (dev / e2e)
//
// Both expose the same Drizzle query builder. PGlite is single-process; never point two
// servers at the same pglite directory.

import path from 'node:path'
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema'

export type Db = PostgresJsDatabase<typeof schema>

interface DbHandle {
  /** ask for it each time: after a lost connection it is a new one */
  readonly db: Db
  close: () => Promise<void>
}

const MIGRATIONS = path.join(process.cwd(), 'drizzle')

import { safeDatabaseUrl } from './url'

export async function createDb(url: string, opts: { migrate?: boolean } = {}): Promise<DbHandle> {
  if (url.startsWith('pglite:')) {
    const { PGlite } = await import('@electric-sql/pglite')
    const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm')
    const { drizzle } = await import('drizzle-orm/pglite')
    const target = url.slice('pglite:'.length)
    const dataDir = target === 'memory' || target === '' ? undefined : target
    // Left alone, PGlite's Postgres takes a 160 MB page cache, several times the bundled catalogue
    const startParams = [...PGlite.defaultStartParams, '-c', 'shared_buffers=16MB']
    const client = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { pg_trgm }, startParams })
    await client.waitReady
    const db = drizzle(client, { schema }) as unknown as Db
    if (opts.migrate ?? true) {
      const { migrate } = await import('drizzle-orm/pglite/migrator')
      await migrate(db as never, { migrationsFolder: MIGRATIONS })
    }
    return { db, close: () => client.close() }
  }

  const pool = await openPool(safeDatabaseUrl(url))
  if (opts.migrate) {
    const { migrate } = await import('drizzle-orm/postgres-js/migrator')
    await migrate(pool.db, { migrationsFolder: MIGRATIONS })
  } else {
    await warnIfBehind(pool.client)
  }
  return pool
}

/**
 * The connections to a PostgreSQL server. When one is cut while something is being saved (the database restarts, a
 * network drops), postgres.js may never answer that transaction and never give its place back: after a few of those
 * the server answers nobody any more until it is restarted. So the next request gets new connections at once. The old
 * ones come back when everything that was being saved went through (the database only had no room for one more), and
 * are closed otherwise.
 */
async function openPool(url: string) {
  const postgres = (await import('postgres')).default
  let made = 0
  interface Pool {
    no: number
    client: ReturnType<typeof postgres>
    db: Db
    saving: number
    failedAt: number
    watched: boolean
    done: boolean
  }
  const live = new Set<Pool>()
  function connect(): Pool {
    const client = postgres(url, {
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      onnotice: () => {},
      onclose: () => {
        if (pool.saving > 0) replace(pool)
      },
    })
    const begin = client.begin.bind(client) as (...a: unknown[]) => Promise<unknown>
    client.begin = (async (...a: unknown[]) => {
      pool.saving++
      try {
        return await begin(...a)
      } catch (e) {
        // 53…: no room for another connection, nothing was cut
        if (!String((e as { code?: unknown } | null)?.code).startsWith('53')) pool.failedAt = Date.now()
        throw e
      } finally {
        pool.saving--
      }
    }) as typeof client.begin
    const pool: Pool = { no: made++, client, db: drizzlePostgres(client, { schema }) as Db, saving: 0, failedAt: 0, watched: false, done: false }
    live.add(pool)
    return pool
  }
  let now = connect()
  function replace(pool: Pool) {
    if (pool.watched || pool.done) return
    pool.watched = true
    if (now === pool) now = connect()
    const from = Date.now()
    const look = setInterval(() => {
      const failed = pool.failedAt > from - 1000
      if (!pool.done && !failed && pool.saving > 0 && Date.now() < from + 60_000) return
      clearInterval(look)
      pool.watched = false
      if (pool.done) return
      // one that came back before this stays: two would hold twice the connections
      if (failed || pool.saving > 0 || now.no < pool.no) return retire(pool)
      const spare = now
      now = pool
      if (spare !== pool) retire(spare)
    }, 100)
    look.unref()
  }
  function retire(pool: Pool) {
    pool.done = true
    // a minute for work that still asks it for more, another for what runs; what has no answer by then gets an error
    setTimeout(() => void pool.client.end({ timeout: 60 }).catch(() => {}).finally(() => live.delete(pool)), 60_000).unref()
  }
  return {
    get client() {
      return now.client
    },
    get db() {
      return now.db
    },
    close: async () => void (await Promise.all([...live].map((p) => p.client.end({ timeout: 10 }).catch(() => {})))),
  }
}

/** How many migrations (by their folder time, as Drizzle orders them) come after the last one applied. */
export function countPending(folderMillis: number[], lastApplied: number | null): number {
  return folderMillis.filter((m) => lastApplied === null || m > lastApplied).length
}

/**
 * With AUTO_MIGRATE off nothing migrates, and a server whose database is behind fails only where the
 * new columns are used (0.3.2: every diary query, "column saved_meal_id does not exist", Discord
 * Dec 9). So say it once, loudly, with the fix, instead of leaving it to a query error.
 */
export async function warnIfBehind(client: { unsafe: (q: string) => Promise<unknown[]> }) {
  try {
    const { readMigrationFiles } = await import('drizzle-orm/migrator')
    const files = readMigrationFiles({ migrationsFolder: MIGRATIONS }).map((m) => m.folderMillis)
    let last: number | null = null
    try {
      const rows = (await client.unsafe('select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1')) as { created_at: string | number }[]
      last = rows.length ? Number(rows[0].created_at) : null
    } catch {
      last = null // no migrations table yet: an empty database
    }
    const n = countPending(files, last)
    if (n > 0)
      console.error(
        `\n*** openNutrition: the database is ${n} migration${n === 1 ? '' : 's'} behind this version, and AUTO_MIGRATE is off. ***\n` +
          '*** Parts of the app will fail until it is migrated. Either set AUTO_MIGRATE=true (or remove AUTO_MIGRATE=false from .env) and restart, ***\n' +
          '*** or run: docker compose --profile tools run --rm tools npm run db:migrate   (npm run db:migrate outside Docker) ***\n',
      )
  } catch {
    // never stop the server over the check itself
  }
}

const g = globalThis as unknown as { __onDb?: Promise<DbHandle> }

/** Process-wide database. Migrates automatically for PGlite, or when AUTO_MIGRATE=true. */
export function getDb(): Promise<Db> {
  if (!g.__onDb) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set (see .env.example)')
    const auto = url.startsWith('pglite:') || process.env.AUTO_MIGRATE === 'true'
    g.__onDb = createDb(url, { migrate: auto }).catch((e) => {
      g.__onDb = undefined
      throw e
    })
  }
  return g.__onDb.then((h) => h.db)
}

/** Closes the process database (on shutdown): PGlite writes its data out, postgres ends the pool. */
export async function closeDb(): Promise<void> {
  const open = g.__onDb
  g.__onDb = undefined
  if (open) await (await open).close()
}

/** Test helper: swap the process database. */
export function setDbForTests(handle: DbHandle | undefined) {
  g.__onDb = handle ? Promise.resolve(handle) : undefined
}

export { schema }
