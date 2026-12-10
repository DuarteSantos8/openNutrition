// Import a generic CSV food table (regional food databases, local tables, etc.).
//
//   npm run import:csv -- ./imports/foods.csv [--prefix=ifct] [--attribution="IFCT 2017"] [--license="CC-BY-4.0"] [--language=en]
//
// Safe to rerun: records are upserted by (source, source_id).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { mapCsvHeader, normalizeCsvRow, parseCsv } from '../../src/modules/sources/csv'
import { args, FoodBatcher, finishRun, openDb, startRun } from './lib'

const { positional, flags } = args()
const file = positional[0]
const rawArgs = process.argv.slice(2)
if (!file || rawArgs.includes('--prefix')) {
  console.error('usage: npm run import:csv -- <foods.csv> [--prefix=name] [--attribution="Label"] [--license="SPDX"] [--language=en]')
  process.exit(1)
}
const prefix = flags.prefix
if (prefix !== undefined && (prefix === '' || prefix.includes(':'))) {
  console.error('error: --prefix must be non-empty and cannot contain ":"')
  process.exit(1)
}

const rows = parseCsv(await readFile(file, 'utf8'))
if (rows.length < 2) {
  console.error('CSV file must contain a header row and at least one data row')
  process.exit(1)
}

const map = mapCsvHeader(rows[0])
const seenIds = new Set<string>()
const normalized = []
for (let i = 1; i < rows.length; i++) {
  const food = normalizeCsvRow(rows[i], map, i, {
    prefix: prefix ?? null,
    attribution: flags.attribution ?? null,
    license: flags.license ?? null,
    language: flags.language ?? null,
  })
  if (food) {
    if (!prefix && food.sourceId.includes(':')) {
      throw new Error(`Unprefixed CSV source_id "${food.sourceId}" at row ${i} cannot contain ":"; pass --prefix`)
    }
    if (seenIds.has(food.sourceId)) {
      throw new Error(`Duplicate CSV source_id "${food.sourceId}" at row ${i}`)
    }
    seenIds.add(food.sourceId)
  }
  normalized.push(food)
}

const { db, close } = await openDb()
const runId = await startRun(db, 'csv', path.basename(file), null)
const batch = new FoodBatcher(db, runId)
try {
  for (const food of normalized) await batch.add(food)
  await batch.flush()
  await finishRun(db, runId, batch.stats)
  console.log(`\nCSV import done: ${JSON.stringify(batch.stats)}`)
} catch (e) {
  await finishRun(db, runId, batch.stats, (e as Error).message)
  throw e
} finally {
  await close()
}
