// What each synced record type is: who owns a row, what identifies it, which of its columns a
// device may write, and which other records it points at. service.ts reads and writes through this.
import { eq, getTableColumns, isNotNull, type SQL } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import {
  bodyMeasurements,
  bodyWeights,
  checkIns,
  dayNotes,
  diaryEntries,
  favouriteFoods,
  foods,
  nutritionTargets,
  recentSearches,
  recipes,
  savedMeals,
  supplementIntakes,
  supplements,
  userImports,
  userServings,
  userSupplements,
  users,
  type SyncTable,
} from '@/db/schema'

export type RefKind = 'food' | 'recipe' | 'supplement' | 'import' | 'saved_meal'

export interface TableSpec {
  name: SyncTable
  table: PgTable
  /** the column holding the owner's user id */
  owner: PgColumn
  /** the column the record is known by in sync_log.row_key */
  key: PgColumn
  /** the primary key, for the upsert */
  pk: PgColumn[]
  /** further condition for a row to count as the user's own (own foods, own supplements) */
  owned?: SQL
  /** the only columns a device may write; default: every column but the owner, key and updated_at */
  writable?: string[]
  /** columns never sent to a device nor taken from one (derived on the server, or private) */
  hidden?: string[]
  /** another unique key besides the primary key: a second row for it replaces or loses to the first */
  unique?: PgColumn[]
  /** columns pointing at other records; a pointer the user may not see is cleared, or the row refused if required */
  refs?: { column: string; kind: RefKind; required?: boolean }[]
  /** never created or deleted by a device (the account itself) */
  updateOnly?: boolean
  /** written by a function of its own in service.ts (validation and derived columns of the screens) */
  custom?: boolean
}

const u = (table: { userId: PgColumn; id: PgColumn }) => ({ owner: table.userId, key: table.id, pk: [table.id] })

/** In the order a push applies them: whatever a record points at comes before it. */
export const SPECS: TableSpec[] = [
  {
    name: 'users', table: users, owner: users.id, key: users.id, pk: [users.id], updateOnly: true,
    writable: ['displayName', 'locale', 'unitSystem', 'energyUnit', 'theme', 'settings'],
    hidden: ['email', 'passwordHash', 'role'],
  },
  // before own foods: an imported food is checked against its import
  { name: 'user_imports', table: userImports, ...u(userImports) },
  { name: 'foods', table: foods, owner: foods.createdBy, key: foods.id, pk: [foods.id], owned: eq(foods.source, 'user'), hidden: ['searchText'], custom: true },
  { name: 'supplements', table: supplements, owner: supplements.ownerId, key: supplements.id, pk: [supplements.id], owned: isNotNull(supplements.ownerId), hidden: ['searchText'], custom: true },
  { name: 'recipes', table: recipes, ...u(recipes), custom: true },
  { name: 'nutrition_targets', table: nutritionTargets, ...u(nutritionTargets), unique: [nutritionTargets.userId, nutritionTargets.effectiveFrom] },
  { name: 'check_ins', table: checkIns, ...u(checkIns), unique: [checkIns.userId, checkIns.date] },
  {
    name: 'favourite_foods', table: favouriteFoods, owner: favouriteFoods.userId, key: favouriteFoods.foodId, pk: [favouriteFoods.userId, favouriteFoods.foodId],
    refs: [{ column: 'foodId', kind: 'food', required: true }],
  },
  { name: 'user_servings', table: userServings, ...u(userServings), unique: [userServings.userId, userServings.foodId, userServings.label], refs: [{ column: 'foodId', kind: 'food', required: true }] },
  { name: 'recent_searches', table: recentSearches, ...u(recentSearches), unique: [recentSearches.userId, recentSearches.query] },
  // before diary entries: an entry remembers the saved meal it was logged from
  { name: 'saved_meals', table: savedMeals, ...u(savedMeals), custom: true },
  {
    name: 'diary_entries', table: diaryEntries, ...u(diaryEntries),
    refs: [{ column: 'foodId', kind: 'food' }, { column: 'recipeId', kind: 'recipe' }, { column: 'importId', kind: 'import' }, { column: 'savedMealId', kind: 'saved_meal' }],
  },
  { name: 'user_supplements', table: userSupplements, ...u(userSupplements), unique: [userSupplements.userId, userSupplements.supplementId], refs: [{ column: 'supplementId', kind: 'supplement', required: true }] },
  { name: 'supplement_intakes', table: supplementIntakes, ...u(supplementIntakes), refs: [{ column: 'supplementId', kind: 'supplement' }] },
  { name: 'body_weights', table: bodyWeights, ...u(bodyWeights), unique: [bodyWeights.userId, bodyWeights.date], refs: [{ column: 'importId', kind: 'import' }] },
  { name: 'day_notes', table: dayNotes, owner: dayNotes.userId, key: dayNotes.date, pk: [dayNotes.userId, dayNotes.date] },
  { name: 'body_measurements', table: bodyMeasurements, ...u(bodyMeasurements), unique: [bodyMeasurements.userId, bodyMeasurements.date, bodyMeasurements.kind] },
]

export const SPEC = Object.fromEntries(SPECS.map((s) => [s.name, s])) as Record<SyncTable, TableSpec>

/** property name -> column, for a table */
export const columnsOf = (t: PgTable) => getTableColumns(t) as Record<string, PgColumn>

const propOf = (t: PgTable, c: PgColumn) => Object.entries(columnsOf(t)).find(([, col]) => col === c)![0]
export const keyProp = (s: TableSpec) => propOf(s.table, s.key)
export const ownerProp = (s: TableSpec) => propOf(s.table, s.owner)

/** The columns a device may write for this table (property names). */
export function writableProps(s: TableSpec): string[] {
  if (s.writable) return s.writable
  const skip = new Set([keyProp(s), ownerProp(s), 'updatedAt', ...(s.hidden ?? [])])
  return Object.keys(columnsOf(s.table)).filter((p) => !skip.has(p))
}

/** A zod type for one column, from its database type: what a device sends must fit the column. */
export function columnSchema(c: PgColumn): z.ZodType {
  let t: z.ZodType
  const enums = (c as unknown as { enumValues?: string[] }).enumValues
  if (enums?.length) t = z.enum(enums as [string, ...string[]])
  else if (c.columnType === 'PgUUID') t = z.uuid()
  else if (c.columnType === 'PgDateString' || c.columnType === 'PgDate') t = z.iso.date()
  else if (c.dataType === 'string') t = z.string().max(20_000)
  else if (c.columnType === 'PgInteger' || c.columnType === 'PgSerial') t = z.number().int().min(-2_147_483_648).max(2_147_483_647)
  else if (c.dataType === 'number') t = z.number().finite()
  else if (c.dataType === 'boolean') t = z.boolean()
  else if (c.dataType === 'date') t = z.iso.datetime({ offset: true }).transform((v) => new Date(v))
  else if (c.dataType === 'json') t = z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())])
  else throw new Error(`sync: no schema for column ${c.name} (${c.columnType})`)
  if (!c.notNull) t = t.nullable()
  if (c.hasDefault || !c.notNull) t = t.optional()
  return t
}

const rowSchemas = new WeakMap<PgTable, z.ZodType<Record<string, unknown>>>()
/** What a device may send as a row of this table; anything else in it is dropped. */
export function rowSchema(s: TableSpec): z.ZodType<Record<string, unknown>> {
  let r = rowSchemas.get(s.table)
  if (!r) {
    const cols = columnsOf(s.table)
    r = z.object(Object.fromEntries(writableProps(s).map((p) => [p, columnSchema(cols[p])]))) as unknown as z.ZodType<Record<string, unknown>>
    rowSchemas.set(s.table, r)
  }
  return r
}

/** A row as a device receives it: without what is hidden. */
export function publicRow(s: TableSpec, row: Record<string, unknown>): Record<string, unknown> {
  if (!s.hidden?.length) return row
  const out = { ...row }
  for (const h of s.hidden) delete out[h]
  return out
}
