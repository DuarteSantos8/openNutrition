// src/db/index.ts for the on-phone build: PGlite (Postgres as WebAssembly) kept in IndexedDB.
//
// First start: the catalogue arrives as a ready-made database (seed.tar.gz, built by
// scripts/local/build.mjs), so nothing has to be imported on the phone. Every start after that
// runs the migrations a newer app brought along; the person's data stays where it is.
import { PGlite } from '@electric-sql/pglite'
import { OpfsAhpFS } from '@electric-sql/pglite/opfs-ahp'
import { drizzle } from 'drizzle-orm/pglite'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from '../../src/db/schema'
import { MIGRATIONS } from '../migrations.gen'
import { sha256 } from './crypto'
import { LocalBuffer } from './buffer'
import { readFile, rm, writeFile } from './fs'

export type Db = PostgresJsDatabase<typeof schema>

interface DbHandle {
  db: Db
  close: () => Promise<void>
}

// The same extension as '@electric-sql/pglite/contrib/pg_trgm', under another file name: Android's
// packaging unpacks every *.gz it finds in an app and drops the ending, so a file called
// pg_trgm.tar.gz is not there any more once the APK is built. The same goes for the catalogue.
const pg_trgm = {
  name: 'pg_trgm',
  setup: async () => ({ bundlePath: new URL('../pg_trgm.bundle', import.meta.url) }),
}

let NAME = 'opennutrition'

/** How far the start has come, for the page's first screen. */
export type BootStep = 'opening' | 'catalogue' | 'migrating' | 'ready'

/** What the start spent its time on, in ms since the worker began (read by the tests). */
export const bootTimes: [string, number][] = []
const mark = (what: string) => bootTimes.push([what, Math.round(performance.now())])
let onStep: (s: BootStep) => void = () => {}
export function onBootStep(fn: (s: BootStep) => void) {
  onStep = fn
}

// Where the database lives. The web view's private file system (OPFS) is read as needed, so the
// app opens in about a second; IndexedDB has to be loaded into memory as a whole on every start
// (many seconds for a catalogue of this size) and is only the fallback for an old web view.
// A database that already exists stays where it is.
type Store = 'opfs' | 'idb'
let store: Store | null = null

async function idbExists(): Promise<boolean> {
  try {
    const all = await indexedDB.databases()
    return all.some((d) => d.name?.includes(NAME) && !d.name.includes('files'))
  } catch {
    // a web view without indexedDB.databases(): assume it exists, so nothing is ever overwritten
    return true
  }
}

// Safari's web view (the iPhone app) allows only a couple of hundred open sync access handles, far
// fewer than PGlite's OPFS pool needs for this database, so there it is always IndexedDB.
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent)

async function opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (webkit) return null
  try {
    const root = await navigator.storage.getDirectory()
    // the synchronous file access PGlite needs only exists in workers of newer web views
    const ok = typeof (globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle?.prototype === 'object' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype
    return ok ? root : null
  } catch {
    return null
  }
}

async function opfsExists(): Promise<boolean> {
  const root = await opfsRoot()
  if (!root) return false
  try {
    await root.getDirectoryHandle(NAME)
    return true
  } catch {
    return false
  }
}

async function pickStore(): Promise<Store> {
  if (store) return store
  if (await opfsExists()) store = 'opfs'
  else if (await idbExists()) store = 'idb'
  else store = (await opfsRoot()) ? 'opfs' : 'idb'
  return store
}

async function exists(): Promise<boolean> {
  return (await pickStore()) === 'opfs' ? opfsExists() : idbExists()
}

async function seed(): Promise<Blob | null> {
  try {
    const res = await fetch(new URL('../seed.bundle', import.meta.url))
    return res.ok ? await res.blob() : null
  } catch {
    return null
  }
}

/** The same bookkeeping as drizzle's migrator, with the SQL from the bundle instead of a folder. */
async function migrate(db: Db) {
  const migrations = MIGRATIONS.map((m) => ({
    sql: m.sql.split('--> statement-breakpoint'),
    bps: true,
    folderMillis: m.when,
    hash: LocalBuffer.from(sha256(new TextEncoder().encode(m.sql))).toString('hex'),
  }))
  const d = db as unknown as { dialect: { migrate: (m: unknown, session: unknown, config: object) => Promise<void> }; session: unknown }
  await d.dialect.migrate(migrations, d.session, {})
}

let current: PGlite | null = null

async function open(loadDataDir?: Blob, spare = 150): Promise<DbHandle> {
  const where = await pickStore()
  mark('store ' + where)
  // a Postgres data directory with the catalogue is about 1,100 files; the pool of open file
  // handles must hold all of them and what comes on top (the default of 1,000 is too small). After
  // opening it is trimmed to `spare` free ones, and all migrations together run on those: from an
  // empty database that is about 170 new files, and running out of them stops Postgres for good
  const place = where === 'opfs' ? { fs: new OpfsAhpFS(NAME, { initialPoolSize: 1250, maintainedPoolSize: spare }) } : { dataDir: `idb://${NAME}` }
  const client = new PGlite({ ...place, extensions: { pg_trgm }, ...(loadDataDir ? { loadDataDir } : {}) })
  const db = drizzle(client, { schema }) as unknown as Db
  try {
    await client.waitReady
    mark('postgres up')
    onStep('migrating')
    await migrate(db)
  } catch (e) {
    // give the files back, for another try in this same start; a Postgres that crashed may never answer
    await Promise.race([client.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))])
    throw e
  }
  current = client
  mark('migrated')
  onStep('ready')
  // A Postgres on a server counts its rows in the background; here nobody does, and with a year of meals
  // it would guess wrong (search took three times as long). Once per start, when the first screens are done.
  setTimeout(() => void (current === client && client.exec('analyze diary_entries').catch(() => {})), 20_000)
  return {
    db,
    close: async () => {
      if (current === client) current = null
      await client.close()
    },
  }
}

const SEEDED = '/.catalogue-loaded'
/** There while a database is being made. Still there at the next start: it never was finished, so nobody used it. */
const MAKING = '/.database-in-the-making'
/** The name of the database, when it is not the usual one (see startAgain). */
const NAMED = '/.database-name'
const EMPTY_SPARE = 400

/** What a mark says, null without it. Storage that does not answer is an error, never "no mark". */
const read = (path: string) =>
  readFile(path, 'utf8').catch((e: { code?: string }) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
const has = async (path: string) => (await read(path)) !== null

/** A new database, with the catalogue or from a backup. Broken off half-way, the next start makes it again. */
async function make(packed: Blob | null): Promise<DbHandle> {
  await writeFile(MAKING, '1')
  await deleteDatabases()
  const h = await open(packed ?? undefined, EMPTY_SPARE)
  if (packed) await writeFile(SEEDED, '1')
  await rm(MAKING, { force: true })
  return h
}

/**
 * A database that does not open and has no mark that its first start was finished. Most likely that start
 * broke off before the mark existed (up to 0.3.3), and it would fail on every start from then on. That
 * is no proof that it is empty, so it stays where it is and a new one is made beside it.
 */
async function startAgain(): Promise<DbHandle> {
  NAME = `opennutrition-${Date.now()}`
  await writeFile(NAMED, NAME)
  return make(await catalogue())
}

async function catalogue(): Promise<Blob | null> {
  onStep('catalogue')
  const packed = await seed()
  mark('catalogue fetched')
  return packed
}

/** Nothing of the person's own in it yet: a database a first start left behind half-made. */
async function untouched(db: Db): Promise<boolean> {
  const d = db as unknown as { session: { all: (q: unknown) => Promise<{ n: number }[]> } }
  const { sql } = await import('drizzle-orm')
  const [row] = await d.session.all(sql`select (select count(*) from foods)::int + (select count(*) from diary_entries)::int + (select count(*) from body_weights)::int as n`)
  return row.n === 0
}

export async function createDb(): Promise<DbHandle> {
  onStep('opening')
  NAME = (await read(NAMED)) ?? 'opennutrition'
  if ((await has(MAKING)) || !(await exists())) return make(await catalogue())
  if (await has(SEEDED)) return open()
  let h: DbHandle
  try {
    h = await open(undefined, EMPTY_SPARE)
  } catch (e) {
    if ((await pickStore()) !== 'opfs') throw e
    return startAgain()
  }
  // A first start without the catalogue (it did not load) leaves an empty database behind. As long
  // as nothing was logged, start over with the catalogue.
  if (!(await untouched(h.db))) {
    // it opens and is in use: from here on it is a finished one, whatever happens later
    await writeFile(SEEDED, '1')
    return h
  }
  const packed = await catalogue()
  if (!packed) return h
  await h.close()
  return make(packed)
}

const g = globalThis as unknown as { __onDb?: Promise<DbHandle> }

/** Everything on this phone as one file: the database's data directory, packed. */
export async function backup(): Promise<Blob> {
  await getDb()
  if (!current) throw new Error('the database is not open')
  await current.exec('CHECKPOINT')
  return current.dumpDataDir('gzip')
}

async function deleteDatabases(): Promise<void> {
  if ((await pickStore()) === 'opfs') {
    const root = await opfsRoot()
    await root?.removeEntry(NAME, { recursive: true }).catch((e: Error) => {
      if (e.name !== 'NotFoundError') throw e
    })
    return
  }
  const all = await indexedDB.databases()
  await Promise.all(
    all
      .filter((d) => d.name?.includes(NAME) && !d.name.includes('files'))
      .map(
        (d) =>
          new Promise<void>((resolve, reject) => {
            const req = indexedDB.deleteDatabase(d.name!)
            req.onsuccess = () => resolve()
            req.onerror = () => reject(req.error)
            req.onblocked = () => reject(new Error('the database is still in use'))
          }),
      ),
  )
}

/** A gzip that unpacks without error and holds a Postgres data directory (its PG_VERSION file). */
async function looksLikeBackup(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
  if (head[0] !== 0x1f || head[1] !== 0x8b) return false
  const mark = new TextEncoder().encode('PG_VERSION')
  let found = false
  let carry = new Uint8Array(0)
  try {
    const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (found) continue
      // a name may sit across two chunks: keep the last few bytes of the one before
      const buf = new Uint8Array(carry.length + value.length)
      buf.set(carry)
      buf.set(value, carry.length)
      outer: for (let i = 0; i + mark.length <= buf.length; i++) {
        for (let j = 0; j < mark.length; j++) if (buf[i + j] !== mark[j]) continue outer
        found = true
        break
      }
      carry = buf.slice(Math.max(0, buf.length - mark.length))
    }
  } catch {
    return false
  }
  return found
}

export async function restore(file: Blob): Promise<void> {
  // PGlite is only handed something that is at least a packed data directory
  if (!(await looksLikeBackup(file))) throw new Error('not_a_backup')
  let probe: PGlite | null = null
  try {
    probe = new PGlite({ extensions: { pg_trgm }, loadDataDir: file })
    await probe.waitReady
    await probe.query('select 1 from users limit 1')
    await probe.query('select 1 from diary_entries limit 1')
  } catch {
    throw new Error('not_a_backup')
  } finally {
    await probe?.close().catch(() => {})
  }
  const old = g.__onDb
  g.__onDb = undefined
  if (old) await (await old).close().catch(() => {})
  g.__onDb = make(file).catch((e) => {
    g.__onDb = undefined
    throw e
  })
  await g.__onDb
}

export function getDb(): Promise<Db> {
  g.__onDb ??= createDb().catch((e) => {
    g.__onDb = undefined
    throw e
  })
  return g.__onDb.then((h) => h.db)
}

export function setDbForTests(handle: DbHandle | undefined) {
  g.__onDb = handle ? Promise.resolve(handle) : undefined
}

export { schema }
