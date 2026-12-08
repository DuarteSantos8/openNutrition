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
import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { foodBarcodes, foods, recipeIngredients, recipes, supplementIngredients, supplements, SYNC_TABLES, userImports, users, type FoodSnapshot, type SyncTable } from '@/db/schema'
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
import { fromUserInput, userSupplementSchema } from '../supplements/service'
import { columnSchema, columnsOf, keyProp, ownerProp, publicRow, rowSchema, SPEC, SPECS, type RefKind, type TableSpec } from './tables'

type Row = Record<string, unknown>
const rowsOf = <T>(r: unknown): T[] => (r as { rows?: T[] }).rows ?? (r as T[])
const ownedBy = (s: TableSpec, userId: string): SQL => (s.owned ? and(eq(s.owner, userId), s.owned)! : eq(s.owner, userId))

// ---------------------------------------------------------------------- pull --

export const pullSchema = z.object({ since: z.string().regex(/^\d{1,19}$/).optional() })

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
    by.set(parent, [...(by.get(parent) ?? []), k])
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
          else wanted.set(l.table_name, [...(wanted.get(l.table_name) ?? []), l.row_key])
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
      return { cursor, full: since === null, changes, deleted, refs: await referenced(t, userId, changes) }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
}

async function referenced(db: Db, userId: string, changes: PullResult['changes']): Promise<PullResult['refs']> {
  const foodIds = new Set<string>()
  const suppIds = new Set<string>()
  const add = (set: Set<string>, v: unknown) => typeof v === 'string' && set.add(v)
  for (const r of changes.diary_entries ?? []) add(foodIds, r.foodId)
  for (const r of changes.favourite_foods ?? []) add(foodIds, r.foodId)
  for (const r of changes.user_servings ?? []) add(foodIds, r.foodId)
  for (const r of changes.recipes ?? []) for (const i of (r.ingredients as Row[]) ?? []) add(foodIds, i.foodId)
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
})
type Change = z.infer<typeof pushSchema>['changes'][number]

export interface Refusal {
  /** newer: this server has a later change · deleted: removed here later · conflict: another record already holds
   *  its date (or name) and is newer · invalid: the row does not pass the checks · forbidden: not the person's */
  reason: 'newer' | 'deleted' | 'conflict' | 'invalid' | 'forbidden'
  message?: string
  /** the record as it is here, to take instead */
  current?: Row
}
export interface PushResult {
  applied: number
  rejected: ({ table: SyncTable; key: string } & Refusal)[]
  /** records here that a pushed one replaced (same date or name, older): the device drops them */
  replaced: { table: SyncTable; key: string }[]
}

const pgCode = (e: unknown): string | undefined => {
  for (let c = e as { code?: string; cause?: unknown } | undefined; c; c = c.cause as typeof c) if (typeof c.code === 'string') return c.code
  return undefined
}
const message = (e: unknown) => (e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : e instanceof Error ? e.message : String(e))

export async function push(db: Db, user: User, input: z.infer<typeof pushSchema>): Promise<PushResult> {
  const order = new Map(SPECS.map((s, i) => [s.name, i]))
  const ups = input.changes.filter((c) => !c.deleted).sort((a, b) => order.get(a.table)! - order.get(b.table)!)
  const dels = input.changes.filter((c) => c.deleted).sort((a, b) => order.get(b.table)! - order.get(a.table)!)
  const out: PushResult = { applied: 0, rejected: [], replaced: [] }
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('opennutrition.sync_apply', 'on', true)`)
    const now = Date.now()
    for (const c of [...ups, ...dels]) {
      const at = new Date(Math.min(Date.parse(c.updatedAt), now))
      try {
        const refused = await tx.transaction(async (sp) => {
          const t = sp as unknown as Db
          await t.execute(sql`select set_config('opennutrition.sync_time', ${at.toISOString()}, true)`)
          return applyChange(t, SPEC[c.table], user, c, at, out.replaced)
        })
        if (refused) out.rejected.push({ table: c.table, key: c.key, ...refused })
        else out.applied++
      } catch (e) {
        out.rejected.push({ table: c.table, key: c.key, reason: 'invalid', message: message(e) })
      }
    }
  })
  return out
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

async function applyChange(t: Db, s: TableSpec, user: User, c: Change, at: Date, replaced: PushResult['replaced']): Promise<Refusal | null> {
  const key = String(columnSchema(s.key).parse(c.key))
  const updatedAt = columnsOf(s.table).updatedAt
  if (s.updateOnly && (key !== user.id || c.deleted)) return { reason: 'forbidden' }

  if (c.deleted) {
    const gone = await t.delete(s.table).where(and(ownedBy(s, user.id), eq(s.key, key), lte(updatedAt, at))).returning({ k: s.key })
    if (gone.length) return null
    const cur = await current(t, s, user.id, key)
    return cur ? { reason: 'newer', current: cur } : null // already gone
  }

  const raw = c.row ?? {}
  if (s.updateOnly) {
    const done = await t.update(users).set({ ...rowSchema(s).parse(raw), updatedAt: at }).where(and(eq(users.id, user.id), lt(users.updatedAt, at))).returning({ id: users.id })
    return done.length ? null : refusal(t, s, user.id, key, at)
  }

  const [tomb] = rowsOf<{ changed_at: string | Date }>(
    await t.execute(sql`select changed_at from sync_log where user_id = ${user.id}::uuid and table_name = ${s.name} and row_key = ${key} and deleted`),
  )
  if (tomb && new Date(tomb.changed_at) >= at) return { reason: 'deleted' }

  const { values: prepared, after } = s.custom ? await CUSTOM[s.name as Custom](t, user, key, raw) : { values: rowSchema(s).parse(raw), after: undefined }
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
    const [other] = (await t.select().from(s.table).where(same)) as Row[]
    if (!other) throw e
    if (new Date(other.updatedAt as string) >= at) return { reason: 'conflict', current: publicRow(s, other) }
    await t.delete(s.table).where(and(same, eq(s.owner, user.id)))
    replaced.push({ table: s.name, key: String(other[keyProp(s)]) })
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
          : t.select({ id: userImports.id }).from(userImports).where(and(eq(userImports.id, id), eq(userImports.userId, userId)))
  return (await q.limit(1)).length > 0
}

// --------------------------------------------- own foods, supplements, recipes --

type Custom = 'foods' | 'supplements' | 'recipes'
type Prepared = { values: Row; after?: () => Promise<unknown> }
const createdAt = z.object({ createdAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).optional() })

const CUSTOM: Record<Custom, (t: Db, user: User, key: string, raw: Row) => Promise<Prepared>> = {
  /** as the "add a product" screen: nutrients cleaned, energy required, the search key, licence and review status set here */
  async foods(t, user, key, raw) {
    const input = contributionSchema.merge(createdAt).parse(raw)
    const nutrients = cleanNutrients(input.nutrients)
    if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
    const bc = input.barcode ? normalizeBarcode(input.barcode) : null
    const servings = input.servings.map((s, i) => ({ id: `s${i + 1}`, ...s }))
    const [before] = await t.select({ status: foods.status, sourceId: foods.sourceId }).from(foods).where(and(eq(foods.id, key), eq(foods.createdBy, user.id)))
    return {
      values: {
        ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        source: 'user',
        sourceId: before?.sourceId ?? key,
        name: input.name,
        brand: input.brand ?? null,
        category: input.category ?? null,
        barcode: bc?.canonical ?? null,
        basisUnit: input.basisUnit,
        nutrients,
        nutrientFlags: {},
        density: input.density ?? null,
        servings,
        defaultServingId: servings[0]?.id ?? null,
        packageQuantity: input.packageQuantity ?? null,
        packageUnit: input.packageQuantity ? input.basisUnit : null,
        ingredientsText: input.ingredientsText ?? null,
        license: LICENSES.user.id,
        attribution: LICENSES.user.attribution,
        completeness: completeness(nutrients),
        qualityFlags: energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : [],
        status: user.role === 'admin' ? (before?.status ?? 'active') : 'pending',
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
          .array(z.object({ foodId: z.uuid().nullish(), amount: z.number().positive().max(100000), unit: z.string().min(1).max(40), snapshot: z.record(z.string(), z.unknown()) }))
          .min(1)
          .max(60),
      })
      .parse(raw)
    const rows: (typeof recipeIngredients.$inferInsert)[] = []
    for (const [position, ing] of input.ingredients.entries()) {
      const snapshot = ing.snapshot as unknown as FoodSnapshot
      try {
        nutrientsFor(basisFromSnapshot(snapshot), { amount: ing.amount, unit: ing.unit })
      } catch {
        throw new HttpError(422, 'invalid_ingredient', `ingredients.${position}: the amount does not fit the food`)
      }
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
