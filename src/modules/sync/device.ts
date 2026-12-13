// The phone's side of syncing (#68): the on-phone app keeps working on its own database and, when it
// can reach the person's server, trades changes with it. This runs inside the phone's server (the
// worker, local/sync.ts); the page carries the requests over the network (lib/client/deviceSync.ts),
// so the native HTTP of the app can be used and the server needs no CORS.
//
// One round: outbox() = what changed here since the last round, sent to POST /api/v1/sync; then
// GET /api/v1/sync?since= the server's cursor; inbox() applies both answers here with the same rules
// the server uses (the later change wins). Records this phone takes from the server are logged here
// too and go back once more next round; the server sees the same time and leaves them alone.
//
// Catalogue records have other ids here than on the server: both directions send `refs` along, and push()
// swaps the ids (service.ts). A pairing id ties a round's answers to the connection that asked: answers
// that come back after "stop syncing" (or after connecting another server) are thrown away.
import { eq, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { appConfig, foods, supplementIngredients, supplements, type SyncTable } from '@/db/schema'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { searchKey } from '../foods/text'
import { pull, push, type PullResult, type PushResult } from './service'
import { columnsOf, keyProp, SPEC, SPECS } from './tables'

const KEY = 'sync.device'
/** the server takes at most this many changes per request */
export const BATCH = 500
/** and at most this many catalogue foods (and as many supplements) in its refs */
export const REF_LIMIT = 5000

export interface DeviceSyncState {
  /** this connection; a new one on every connect */
  pairing: string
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
type Refs = PullResult['refs']
export interface Batch {
  changes: Change[]
  /** only the catalogue records these changes point at */
  refs: Refs
}
const iso = (v: unknown) => new Date(v as string).toISOString()
const rowsOf = (r: unknown): unknown[] => (r as { rows?: unknown[] }).rows ?? (r as unknown[])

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
  await saveState(db, { pairing: crypto.randomUUID(), server: input.server, token: input.token, serverUserId: input.serverUserId, serverName: input.serverName ?? null, serverCursor: null, localCursor: null, lastSyncAt: null, lastError: null, problems: [] })
}

export async function disconnect(db: Db) {
  await saveState(db, null)
}

/** A round's failure, on the connection it belongs to: one that comes back after a reconnect (or after stop syncing) is dropped. */
export async function recordError(db: Db, message: string, pairing?: string) {
  await db.transaction(async (tx) => {
    const t = tx as unknown as Db
    const s = await readState(t)
    if (!s || (s.pairing && pairing !== s.pairing)) return
    await saveState(t, { ...s, lastError: message.slice(0, 300) })
  })
}

/**
 * This phone's changes since the last round, as POST /api/v1/sync takes them (in batches of BATCH).
 * The first round sends everything except the account itself: a fresh phone's default settings must
 * not overwrite the server's.
 */
export async function outbox(db: Db, user: User): Promise<{ pairing: string; server: string; token: string; serverCursor: string | null; cursor: string; batches: Batch[] }> {
  // one read of the state: the server, token, pairing and cursors all belong to the same connection
  const s = await readState(db)
  if (!s) throw new HttpError(409, 'not_connected', 'Not connected to a server')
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
  return { pairing: s.pairing, server: s.server, token: s.token, serverCursor: s.serverCursor, cursor: p.cursor, batches: batched(ordered(changes), p.refs) }
}

/** The catalogue ids a change points at (the same fields the server's refs cover). */
function catalogueIdsOf(c: Change): { foods: unknown[]; supplements: unknown[] } {
  const r = c.row ?? {}
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []).map((i) => i?.foodId)
  switch (c.table) {
    case 'favourite_foods':
      return { foods: [c.key], supplements: [] }
    case 'diary_entries':
    case 'user_servings':
      return { foods: [r.foodId], supplements: [] }
    case 'recipes':
      return { foods: list(r.ingredients), supplements: [] }
    case 'saved_meals':
      return { foods: list(r.items), supplements: [] }
    case 'user_supplements':
    case 'supplement_intakes':
      return { foods: [], supplements: [r.supplementId] }
    default:
      return { foods: [], supplements: [] }
  }
}

/** Batches of at most BATCH changes, each with the refs it needs, never more than REF_LIMIT of a kind. */
export function batched(changes: Change[], refs: Refs, limit = REF_LIMIT): Batch[] {
  const known = { foods: new Map(refs.foods.map((f) => [f.id as string, f])), supplements: new Map(refs.supplements.map((x) => [x.id as string, x])) }
  const out: Batch[] = []
  let cur = { changes: [] as Change[], foods: new Map<string, Record<string, unknown>>(), supplements: new Map<string, Record<string, unknown>>() }
  const flush = () => {
    if (cur.changes.length) out.push({ changes: cur.changes, refs: { foods: [...cur.foods.values()], supplements: [...cur.supplements.values()] } })
    cur = { changes: [], foods: new Map(), supplements: new Map() }
  }
  for (const c of changes) {
    const ids = catalogueIdsOf(c)
    const need = (kind: 'foods' | 'supplements') => [...new Set(ids[kind].filter((v): v is string => typeof v === 'string' && known[kind].has(v)))]
    const nf = need('foods')
    const ns = need('supplements')
    const fits = (kind: 'foods' | 'supplements', n: string[]) => cur[kind].size + n.filter((id) => !cur[kind].has(id)).length <= limit
    if (cur.changes.length >= BATCH || !fits('foods', nf) || !fits('supplements', ns)) flush()
    cur.changes.push(c)
    for (const id of nf) cur.foods.set(id, known.foods.get(id)!)
    for (const id of ns) cur.supplements.set(id, known.supplements.get(id)!)
  }
  flush()
  return out
}

/** Upserts in the order records point at each other, then deletes the other way round: a batch never needs a later one. */
export function ordered(changes: Change[]): Change[] {
  const rank = new Map(SPECS.map((x, i) => [x.name, i]))
  const ups = changes.filter((c) => !c.deleted).sort((a, b) => rank.get(a.table)! - rank.get(b.table)!)
  const dels = changes.filter((c) => c.deleted).sort((a, b) => rank.get(b.table)! - rank.get(a.table)!)
  return [...ups, ...dels]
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
export async function inbox(db: Db, user: User, input: { pairing?: string; sentCursor: string; pushed: PushResult[]; pulled: PullResult }) {
  // one transaction: a connect or stop syncing that comes in meanwhile waits until the round is in (or out)
  return db.transaction((tx) => inboxIn(tx as unknown as Db, user, input))
}

async function inboxIn(db: Db, user: User, input: { pairing?: string; sentCursor: string; pushed: PushResult[]; pulled: PullResult }) {
  const s = await readState(db)
  if (!s) throw new HttpError(409, 'not_connected', 'Not connected to a server')
  if (s.pairing && input.pairing !== s.pairing) throw new HttpError(409, 'stale', 'This round belongs to an earlier connection')
  const now = new Date().toISOString()
  const local = (table: SyncTable, key: string) => (table === 'users' ? user.id : key)
  const refs: PullResult['refs'] = { foods: [...input.pulled.refs.foods], supplements: [...input.pulled.refs.supplements] }
  for (const p of input.pushed) {
    refs.foods.push(...(p.refs?.foods ?? []))
    refs.supplements.push(...(p.refs?.supplements ?? []))
  }
  await storeRefs(db, refs)

  const changes: Change[] = []
  const problems: DeviceSyncState['problems'] = []
  for (const r of input.pushed.flatMap((p) => p.rejected)) {
    if ((r.reason === 'newer' || r.reason === 'conflict') && r.current) {
      const key = r.reason === 'conflict' ? String(r.current[keyProp(SPEC[r.table])]) : r.key
      changes.push({ table: r.table, key: local(r.table, key), updatedAt: iso(r.current.updatedAt), row: r.current })
      // the phone's own record lost its date (or name) to the server's: it goes, unless changed here after that
      if (r.reason === 'conflict') changes.push({ table: r.table, key: r.key, updatedAt: iso(r.current.updatedAt), deleted: true })
    } else if (r.reason === 'deleted' && r.at) changes.push({ table: r.table, key: r.key, updatedAt: r.at, deleted: true })
    // a server that does not say when it was removed: nothing is removed here on a guess
    else if (r.reason === 'deleted') problems.push({ table: r.table, key: r.key, reason: 'deleted', message: 'removed on the server (time unknown): kept here' })
    else problems.push({ table: r.table, key: r.key, reason: r.reason, ...(r.message ? { message: r.message } : {}) })
  }
  // removed there by a later record of the same date (or name); an edit here after that time stays
  for (const r of input.pushed.flatMap((p) => p.replaced)) {
    if (r.at) changes.push({ table: r.table, key: r.key, updatedAt: r.at, deleted: true })
    else problems.push({ table: r.table, key: r.key, reason: 'replaced', message: 'replaced on the server (time unknown): kept here' })
  }
  let applied = 0
  let account: Change | null = null
  for (const [table, rows] of Object.entries(input.pulled.changes) as [SyncTable, Record<string, unknown>[]][]) {
    for (const row of rows) {
      const c = { table, key: local(table, String(row[keyProp(SPEC[table])])), updatedAt: iso(row.updatedAt), row }
      if (table === 'users' && s.serverCursor === null) account = c
      else changes.push(c)
    }
  }
  // a phone that has just been connected takes the account settings from the server, however new its own
  // defaults are, keeping the server's time (so nothing goes back as a newer edit). A change made here
  // while this round was out is newer: it is compared by time as usual.
  if (account) {
    const [edited] = rowsOf(await db.execute(sql`select 1 as x from sync_log where user_id = ${user.id}::uuid and table_name = 'users' and row_key = ${user.id} and change_xid >= ${input.sentCursor}::bigint`))
    if (edited) changes.push(account)
    else {
      const r = await push(db, user, { changes: [account] }, { adoptAccount: true })
      applied += r.applied // the screens reload the account when something came in
      for (const x of r.rejected) problems.push({ table: x.table, key: x.key, reason: `here: ${x.reason}`, ...(x.message ? { message: x.message } : {}) })
    }
  }
  for (const [table, list] of Object.entries(input.pulled.deleted) as [SyncTable, { key: string; at: string }[]][]) {
    for (const d of list) if (table !== 'users') changes.push({ table, key: d.key, updatedAt: d.at, deleted: true })
  }

  const all = ordered(changes)
  for (let i = 0; i < all.length; i += BATCH) {
    const r = await push(db, user, { changes: all.slice(i, i + BATCH), refs: refs as Parameters<typeof push>[2]['refs'] })
    applied += r.applied
    // here, "newer" only means this phone changed the record again meanwhile: it goes next round
    for (const x of r.rejected) if (x.reason === 'invalid' || x.reason === 'forbidden') problems.push({ table: x.table, key: x.key, reason: `here: ${x.reason}`, ...(x.message ? { message: x.message } : {}) })
  }
  // stopped (or connected elsewhere) meanwhile: what came in stays, the old connection is not brought back
  const still = await readState(db)
  if (!still || still.pairing !== s.pairing) return { applied, problems: problems.length }
  const next: DeviceSyncState = { ...still, serverCursor: input.pulled.cursor, localCursor: input.sentCursor, lastSyncAt: now, lastError: null, problems: problems.slice(0, 50) }
  await saveState(db, next)
  return { applied, problems: problems.length }
}
