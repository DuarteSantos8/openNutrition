// Import a custom SQLite food database (`foods`, `foodnames_v2`, `foodmeasuretoweightmaps`).
//
//   npm run import:sqlite -- ./imports/foods.sqlite [--prefix=db1] [--attribution="Custom DB"]
//
// Requires Node >= 22.13 (uses built-in node:sqlite). Safe to rerun: records are upserted
// by (source, source_id).
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  normalizeSqliteFood,
  type SqliteFoodRow,
  type SqliteMeasureRow,
  type SqliteNameRow,
} from '../../src/modules/sources/sqlite'
import { args, FoodBatcher, finishRun, openDb, startRun } from './lib'

const { positional, flags } = args()
const file = positional[0]
if (!file) {
  console.error('usage: npm run import:sqlite -- <database.sqlite> [--prefix=name] [--attribution="Label"]')
  process.exit(1)
}

const sqlite = new DatabaseSync(file, { readOnly: true })
const hasVersion = sqlite
  .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'food_db_version'")
  .get()
const versionRow = hasVersion
  ? (sqlite.prepare('SELECT current_version FROM food_db_version LIMIT 1').get() as
      | { current_version?: number }
      | undefined)
  : undefined
const version = versionRow?.current_version != null ? String(versionRow.current_version) : null

const namesByFood = new Map<number, SqliteNameRow[]>()
for (const row of sqlite
  .prepare('SELECT food_id, food_name, canonical_food_name FROM foodnames_v2 ORDER BY _id ASC')
  .iterate() as Iterable<SqliteNameRow & { food_id: number | null }>) {
  if (row.food_id == null) continue
  let list = namesByFood.get(row.food_id)
  if (!list) {
    list = []
    namesByFood.set(row.food_id, list)
  }
  list.push({ food_name: row.food_name, canonical_food_name: row.canonical_food_name })
}

const measuresByFood = new Map<number, SqliteMeasureRow[]>()
for (const row of sqlite
  .prepare('SELECT _id, food_id, measure_name, measure_weight, measure_rank FROM foodmeasuretoweightmaps ORDER BY measure_rank ASC, _id ASC')
  .iterate() as Iterable<SqliteMeasureRow & { food_id: number }>) {
  let list = measuresByFood.get(row.food_id)
  if (!list) {
    list = []
    measuresByFood.set(row.food_id, list)
  }
  list.push({
    _id: row._id,
    measure_name: row.measure_name,
    measure_weight: row.measure_weight,
    measure_rank: row.measure_rank,
  })
}

const { db, close } = await openDb()
const runId = await startRun(db, 'sqlite', path.basename(file), version)
const batch = new FoodBatcher(db, runId)
try {
  const stmt = sqlite.prepare('SELECT _id, food_category, calories, protein, fats, carbs, fibre FROM foods')
  for (const row of stmt.iterate() as Iterable<SqliteFoodRow>) {
    await batch.add(
      normalizeSqliteFood(row, namesByFood.get(row._id) ?? [], measuresByFood.get(row._id) ?? [], {
        version,
        prefix: flags.prefix ?? null,
        attribution: flags.attribution ?? null,
      }),
    )
  }
  await batch.flush()
  await finishRun(db, runId, batch.stats)
  console.log(`\nCustom SQLite import done: ${JSON.stringify(batch.stats)}`)
} catch (e) {
  await finishRun(db, runId, batch.stats, (e as Error).message)
  throw e
} finally {
  sqlite.close()
  await close()
}
