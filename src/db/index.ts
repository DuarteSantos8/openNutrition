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
  db: Db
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
    const client = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { pg_trgm } })
    await client.waitReady
    const db = drizzle(client, { schema }) as unknown as Db
    if (opts.migrate ?? true) {
      const { migrate } = await import('drizzle-orm/pglite/migrator')
      await migrate(db as never, { migrationsFolder: MIGRATIONS })
    }
    return { db, close: () => client.close() }
  }

  const postgres = (await import('postgres')).default
  const client = postgres(safeDatabaseUrl(url), { max: Number(process.env.DATABASE_POOL_MAX ?? 10), onnotice: () => {} })
  const db = drizzlePostgres(client, { schema })
  if (opts.migrate) {
    const { migrate } = await import('drizzle-orm/postgres-js/migrator')
    await migrate(db, { migrationsFolder: MIGRATIONS })
  } else {
    await warnIfBehind(client)
  }
  return { db, close: () => client.end() }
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
