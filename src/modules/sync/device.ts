// The phone's side of syncing (#68): the on-phone app keeps working on its own database and, when it
// can reach the person's server, trades changes with it. This runs inside the phone's server (the
// worker, local/sync.ts); the page carries the requests over the network (lib/client/deviceSync.ts),
// so the native HTTP of the app can be used and the server needs no CORS.
//
// One round: outbox() = what changed here since the last round, sent to POST /api/v1/sync; then
// GET /api/v1/sync?since= the server's cursor; inbox() applies both answers here with the same rules
// the server uses (the later change wins). Records this phone takes from the server are logged here
// too and go back once more next round; the server sees the same time and leaves them alone.
import { eq } from 'drizzle-orm'
import type { Db } from '@/db'
import { appConfig, foods, supplementIngredients, supplements, type SyncTable } from '@/db/schema'
import type { User } from '@/server/session'
import { searchKey } from '../foods/text'
import { pull, push, type PullResult, type PushResult } from './service'
import { columnsOf, keyProp, SPEC } from './tables'

const KEY = 'sync.device'
/** the server takes at most this many changes per request */
export const BATCH = 500

export interface DeviceSyncState {
  /** the server's address (origin) */
  server: string
  token: string
  /** the person's id on the server (the phone has its own) */
  serverUserId: string
  serverName: string | null
  /** the server's cursor from its last answer; null until the first round */
  serverCursor: string | null
  /** this phone's own cursor: what was sent last; null until the first round */
  localCursor: string | null
  lastSyncAt: string | null
  lastError: string | null
  /** records the server would not take (and why), from the last round */
  problems: { table: SyncTable; key: string; reason: string; message?: string }[]
}

type Change = { table: SyncTable; key: string; updatedAt: string; deleted?: boolean; row?: Record<string, unknown> }
const iso = (v: unknown) => new Date(v as string).toISOString()

export async function readState(db: Db): Promise<DeviceSyncState | null> {
  const [r] = await db.select().from(appConfig).where(eq(appConfig.key, KEY))
  return (r?.value as DeviceSyncState | undefined) ?? null
}

async function saveState(db: Db, s: DeviceSyncState | null) {
  if (!s) return void (await db.delete(appConfig).where(eq(appConfig.key, KEY)))
  await db.insert(appConfig).values({ key: KEY, value: s }).onConflictDoUpdate({ target: appConfig.key, set: { value: s, updatedAt: new Date() } })
}

/** What the page may see: everything but the token. */
export function publicState(s: DeviceSyncState | null) {
  if (!s) return { connected: false as const }
  const { token: _t, ...rest } = s
  return { connected: true as const, ...rest }
}

export async function connect(db: Db, input: { server: string; token: string; serverUserId: string; serverName?: string | null }) {
  await saveState(db, { server: input.server, token: input.token, serverUserId: input.serverUserId, serverName: input.serverName ?? null, serverCursor: null, localCursor: null, lastSyncAt: null, lastError: null, problems: [] })
}

export async function disconnect(db: Db) {
  await saveState(db, null)
}

export async function recordError(db: Db, message: string) {
  const s = await readState(db)
  if (s) await saveState(db, { ...s, lastError: message.slice(0, 300) })
}

/**
 * This phone's changes since the last round, as POST /api/v1/sync takes them (in batches of BATCH).
 * The first round sends everything except the account itself: a fresh phone's default settings must
 * not overwrite the server's.
 */
export async function outbox(db: Db, user: User): Promise<{ cursor: string; batches: Change[][] }> {
  const s = await readState(db)
  if (!s) throw new Error('not connected')
  const p = await pull(db, user.id, s.localCursor)
  const changes: Change[] = []
  for (const [table, rows] of Object.entries(p.changes) as [SyncTable, Record<string, unknown>[]][]) {
    if (table === 'users' && s.localCursor === null) continue
    for (const row of rows) {
      const key = table === 'users' ? s.serverUserId : String(row[keyProp(SPEC[table])])
      changes.push({ table, key, updatedAt: iso(row.updatedAt), row })
    }
  }
  for (const [table, list] of Object.entries(p.deleted) as [SyncTable, { key: string; at: string }[]][]) {
    for (const d of list) if (table !== 'users') changes.push({ table, key: d.key, updatedAt: d.at, deleted: true })
  }
  const batches: Change[][] = []
  for (let i = 0; i < changes.length; i += BATCH) batches.push(changes.slice(i, i + BATCH))
  return { cursor: p.cursor, batches }
}

/** A row from JSON back into what the database layer takes: timestamps as dates. */
function fromJson(table: Parameters<typeof columnsOf>[0], row: Record<string, unknown>) {
  const cols = columnsOf(table)
  const out: Record<string, unknown> = {}
  for (const [p, c] of Object.entries(cols)) {
    if (!(p in row)) continue
    const v = row[p]
    out[p] = c.dataType === 'date' && v != null ? new Date(v as string) : v
  }
  return out
}

/** Catalogue foods and supplements the server's records point at; one this phone has already stays as it is. */
async function storeRefs(db: Db, refs: PullResult['refs']) {
  for (const f of refs.foods) {
    const row = fromJson(foods, f)
    // the catalogue here has no import runs or other people
    await db
      .insert(foods)
      .values({ ...row, importRunId: null, createdBy: null, searchText: searchKey(f.name as string, f.brand as string | null) } as never)
      .onConflictDoNothing()
  }
  for (const s of refs.supplements) {
    const row = fromJson(supplements, s)
    const [added] = await db
      .insert(supplements)
      .values({ ...row, ownerId: null, searchText: searchKey(s.name as string, s.brand as string | null) } as never)
      .onConflictDoNothing()
      .returning({ id: supplements.id })
    const ings = (s.ingredients as Record<string, unknown>[] | undefined) ?? []
    if (added && ings.length) await db.insert(supplementIngredients).values(ings.map((i) => fromJson(supplementIngredients, i)) as never)
  }
}

/**
 * Take the server's answers: what POST said about this phone's changes (a newer record to take
 * instead, a record removed there, one replaced there) and what GET returned. Then remember both
 * cursors, so the next round starts where this one ended.
 */
export async function inbox(db: Db, user: User, input: { sentCursor: string; pushed: PushResult[]; pulled: PullResult }) {
  const s = await readState(db)
  if (!s) throw new Error('not connected')
  const now = new Date().toISOString()
  const local = (table: SyncTable, key: string) => (table === 'users' ? user.id : key)
  await storeRefs(db, input.pulled.refs)

  const changes: Change[] = []
  const problems: DeviceSyncState['problems'] = []
  for (const r of input.pushed.flatMap((p) => p.rejected)) {
    if ((r.reason === 'newer' || r.reason === 'conflict') && r.current) {
      const key = r.reason === 'conflict' ? String(r.current[keyProp(SPEC[r.table])]) : r.key
      changes.push({ table: r.table, key: local(r.table, key), updatedAt: iso(r.current.updatedAt), row: r.current })
      // the phone's own record lost its date (or name) to the server's: it goes
      if (r.reason === 'conflict') changes.push({ table: r.table, key: r.key, updatedAt: now, deleted: true })
    } else if (r.reason === 'deleted') changes.push({ table: r.table, key: r.key, updatedAt: now, deleted: true })
    else problems.push({ table: r.table, key: r.key, reason: r.reason, ...(r.message ? { message: r.message } : {}) })
  }
  for (const r of input.pushed.flatMap((p) => p.replaced)) changes.push({ table: r.table, key: r.key, updatedAt: now, deleted: true })
  for (const [table, rows] of Object.entries(input.pulled.changes) as [SyncTable, Record<string, unknown>[]][]) {
    for (const row of rows) changes.push({ table, key: local(table, String(row[keyProp(SPEC[table])])), updatedAt: iso(row.updatedAt), row })
  }
  for (const [table, list] of Object.entries(input.pulled.deleted) as [SyncTable, { key: string; at: string }[]][]) {
    for (const d of list) if (table !== 'users') changes.push({ table, key: d.key, updatedAt: d.at, deleted: true })
  }

  let applied = 0
  for (let i = 0; i < changes.length; i += BATCH) {
    const r = await push(db, user, { changes: changes.slice(i, i + BATCH) })
    applied += r.applied
    // here, "newer" only means this phone changed the record again meanwhile: it goes next round
    for (const x of r.rejected) if (x.reason === 'invalid' || x.reason === 'forbidden') problems.push({ table: x.table, key: x.key, reason: `here: ${x.reason}`, ...(x.message ? { message: x.message } : {}) })
  }
  const next: DeviceSyncState = { ...s, serverCursor: input.pulled.cursor, localCursor: input.sentCursor, lastSyncAt: now, lastError: null, problems: problems.slice(0, 50) }
  await saveState(db, next)
  return { applied, problems: problems.length }
}
