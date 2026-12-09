// Two-way sync for devices that keep their own copy of a person's records (issue #68).
//
// pull: everything the person owns (first time), or what changed since the device's cursor. The cursor
//   is the xmin of the snapshot the answer was read in, so a write still running then shows up next
//   time; a record may come twice, never not at all.
// push: the device's changes, record by record. The later change wins, by the time it was made on its
//   device (a time in the future counts as now). A change that loses comes back with the record as it
//   is here, so the device can take it. Each record is checked like the screens check it: the owner is
//   always the signed-in person, a pointer at a record they cannot see is cleared (or the row refused
//   when it cannot do without), and own foods, supplements and recipes go through the same rules.
//
// Catalogue foods and supplements have an id of their own on every install (each imports the catalogue
// itself), so both directions carry `refs`: the catalogue records the changes point at, with their
// source and source id. The side that takes the changes swaps each id for its own record of the same
// source and source id before applying them.
import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { foodBarcodes, foods, recipeIngredients, recipes, savedMeals, supplementIngredients, supplements, SYNC_TABLES, userImports, users, type FoodSnapshot, type SyncTable } from '@/db/schema'
import type { PgColumn } from 'drizzle-orm/pg-core'
import { targetsSchema, updateMeSchema } from '../account/service'
import { allBarcodeKeys, normalizeBarcode } from '@/lib/barcode'
import { energyLooksInconsistent, nutrientsFor } from '@/lib/nutrients/calc'
import { cleanNutrients, completeness } from '@/lib/nutrients/registry'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'
import { basisFromSnapshot } from '../diary/snapshot'
import { contributionSchema } from '../foods/service'
import { searchKey } from '../foods/text'
import { recipeSchema } from '../recipes/service'
import { LICENSES } from '../sources/licenses'
import { fromUserInput, stackSchema, userSupplementSchema } from '../supplements/service'
import { columnSchema, columnsOf, keyProp, ownerProp, publicRow, rowSchema, SPEC, SPECS, type RefKind, type TableSpec } from './tables'

type Row = Record<string, unknown>
const rowsOf = <T>(r: unknown): T[] => (r as { rows?: T[] }).rows ?? (r as T[])
const ownedBy = (s: TableSpec, userId: string): SQL => (s.owned ? and(eq(s.owner, userId), s.owned)! : eq(s.owner, userId))

// ---------------------------------------------------------------------- pull --

const BIGINT_MAX = 9223372036854775807n
export const pullSchema = z.object({
  since: z
    .string()
    .regex(/^\d{1,19}$/)
    .refine((v) => /^\d{1,19}$/.test(v) && BigInt(v) <= BIGINT_MAX, 'not a cursor')
    .optional(),
})

export interface PullResult {
  /** send it back as `since` next time */
  cursor: string
  /** true when this is everything (no cursor given): the device replaces its copy */
  full: boolean
  changes: Partial<Record<SyncTable, Row[]>>
  /** records removed (or no longer the person's), and when */
  deleted: Partial<Record<SyncTable, { key: string; at: string }[]>>
  /** catalogue foods and supplements the records point at, so the device can show them */
  refs: { foods: Row[]; supplements: Row[] }
}

/** Recipes and own supplements travel with their ingredients. */
async function withChildren(db: Db, s: TableSpec, list: Row[]): Promise<Row[]> {
  const ids = list.map((r) => r.id as string)
  if (!ids.length || (s.name !== 'recipes' && s.name !== 'supplements')) return list
  const kids =
    s.name === 'recipes'
      ? await db.select().from(recipeIngredients).where(inArray(recipeIngredients.recipeId, ids)).orderBy(asc(recipeIngredients.position))
      : await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, ids)).orderBy(asc(supplementIngredients.position))
  const by = new Map<string, Row[]>()
  for (const k of kids as Row[]) {
    const parent = (k.recipeId ?? k.supplementId) as string
    const list = by.get(parent)
    if (list) list.push(k)
    else by.set(parent, [k])
  }
  return list.map((r) => ({ ...r, ingredients: by.get(r.id as string) ?? [] }))
}

export async function pull(db: Db, userId: string, since: string | null): Promise<PullResult> {
  return db.transaction(
    async (tx) => {
      const t = tx as unknown as Db
      const [{ x: cursor }] = rowsOf<{ x: string }>(await t.execute(sql`select pg_snapshot_xmin(pg_current_snapshot())::text as x`))
      const changes: PullResult['changes'] = {}
      const deleted: PullResult['deleted'] = {}
      let wanted: Map<SyncTable, string[]> | null = null
      if (since !== null) {
        wanted = new Map()
        const log = rowsOf<{ table_name: SyncTable; row_key: string; deleted: boolean; changed_at: string | Date }>(
          await t.execute(sql`select table_name, row_key, deleted, changed_at from sync_log where user_id = ${userId}::uuid and change_xid >= ${since}::bigint`),
        )
        for (const l of log) {
          if (!SPEC[l.table_name]) continue
          if (l.deleted) (deleted[l.table_name] ??= []).push({ key: l.row_key, at: new Date(l.changed_at).toISOString() })
          else {
            const list = wanted.get(l.table_name)
            if (list) list.push(l.row_key)
            else wanted.set(l.table_name, [l.row_key])
          }
        }
      }
      for (const s of SPECS) {
        const keys = wanted?.get(s.name)
        if (wanted && !keys) continue
        const found = (await t.select().from(s.table).where(keys ? and(ownedBy(s, userId), inArray(s.key, keys)) : ownedBy(s, userId))) as Row[]
        if (keys) {
          // logged as changed but not (or no longer) the person's: gone, as far as the device is concerned
          const have = new Set(found.map((r) => String(r[keyProp(s)])))
          const gone = keys.filter((k) => !have.has(k))
          if (gone.length) (deleted[s.name] ??= []).push(...gone.map((key) => ({ key, at: new Date().toISOString() })))
        }
        if (found.length) changes[s.name] = (await withChildren(t, s, found)).map((r) => publicRow(s, r))
      }
      return { cursor, full: since === null, changes, deleted, refs: await referenced(t, userId, changes, deleted) }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}

/** The catalogue foods and supplements these records point at (a removed favourite is known by its food). */
async function referenced(db: Db, userId: string, changes: PullResult['changes'], deleted: PullResult['deleted'] = {}): Promise<PullResult['refs']> {
  const foodIds = new Set<string>()
  const suppIds = new Set<string>()
  const add = (set: Set<string>, v: unknown) => typeof v === 'string' && z.uuid().safeParse(v).success && set.add(v)
  for (const r of changes.diary_entries ?? []) add(foodIds, r.foodId)
  for (const r of changes.favourite_foods ?? []) add(foodIds, r.foodId)
  for (const d of deleted.favourite_foods ?? []) add(foodIds, d.key)
  for (const r of changes.user_servings ?? []) add(foodIds, r.foodId)
  for (const r of changes.recipes ?? []) for (const i of (r.ingredients as Row[]) ?? []) add(foodIds, i.foodId)
  for (const r of changes.saved_meals ?? []) for (const i of Array.isArray(r.items) ? (r.items as Row[]) : []) add(foodIds, i?.foodId)
  for (const r of changes.user_supplements ?? []) add(suppIds, r.supplementId)
  for (const r of changes.supplement_intakes ?? []) add(suppIds, r.supplementId)
  const fs = foodIds.size
    ? ((await db
        .select()
        .from(foods)
        .where(and(inArray(foods.id, [...foodIds]), eq(foods.status, 'active'), or(ne(foods.source, 'user'), isNull(foods.createdBy), ne(foods.createdBy, userId))))) as Row[])
    : []
  const ss = suppIds.size ? ((await db.select().from(supplements).where(and(inArray(supplements.id, [...suppIds]), isNull(supplements.ownerId)))) as Row[]) : []
  return {
    foods: fs.map((r) => publicRow(SPEC.foods, r)),
    supplements: (await withChildren(db, SPEC.supplements, ss)).map((r) => publicRow(SPEC.supplements, r)),
  }
}

// ---------------------------------------------------------------------- push --

const catalogueIdentity = { id: z.uuid(), source: z.string().min(1).max(40), sourceId: z.string().max(300).nullable() }

export const pushSchema = z.object({
  changes: z
    .array(
      z.object({
        table: z.enum(SYNC_TABLES),
        key: z.string().min(1).max(64),
        /** when the change was made on the device */
        updatedAt: z.iso.datetime({ offset: true }),
        deleted: z.boolean().optional(),
        row: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(500),
  /** the sender's catalogue records the changes point at: matched here by source and source id */
  refs: z.object({ foods: z.array(z.looseObject(catalogueIdentity)).max(5000), supplements: z.array(z.looseObject(catalogueIdentity)).max(5000) }).optional(),
})
type Change = z.infer<typeof pushSchema>['changes'][number]

export interface Refusal {
  /** newer: this server has a later change · deleted: removed here later · conflict: another record already holds
   *  its date (or name) and is newer · invalid: the row does not pass the checks · forbidden: not the person's */
  reason: 'newer' | 'deleted' | 'conflict' | 'invalid' | 'forbidden'
  message?: string
  /** the record as it is here, to take instead */
  current?: Row
  /** deleted: when it was removed here */
  at?: string
}
export interface PushResult {
  applied: number
  rejected: ({ table: SyncTable; key: string } & Refusal)[]
  /** records here that a pushed one replaced (same date or name, older), and the time of the change that did: the device drops them */
  replaced: { table: SyncTable; key: string; at: string }[]
  /** the catalogue records the `current` rows point at */
  refs: PullResult['refs']
}

// ------------------------------------------------------------ catalogue ids --

type IdMap = { food: Map<string, string>; supplement: Map<string, string> }

/** The sender's catalogue id -> this install's id of the same source and source id (only where they differ). */
async function catalogueIds(db: Db, refs: z.infer<typeof pushSchema>['refs']): Promise<IdMap> {
  const out: IdMap = { food: new Map(), supplement: new Map() }
  if (!refs) return out
  for (const [kind, table, list] of [
    ['food', foods, refs.foods],
    ['supplement', supplements, refs.supplements],
  ] as const) {
    const known = list.filter((r): r is typeof r & { sourceId: string } => r.sourceId !== null)
    for (let i = 0; i < known.length; i += 200) {
      const part = known.slice(i, i + 200)
      const found = await db
        .select({ id: table.id, source: table.source, sourceId: table.sourceId })
        .from(table)
        .where(or(...part.map((r) => and(eq(table.source as PgColumn, r.source), eq(table.sourceId as PgColumn, r.sourceId)))))
      const here = new Map(found.map((f) => [`${f.source}\u0000${f.sourceId}`, f.id]))
      for (const r of part) {
        const id = here.get(`${r.source}\u0000${r.sourceId}`)
        if (id && id !== r.id) out[kind].set(r.id, id)
      }
    }
  }
  return out
}

/** A change with the sender's catalogue ids swapped for this install's. */
function translate(s: TableSpec, c: Change, m: IdMap): Change {
  if (!m.food.size && !m.supplement.size) return c
  const swap = (kind: RefKind, v: unknown) => (typeof v === 'string' && (kind === 'food' || kind === 'supplement') ? (m[kind].get(v) ?? v) : v)
  const keyRef = s.refs?.find((r) => r.column === keyProp(s))
  const key = keyRef ? (swap(keyRef.kind, c.key) as string) : c.key
  if (!c.row) return { ...c, key }
  const row: Row = { ...c.row }
  for (const r of s.refs ?? []) if (r.column in row) row[r.column] = swap(r.kind, row[r.column])
  const list = s.name === 'recipes' ? 'ingredients' : s.name === 'saved_meals' ? 'items' : null
  if (list && Array.isArray(row[list])) {
    row[list] = (row[list] as unknown[]).map((i) => {
      if (!i || typeof i !== 'object') return i
      const item: Row = { ...(i as Row), foodId: swap('food', (i as Row).foodId) }
      const snap = item.snapshot as Row | undefined
      if (snap && typeof snap === 'object') item.snapshot = { ...snap, foodId: swap('food', snap.foodId) }
      return item
    })
  }
  return { ...c, key, row }
}

/** deadlock, serialization failure, lock not available */
const TRANSIENT = new Set(['40P01', '40001', '55P03'])
const pgCode = (e: unknown): string | undefined => {
  for (let c = e as { code?: string; cause?: unknown } | undefined; c; c = c.cause as typeof c) if (typeof c.code === 'string') return c.code
  return undefined
}
const message = (e: unknown) => (e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : e instanceof Error ? e.message : String(e))

export interface PushOptions {
  /** the phone's own first round only: take the server's account row whatever the times (see device.ts) */
  adoptAccount?: boolean
}

export async function push(db: Db, user: User, input: z.infer<typeof pushSchema>, opts: PushOptions = {}): Promise<PushResult> {
  const order = new Map(SPECS.map((s, i) => [s.name, i]))
  const ups = input.changes.filter((c) => !c.deleted).sort((a, b) => order.get(a.table)! - order.get(b.table)!)
  const dels = input.changes.filter((c) => c.deleted).sort((a, b) => order.get(b.table)! - order.get(a.table)!)
  const out: PushResult = { applied: 0, rejected: [], replaced: [], refs: { foods: [], supplements: [] } }
  try {
    await pushIn(db, user, input, opts, ups, dels, out)
  } catch (e) {
    // also while taking the locks or committing: the device sends the batch again next round
    if (TRANSIENT.has(pgCode(e) ?? '')) throw new HttpError(503, 'busy', 'The server is busy, try again in a moment')
    throw e
  }
  return out
}

async function pushIn(db: Db, user: User, input: z.infer<typeof pushSchema>, opts: PushOptions, ups: Change[], dels: Change[], out: PushResult) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('opennutrition.sync_apply', 'on', true)`)
    const ids = await catalogueIds(tx as unknown as Db, input.refs)
    // answers name the record as the sender knows it; the work uses this install's ids
    const work = [...ups, ...dels].map((sent) => ({ sent, c: translate(SPEC[sent.table], sent, ids) }))
    // one sync write per record at a time, until the transaction ends. Taken for the whole batch up front, in
    // one fixed order, so two pushes of the same records never wait on each other in a circle. It also covers
    // a record that is not here (yet), which no row lock can hold.
    const locks = [...new Set(work.map(({ c }) => `${user.id}:${c.table}:${c.key}`))].sort()
    for (const k of locks) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${k}, 0))`)
    const now = Date.now()
    for (const { sent, c } of work) {
      const at = new Date(Math.min(Date.parse(sent.updatedAt), now))
      try {
        const refused = await tx.transaction(async (sp) => {
          const t = sp as unknown as Db
          await t.execute(sql`select set_config('opennutrition.sync_time', ${at.toISOString()}, true)`)
          return applyChange(t, SPEC[c.table], user, c, at, out.replaced, opts)
        })
        if (refused) out.rejected.push({ table: sent.table, key: sent.key, ...refused })
        else out.applied++
      } catch (e) {
        // a deadlock, a serialization failure or a lock timeout says nothing about the change: the whole
        // request fails, and the device sends it again next round (its cursor stays where it was)
        if (TRANSIENT.has(pgCode(e) ?? '')) throw new HttpError(503, 'busy', 'The server is busy, try again in a moment')
        out.rejected.push({ table: sent.table, key: sent.key, reason: 'invalid', message: message(e) })
      }
    }
    const currents: PullResult['changes'] = {}
    for (const r of out.rejected) if (r.current) (currents[r.table] ??= []).push(r.current)
    if (Object.keys(currents).length) out.refs = await referenced(tx as unknown as Db, user.id, currents)
  })
}

async function current(db: Db, s: TableSpec, userId: string, key: string): Promise<Row | undefined> {
  const [r] = (await db.select().from(s.table).where(and(ownedBy(s, userId), eq(s.key, key)))) as Row[]
  return r && publicRow(s, (await withChildren(db, s, [r]))[0])
}
/** Why a write did not happen; null when the same change is here already (a device sending it again). */
async function refusal(db: Db, s: TableSpec, userId: string, key: string, at: Date): Promise<Refusal | null> {
  const cur = await current(db, s, userId, key)
  if (cur && new Date(cur.updatedAt as string).getTime() === at.getTime()) return null
  return cur ? { reason: 'newer', current: cur } : { reason: 'forbidden' }
}

async function applyChange(t: Db, s: TableSpec, user: User, c: Change, at: Date, replaced: PushResult['replaced'], opts: PushOptions = {}): Promise<Refusal | null> {
  const key = String(columnSchema(s.key).parse(c.key))
  const updatedAt = columnsOf(s.table).updatedAt
  if (s.updateOnly && (key !== user.id || c.deleted)) return { reason: 'forbidden' }

  if (c.deleted) {
    const gone = await t.delete(s.table).where(and(ownedBy(s, user.id), eq(s.key, key), lte(updatedAt, at))).returning({ k: s.key })
    if (gone.length) return null
    const cur = await current(t, s, user.id, key)
    if (cur) return { reason: 'newer', current: cur }
    // already gone: still remember the later time, so an edit made between the two deletes cannot bring it back
    await t.execute(sql`
      insert into sync_log (user_id, table_name, row_key, change_xid, deleted, changed_at)
      values (${user.id}::uuid, ${s.name}, ${key}, pg_current_xact_id()::text::bigint, true, ${at.toISOString()}::timestamptz)
      on conflict (user_id, table_name, row_key) do update set change_xid = excluded.change_xid, changed_at = excluded.changed_at
      where sync_log.deleted and sync_log.changed_at < excluded.changed_at`)
    return null
  }

  const raw = c.row ?? {}
  if (s.updateOnly) {
    // the account screen's own checks; settings are replaced whole, so the parts every reader needs must be there
    const row = rowSchema(s).parse(raw)
    const checked = { ...updateMeSchema.omit({ settings: true }).parse(row), ...(row.settings !== undefined ? { settings: fullSettings.parse(row.settings) } : {}) }
    const done = await t.update(users).set({ ...checked, updatedAt: at } as Partial<typeof users.$inferInsert>).where(opts.adoptAccount ? eq(users.id, user.id) : and(eq(users.id, user.id), lt(users.updatedAt, at))).returning({ id: users.id })
    return done.length ? null : refusal(t, s, user.id, key, at)
  }

  // hold the record (when it is here) before looking for its deletion: a delete running now either
  // finished first (and its tombstone is seen below) or waits until this write is in, and wins after it
  await t.select({ k: s.key }).from(s.table).where(and(ownedBy(s, user.id), eq(s.key, key))).for('update')
  const [tomb] = rowsOf<{ changed_at: string | Date }>(
    await t.execute(sql`select changed_at from sync_log where user_id = ${user.id}::uuid and table_name = ${s.name} and row_key = ${key} and deleted`),
  )
  if (tomb && new Date(tomb.changed_at) >= at) return { reason: 'deleted', at: new Date(tomb.changed_at).toISOString() }

  const { values: prepared, after } = s.custom ? await CUSTOM[s.name as Custom](t, user, key, raw) : { values: shaped(s, rowSchema(s).parse(raw)), after: undefined }
  // the key can be a pointer too (a favourite is known by its food)
  const withKey: Row = { ...prepared, [keyProp(s)]: key }
  for (const ref of s.refs ?? []) {
    const v = withKey[ref.column]
    if (v == null || (await canSee(t, user.id, ref.kind, v as string))) continue
    if (ref.required) return { reason: 'invalid', message: `${ref.column}: no such record` }
    prepared[ref.column] = null
  }
  const values = { ...prepared, [keyProp(s)]: key, [ownerProp(s)]: user.id, updatedAt: at }
  const write = () =>
    t.transaction((x) =>
      x
        .insert(s.table)
        .values(values as never)
        .onConflictDoUpdate({ target: s.pk, set: { ...prepared, updatedAt: at } as never, setWhere: and(ownedBy(s, user.id), lt(updatedAt, at)) })
        .returning({ k: s.key }),
    )
  let written: unknown[]
  try {
    written = await write()
  } catch (e) {
    if (pgCode(e) !== '23505' || !s.unique) throw e
    // another record of the person's already holds this date (or name, or food): the later one stays
    const cols = columnsOf(s.table)
    const prop = (col: unknown) => Object.keys(cols).find((p) => cols[p] === col)!
    const same = and(...s.unique.map((col) => eq(col, values[prop(col)] as never)))
    // held from the comparison to the delete, so an edit to it cannot slip in between
    const [other] = (await t.select().from(s.table).where(and(same, eq(s.owner, user.id))).for('update')) as Row[]
    if (!other) throw e
    if (new Date(other.updatedAt as string) >= at) return { reason: 'conflict', current: publicRow(s, other) }
    await t.delete(s.table).where(and(eq(s.key, other[keyProp(s)] as never), eq(s.owner, user.id)))
    replaced.push({ table: s.name, key: String(other[keyProp(s)]), at: at.toISOString() })
    written = await write()
  }
  if (!written.length) return refusal(t, s, user.id, key, at)
  await after?.()
  return null
}

async function canSee(t: Db, userId: string, kind: RefKind, id: string): Promise<boolean> {
  if (!z.uuid().safeParse(id).success) return false
  const q =
    kind === 'food'
      ? t.select({ id: foods.id }).from(foods).where(and(eq(foods.id, id), or(eq(foods.status, 'active'), eq(foods.createdBy, userId))))
      : kind === 'recipe'
        ? t.select({ id: recipes.id }).from(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, userId)))
        : kind === 'supplement'
          ? t.select({ id: supplements.id }).from(supplements).where(and(eq(supplements.id, id), or(isNull(supplements.ownerId), eq(supplements.ownerId, userId))))
          : kind === 'saved_meal'
            ? t.select({ id: savedMeals.id }).from(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId)))
            : t.select({ id: userImports.id }).from(userImports).where(and(eq(userImports.id, id), eq(userImports.userId, userId)))
  return (await q.limit(1)).length > 0
}

// --------------------------------------------- own foods, supplements, recipes --

type Custom = 'foods' | 'supplements' | 'recipes' | 'saved_meals'
type Prepared = { values: Row; after?: () => Promise<unknown> }
const createdAt = z.object({ createdAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).optional() })

/** The account's settings as a device replaces them: the account screen's checks, and what every reader relies on present. */
const settingsInput = (updateMeSchema.shape.settings as unknown as z.ZodOptional<z.ZodObject<z.ZodRawShape>>).unwrap()
const fullSettings = settingsInput.required({ mealSlots: true, photoRetentionDays: true, aiPhotoConsent: true, showMicronutrients: true }).loose()

/** A food as copied into a diary entry, recipe or saved meal: what the nutrient maths reads must be sound. */
const snapshotSchema = z.looseObject({
  foodId: z.string().max(64).nullish(),
  source: z.string().max(60).optional(),
  sourceId: z.string().max(300).nullish(),
  name: z.string().min(1).max(300),
  brand: z.string().max(300).nullish(),
  basisUnit: z.enum(['g', 'ml', 'serving']),
  nutrients: z.record(z.string(), z.number().finite().min(0).max(1_000_000)),
  flags: z.record(z.string(), z.unknown()).default({}),
  density: z.number().finite().positive().max(10).nullable().default(null),
  servings: z.array(z.looseObject({ id: z.string().max(40), label: z.string().max(200), quantity: z.number().finite().positive().max(1_000_000), unit: z.enum(['g', 'ml', 'serving']) })).max(50).default([]),
  defaultServingId: z.string().max(40).nullable().default(null),
  packageQuantity: z.object({ quantity: z.number().finite().positive(), unit: z.enum(['g', 'ml']) }).nullable().default(null),
})

// ------------------------------------------------------------------ JSON shapes --
// A JSON column is only checked to be an object or list by its database type; what the screens and
// statistics then read from it is checked here, so one bad row cannot break a page for the account.

const nutrientMap = z.record(z.string().max(60), z.number().finite().min(0).max(1_000_000))
const nutrientFlags = z.record(z.string().max(60), z.enum(['trace', 'estimated', 'derived', 'calculated', 'partial']))
// targets as stored, not as typed: a check-in can move them past the target screen's input limits
// (carbs take what protein and fat leave, energy follows the logged intake), and the server stores
// them with no upper limit, so only finite, nonnegative numbers are asked for here
const macroTargets = z.object(Object.fromEntries(Object.keys(targetsSchema.shape.targets.shape).map((k) => [k, z.number().finite().min(0).optional()])))
const supplementSnapshot = z.looseObject({
  name: z.string().min(1).max(300),
  servingQuantity: z.number().finite().positive().max(1_000_000),
  servingUnit: z.string().min(1).max(40),
  ingredients: z
    .array(
      z.looseObject({
        name: z.string().min(1).max(300),
        amount: z.number().finite().min(0).max(1_000_000).nullable(),
        unit: z.string().max(40).nullish(),
        amountBasis: z.enum(['nutrient', 'compound', 'ingredient']),
        nutrientCode: z.string().max(60).nullish(),
        elementalAmount: z.number().finite().min(0).max(1_000_000).nullish(),
      }),
    )
    .max(80),
})
const SHAPES: Partial<Record<SyncTable, z.ZodObject>> = {
  diary_entries: z.object({ nutrients: nutrientMap, nutrientFlags, snapshot: snapshotSchema }),
  supplement_intakes: z.object({ nutrients: nutrientMap, nutrientFlags, snapshot: supplementSnapshot }),
  user_supplements: z.object({ schedule: stackSchema.shape.schedule }),
  nutrition_targets: z.object({ targets: macroTargets }),
  check_ins: z.object({ previous: macroTargets, proposed: macroTargets, applied: macroTargets.nullable() }),
  user_imports: z.object({
    fileNames: z.array(z.string().max(300)).max(100),
    stats: z.looseObject({ entries: z.number().int().min(0), weights: z.number().int().min(0), foods: z.number().int().min(0).optional() }),
  }),
}
/** The row with its JSON columns checked (those it carries; a missing one keeps its default). */
function shaped(s: TableSpec, row: Row): Row {
  const shape = SHAPES[s.name]
  return shape ? { ...row, ...shape.partial().parse(row) } : row
}

/** The amount must work out against the food, to finite numbers. */
function checkAmount(snapshot: FoodSnapshot, amount: number, unit: string, where: string) {
  let n: ReturnType<typeof nutrientsFor>
  try {
    n = nutrientsFor(basisFromSnapshot(snapshot), { amount, unit })
  } catch {
    throw new HttpError(422, 'invalid_ingredient', `${where}: the amount does not fit the food`)
  }
  if (!Number.isFinite(n.basisQuantity) || !Object.values(n.nutrients).every((v) => Number.isFinite(v))) throw new HttpError(422, 'invalid_ingredient', `${where}: the amount does not fit the food`)
}

/** Own foods from an import keep their import:<id>: source id (out of the review queue, found by undo), when that import is the person's. */
const IMPORTED = /^import:([0-9a-f-]{36}):/

const CUSTOM: Record<Custom, (t: Db, user: User, key: string, raw: Row) => Promise<Prepared>> = {
  /** as the "add a product" screen: nutrients cleaned, energy required, the search key, licence and review status set here.
   *  Per serving too: imports store foods that way (the screen itself only makes per 100 g / 100 ml). */
  async foods(t, user, key, raw) {
    const input = contributionSchema.extend({ basisUnit: z.enum(['g', 'ml', 'serving']) }).merge(createdAt).parse(raw)
    const nutrients = cleanNutrients(input.nutrients)
    if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
    const perServing = input.basisUnit === 'serving'
    const bc = input.barcode ? normalizeBarcode(input.barcode) : null
    const servings = perServing ? [] : input.servings.map((s, i) => ({ id: `s${i + 1}`, ...s }))
    const [before] = await t.select({ status: foods.status, sourceId: foods.sourceId }).from(foods).where(and(eq(foods.id, key), eq(foods.createdBy, user.id)))
    const claimed = typeof raw.sourceId === 'string' && raw.sourceId.length <= 300 ? raw.sourceId : null
    const imp = claimed?.match(IMPORTED)
    const sourceId = before?.sourceId ?? (imp && (await canSee(t, user.id, 'import', imp[1])) ? claimed! : key)
    return {
      values: {
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        source: 'user',
        sourceId,
        name: input.name,
        brand: input.brand ?? null,
        category: input.category ?? null,
        barcode: bc?.canonical ?? null,
        basisUnit: input.basisUnit,
        nutrients,
        nutrientFlags: {},
        density: perServing ? null : (input.density ?? null),
        servings,
        defaultServingId: servings[0]?.id ?? null,
        packageQuantity: perServing ? null : (input.packageQuantity ?? null),
        packageUnit: !perServing && input.packageQuantity ? input.basisUnit : null,
        ingredientsText: input.ingredientsText ?? null,
        license: LICENSES.user.id,
        attribution: LICENSES.user.attribution,
        completeness: completeness(nutrients),
        qualityFlags: energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : [],
        // an imported food stays private (as the import made it); the owner sees it anyway
        status: sourceId.startsWith('import:') ? 'pending' : user.role === 'admin' ? (before?.status ?? 'active') : 'pending',
        searchText: searchKey(input.name, input.brand),
      },
      after: async () => {
        await t.delete(foodBarcodes).where(eq(foodBarcodes.foodId, key))
        if (bc) await t.insert(foodBarcodes).values(allBarcodeKeys(bc).map((b) => ({ barcode: b, foodId: key }))).onConflictDoNothing()
      },
    }
  },

  /** as the "own supplement" screen; the ingredients come as stored (the device normalised them already) */
  async supplements(t, user, key, raw) {
    const input = userSupplementSchema.omit({ ingredients: true }).merge(createdAt).parse(raw)
    const ingredients = z.array(rowSchema(INGREDIENT_SPEC)).max(80).parse(raw.ingredients ?? [])
    const [before] = await t.select({ sourceId: supplements.sourceId }).from(supplements).where(and(eq(supplements.id, key), eq(supplements.ownerId, user.id)))
    const { ingredients: _none, barcodeAliases: _a, ...n } = fromUserInput({ ...input, ingredients: [] }, before?.sourceId ?? key)
    return {
      values: { ...(input.createdAt ? { createdAt: input.createdAt } : {}), ...n, searchText: searchKey(n.name, n.brand) },
      after: async () => {
        await t.delete(supplementIngredients).where(eq(supplementIngredients.supplementId, key))
        if (ingredients.length) await t.insert(supplementIngredients).values(ingredients.map((i, position) => ({ ...i, supplementId: key, position })) as never)
      },
    }
  },

  /** as the recipe screen, but with the device's snapshot of each ingredient (its catalogue may differ from this one) */
  async recipes(t, user, key, raw) {
    const input = recipeSchema
      .omit({ ingredients: true })
      .merge(createdAt)
      .extend({
        ingredients: z
          .array(z.object({ foodId: z.uuid().nullish(), amount: z.number().positive().max(100000), unit: z.string().min(1).max(40), snapshot: snapshotSchema }))
          .min(1)
          .max(60),
      })
      .parse(raw)
    const rows: (typeof recipeIngredients.$inferInsert)[] = []
    for (const [position, ing] of input.ingredients.entries()) {
      const snapshot = ing.snapshot as unknown as FoodSnapshot
      checkAmount(snapshot, ing.amount, ing.unit, `ingredients.${position}`)
      const foodId = ing.foodId && (await canSee(t, user.id, 'food', ing.foodId)) ? ing.foodId : null
      rows.push({ recipeId: key, position, foodId, amount: ing.amount, unit: ing.unit, snapshot })
    }
    return {
      values: { ...(input.createdAt ? { createdAt: input.createdAt } : {}), name: input.name, servings: input.servings, cookedWeightG: input.cookedWeightG ?? null, notes: input.notes ?? null },
      after: async () => {
        await t.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, key))
        await t.insert(recipeIngredients).values(rows)
      },
    }
  },

  /** as "save as meal": every item a sound copy of its food whose amount works out against it;
   *  a food or recipe the person cannot reach here keeps only its copy */
  async saved_meals(t, user, _key, raw) {
    const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        items: z
          .array(z.object({ foodId: z.uuid().nullish(), recipeId: z.uuid().nullish(), name: z.string().min(1).max(300), amount: z.number().finite().positive().max(100000), unit: z.string().min(1).max(40), snapshot: snapshotSchema }))
          .min(1)
          .max(60),
      })
      .merge(createdAt)
      .parse(raw)
    const items = []
    for (const [i, it] of input.items.entries()) {
      // the saved-meals list works every item out: one that cannot be would break the whole list
      checkAmount(it.snapshot as unknown as FoodSnapshot, it.amount, it.unit, `items.${i}`)
      const foodId = it.foodId && (await canSee(t, user.id, 'food', it.foodId)) ? it.foodId : null
      const recipeId = it.recipeId && (await canSee(t, user.id, 'recipe', it.recipeId)) ? it.recipeId : null
      items.push({ ...it, foodId, recipeId, snapshot: { ...it.snapshot, foodId } })
    }
    return { values: { ...(input.createdAt ? { createdAt: input.createdAt } : {}), name: input.name, items } }
  },
}

/** supplement_ingredients as a device sends them: every stored column but the ids, the parent and the position */
const INGREDIENT_SPEC: TableSpec = {
  name: 'supplements',
  table: supplementIngredients,
  owner: supplementIngredients.supplementId,
  key: supplementIngredients.id,
  pk: [supplementIngredients.id],
  hidden: ['position'],
}
