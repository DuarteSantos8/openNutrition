// src/db/index.ts for the on-phone build: PGlite (Postgres as WebAssembly) kept in IndexedDB.
//
// First start: the catalogue arrives as a ready-made database (seed.tar.gz, built by
// scripts/local/build.mjs), so nothing has to be imported on the phone. Every start after that
// runs the migrations a newer app brought along; the person's data stays where it is.
import type { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from '../../src/db/schema'
import { MIGRATIONS } from '../migrations.gen'
import { sha256 } from './crypto'
import { LocalBuffer } from './buffer'
import { readFile, rm, writeFile } from './fs'
import { LivePGlite } from './pg'
import { mend, SafeFs, SETTLED } from './poolFs'
import { QuickIdbFs } from './idbFs'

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

/** The usual name of the database. A restored one gets a name of its own (see `make`). */
const HOME = 'opennutrition'

/** How far the start has come, for the page's first screen. */
export type BootStep = 'opening' | 'catalogue' | 'migrating' | 'ready' | 'went-back'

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

/** The databases of that name in IndexedDB (PGlite puts a path in front), or null where the web view cannot list them. */
async function idbNamed(name: string): Promise<string[] | null> {
  if (!indexedDB.databases) return null
  const all = await indexedDB.databases()
  return all.map((d) => d.name ?? '').filter((n) => n === name || n.endsWith('/' + name))
}

// Safari's web view (the iPhone app) allows only a couple of hundred open sync access handles, far
// fewer than PGlite's OPFS pool needs for this database, so there it is always IndexedDB.
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent)

/** Set when the web view has a private file system but did not hand it out this time. */
let opfsFailed: unknown = null

async function opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (webkit) return null
  // the synchronous file access PGlite needs only exists in workers of newer web views
  const able = typeof (globalThis as { FileSystemFileHandle?: { prototype: object } }).FileSystemFileHandle?.prototype === 'object' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype
  if (!able) return null
  try {
    const root = await navigator.storage.getDirectory()
    opfsFailed = null
    return root
  } catch (e) {
    opfsFailed = e
    return null
  }
}

async function opfsExists(name: string): Promise<boolean> {
  const root = await opfsRoot()
  if (!root) return false
  try {
    await root.getDirectoryHandle(name)
    return true
  } catch (e) {
    // anything else says nothing about whether it is there
    if ((e as Error).name === 'NotFoundError') return false
    throw e
  }
}

// a web view that cannot list its databases: assume it exists, so nothing is ever overwritten
const idbExists = async (name: string) => (await idbNamed(name).catch(() => null))?.length !== 0

/** Where the database of that name is, or where a new one goes. */
async function pickStore(name: string): Promise<Store> {
  if (store) return store
  if (await opfsExists(name)) store = 'opfs'
  else if (await idbExists(name)) store = 'idb'
  else store = (await opfsRoot()) ? 'opfs' : 'idb'
  return store
}

async function exists(name: string): Promise<boolean> {
  return (await pickStore(name)) === 'opfs' ? opfsExists(name) : idbExists(name)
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
/** The databases that were open since the app started. Such a one is good, whatever happens later: never go back behind it. */
const proven = new Set<string>()

interface Started {
  client: LivePGlite
  close: () => Promise<void>
}

const after = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))

/**
 * The program of Postgres, 10 MB. PGlite would only turn to it once all files of the database are open; compiling
 * it needs no files and happens on another thread, so it is begun first and done by then.
 */
let program: Promise<WebAssembly.Module | undefined> | null = null
const loadProgram = () =>
  (program ??= fetch(new URL('./pglite.wasm', import.meta.url))
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => WebAssembly.compile(b))
    .catch(() => {
      // PGlite gets it by itself then, as it always did
      program = null
      return undefined
    }))

// Left alone, Postgres takes a 160 MB page cache, several times the whole database, and a phone that
// runs out of memory kills it
const START_PARAMS = [...LivePGlite.defaultStartParams, '-c', 'shared_buffers=16MB']

/** Postgres on the database of that name, as it is: nothing is migrated yet. */
async function start(name: string, loadDataDir?: Blob, spare = 150): Promise<Started> {
  const compiled = loadProgram()
  const where = await pickStore(name)
  mark('store ' + where)
  if (where === 'opfs' && (await opfsExists(name))) await mend(await (await navigator.storage.getDirectory()).getDirectoryHandle(name))
  mark('files checked')
  // a Postgres data directory with the catalogue is about 1,100 files; the pool of open file
  // handles must hold all of them and what comes on top (the default of 1,000 is too small). After
  // opening it is trimmed to `spare` free ones, and all migrations together run on those: from an
  // empty database that is about 170 new files, and running out of them stops Postgres for good
  const fs = where === 'opfs' ? new SafeFs(name, { initialPoolSize: 1250, maintainedPoolSize: spare }, mark) : null
  const pgliteWasmModule = await compiled
  mark('program compiled')
  const client = new LivePGlite({ fs: fs ?? new QuickIdbFs(name), startParams: START_PARAMS, ...(pgliteWasmModule ? { pgliteWasmModule } : {}), extensions: { pg_trgm }, ...(loadDataDir ? { loadDataDir } : {}) })
  const close = async () => {
    // one that died only lets go of its files and its memory: LivePGlite asks it nothing any more, and the next one
    // finds all that was saved in the log. Should it not even manage that, its files must not stay locked for the next try
    const done = await Promise.race([client.close().then(() => true, () => false), after(5000).then(() => false)])
    if (!done) await fs?.closeFs().catch(() => {})
  }
  try {
    await client.waitReady
  } catch (e) {
    await close()
    throw e
  }
  mark('postgres up')
  return { client, close }
}

/** How long a page waits for the one before it, in ms. */
const PATIENCE = 30_000
let alone: Promise<void> | null = null
/**
 * One page at a time has the database. The one before (a reload, or Android made the screen anew) may still be
 * busy with it, or just making it: nothing is touched before its lock is free, the moment it is really gone.
 */
function onlyMe(): Promise<void> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks
  if (!locks) return Promise.resolve()
  alone ??= new Promise<void>((ok) => {
    // kept until this page is gone
    locks.request('opennutrition-database', () => (ok(), new Promise<never>(() => {}))).catch(() => ok())
  })
  let late: ReturnType<typeof setTimeout>
  const giveUp = new Promise<never>((_, no) => (late = setTimeout(() => no(new Error('another page has the database')), PATIENCE)))
  return Promise.race([alone, giveUp]).finally(() => clearTimeout(late))
}

/** Its files are let go a moment after it: wait for them too. */
async function startPatiently(name: string, spare?: number): Promise<Started> {
  for (let left = 8; ; left--) {
    try {
      return await start(name, undefined, spare)
    } catch (e) {
      mark(`failed: ${String(e).slice(0, 200)}`)
      if (!left || (e as Error).name !== 'NoModificationAllowedError') throw e
      await after(500)
    }
  }
}

/** Brings it up to date and makes it the one the app works with. */
async function ready({ client, close }: Started, name: string): Promise<DbHandle> {
  const db = drizzle(client, { schema }) as unknown as Db
  onStep('migrating')
  try {
    await migrate(db)
  } catch (e) {
    await close()
    throw e
  }
  current = client
  proven.add(name)
  client.onDeath = () => {
    if (current === client) reopen(close)
  }
  mark('migrated')
  onStep('ready')
  // A Postgres on a server counts its rows in the background; here nobody does, and with a year of meals
  // it would guess wrong (search took three times as long). Once per start, when the first screens are done.
  setTimeout(() => void (current === client && client.exec('analyze diary_entries').catch(() => {})), 20_000)
  return {
    db,
    close: async () => {
      if (current === client) current = null
      await close()
    },
  }
}

// What is noted beside the database (in the files' store). One rule holds all of it together: a database
// that was ever handed to the app is only deleted once another one has taken its place, finished.
/** The name of the finished database. Written in one go, and that is the moment a new one takes over. */
const NAMED = '/.database-name'
/** The same from before databases had names of their own (up to 0.3.3): the one called HOME is finished. */
const SEEDED = '/.catalogue-loaded'
/** The name of a database that is being made. Still noted at the next start: it broke off, nobody ever used it. */
const MAKING = '/.database-in-the-making'
/**
 * The name of a database that another one is replacing, and since when. It stays until the new one has been there
 * long enough to survive a hard stop: should that one not open before, the old one is still there.
 */
const REPLACED = '/.database-replaced'

const EMPTY_SPARE = 400

/** What a note says, null without it. Storage that does not answer is an error, never "no note". */
const read = (path: string) =>
  readFile(path, 'utf8').catch((e: { code?: string }) => {
    if (e.code === 'ENOENT') return null
    throw e
  })

async function remove(name: string): Promise<void> {
  if ((await pickStore(name)) === 'opfs') {
    await (await opfsRoot())?.removeEntry(name, { recursive: true }).catch((e: Error) => {
      if (e.name !== 'NotFoundError') throw e
    })
    return
  }
  await Promise.all(
    ((await idbNamed(name)) ?? [`/pglite/${name}`]).map(
      (n) =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.deleteDatabase(n)
          req.onsuccess = () => resolve()
          req.onerror = () => reject(req.error)
          req.onblocked = () => reject(new Error('the database is still in use'))
        }),
    ),
  )
}

/** Deletes the database a note names, then the note. `name` is the finished database, if there is one: never that one. */
async function tidy(name: string | null, note: typeof MAKING | typeof REPLACED): Promise<void> {
  const other = (await read(note))?.split(' ')[0]
  if (other === undefined) return
  // without a finished one, the replacement never happened
  if (other !== name && !(note === REPLACED && name === null)) await remove(other)
  await rm(note, { force: true })
}

/** The one that was replaced goes, once the new one is safe. */
async function tidyReplaced(name: string): Promise<void> {
  const note = await read(REPLACED)
  if (note === null) return
  const left = Number(note.split(' ')[1] ?? 0) + SETTLED - Date.now()
  if (left <= 0 || left > SETTLED) return tidy(name, REPLACED)
  // Unless yet another one has taken over by then, which notes its own. And only while the new one is open: should
  // it be opened anew just then, this comes round again at the end of that.
  setTimeout(() => void (current ? read(REPLACED) : Promise.resolve(null)).then((now) => (now === note ? tidy(name, REPLACED) : undefined)).catch(() => {}), left)
}

/**
 * The finished database. If it does not open right after it took the place of another one, that one again, but
 * only when a second try fails too: going back deletes what does not open.
 */
async function openNamed(name: string, there: boolean): Promise<DbHandle | null> {
  try {
    if (there) return await ready(await startPatiently(name), name)
  } catch (e) {
    if (proven.has(name)) throw e
    const before = (await read(REPLACED))?.split(' ')[0]
    if ((e as Error).name === 'NoModificationAllowedError' || !before || before === name || !(await exists(before))) throw e
    await after(1000)
    try {
      return await ready(await startPatiently(name), name)
    } catch {
      return goBack(name, before)
    }
  }
  const before = (await read(REPLACED))?.split(' ')[0]
  return before && before !== name && !opfsFailed && (await exists(before)) ? goBack(name, before) : null
}

async function goBack(from: string, to: string): Promise<DbHandle> {
  const h = await ready(await startPatiently(to), to)
  await writeFile(NAMED, to)
  await remove(from).catch(() => {})
  await rm(REPLACED, { force: true })
  // the person has to know: what they see is from before the backup
  onStep('went-back')
  return h
}

/**
 * A new database, with the catalogue or from a backup, that takes the place of `old`. Until it is
 * finished the old one stays as it is, whatever happens; broken off, the next start clears the rest away.
 * An old one with a diary in it stays a little longer (REPLACED).
 */
async function make(packed: Blob | null, old: string | null, diary = false): Promise<DbHandle> {
  const name = (await exists(HOME)) ? `${HOME}-${Date.now()}` : HOME
  await writeFile(MAKING, name)
  let h: DbHandle | null = null
  try {
    h = await ready(await start(name, packed ?? undefined, EMPTY_SPARE), name)
    if (packed) {
      if (old !== null) {
        await tidy(old, REPLACED)
        await writeFile(REPLACED, `${old} ${Date.now()}`)
      }
      await writeFile(NAMED, name)
    }
    // without the catalogue it is not finished: a later start tries again (see createDb)
    await rm(MAKING, { force: true })
  } catch (e) {
    await h?.close()
    // whatever was noted last decides which of the two stays
    await read(NAMED).then((named) => tidy(named ?? old, MAKING)).catch(() => {})
    throw e
  }
  if (packed) await (diary ? tidyReplaced(name) : tidy(name, REPLACED)).catch(() => {})
  return h
}

async function catalogue(): Promise<Blob | null> {
  onStep('catalogue')
  const packed = await seed()
  mark('catalogue fetched')
  return packed
}

/** Nothing of the person's own in it, and no catalogue either: what a first start left behind half-made. */
async function untouched(client: PGlite): Promise<boolean> {
  const tables = ['foods', 'diary_entries', 'body_weights', 'body_measurements', 'supplement_intakes', 'user_supplements', 'fasts', 'day_notes']
  // no tables at all: not even its first start got as far as a screen
  const there = await client.query<{ n: number }>("select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = 'diary_entries'")
  if (!there.rows[0].n) return true
  for (const t of tables) {
    const rows = await client.query(`select 1 from ${t} limit 1`).catch((e: { code?: string }) => {
      // a table that a later version brought
      if (e.code === '42P01') return { rows: [] }
      throw e
    })
    if (rows.rows.length) return false
  }
  return true
}

export async function createDb(): Promise<DbHandle> {
  onStep('opening')
  await onlyMe().catch((e: Error) => {
    mark(`failed: ${e.message}`)
    throw e
  })
  const named = (await read(NAMED)) ?? ((await read(SEEDED)) === null ? null : HOME)
  const there = await exists(named ?? HOME)
  if (named !== null) {
    await tidy(named, MAKING).catch(() => {})
    const h = await openNamed(named, there)
    if (h) {
      await tidyReplaced((await read(NAMED)) ?? named).catch(() => {})
      return h
    }
    // it was finished once and is not found: only trust that when the storage itself answered
    if (opfsFailed) throw opfsFailed
    return make(await catalogue(), null)
  }
  // nothing was ever finished: what is noted as in the making was never used by anybody
  const broken = await read(MAKING)
  if (broken !== null) {
    await tidy(null, MAKING)
    await tidy(null, REPLACED)
  }
  if (!there || broken === HOME) return make(await catalogue(), null)
  // One without a note: from before there were notes, or made without the catalogue. Look before
  // anything is changed, and only what is empty is replaced.
  const old = await startPatiently(HOME, EMPTY_SPARE)
  let empty: boolean
  try {
    empty = await untouched(old.client)
  } catch (e) {
    await old.close()
    throw e
  }
  if (!empty) {
    const h = await ready(old, HOME)
    await writeFile(NAMED, HOME)
    return h
  }
  const packed = await catalogue()
  if (!packed) return ready(old, HOME)
  await old.close()
  return make(packed, HOME)
}

const g = globalThis as unknown as { __onDb?: Promise<DbHandle> }

/** Everything on this phone as one file: the database's data directory, packed. */
export async function backup(): Promise<Blob> {
  await getDb()
  if (!current) throw new Error('the database is not open')
  await current.exec('CHECKPOINT')
  return current.dumpDataDir('gzip')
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
  let probe: LivePGlite | null = null
  try {
    probe = new LivePGlite({ startParams: START_PARAMS, extensions: { pg_trgm }, loadDataDir: file })
    await probe.waitReady
    await probe.query('select 1 from users limit 1')
    await probe.query('select 1 from diary_entries limit 1')
  } catch (e) {
    // too little memory to look into it says nothing about the file
    if (probe?.died) throw e
    throw new Error('not_a_backup')
  } finally {
    await probe?.close().catch(() => {})
  }
  const before = g.__onDb
  restoring = true
  // everything that asks for the database from here on waits for the restored one
  const restored = (async () => {
    await (await before?.catch(() => null))?.close()
    await putAway
    const old = (await read(NAMED)) ?? ((await exists(HOME)) ? HOME : null)
    return make(file, old, true)
  })()
  g.__onDb = restored
  try {
    await restored
  } catch (e) {
    // the old one is still there: the next request opens it again
    g.__onDb = undefined
    throw e
  } finally {
    restoring = false
  }
}

/** How often Postgres has died since the app was opened (see worker.ts). */
export let deaths = 0
let putAway: Promise<void> = Promise.resolve()
/** A backup is on its way in: requests wait for that one. */
let restoring = false

/** Postgres died while the app was running: the next request opens the database anew, which brings back all that was saved. */
function reopen(close: () => Promise<void>) {
  deaths++
  current = null
  if (!restoring) g.__onDb = undefined
  putAway = close()
}

export function getDb(): Promise<Db> {
  g.__onDb ??= putAway.then(createDb).catch((e) => {
    g.__onDb = undefined
    throw e
  })
  return g.__onDb.then((h) => h.db)
}

export function setDbForTests(handle: DbHandle | undefined) {
  g.__onDb = handle ? Promise.resolve(handle) : undefined
}

export { schema }
