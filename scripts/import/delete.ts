// Delete imported catalogue records by source and optional source_id prefix.
//
//   npm run import:delete -- --source=csv --prefix=ifct
//   npm run import:delete -- --source=csv --all
//
// Safe for diary history: diary entries store their own snapshots.
import { and, eq, like, sql, type SQL } from 'drizzle-orm'
import { foods } from '../../src/db/schema'
import { args, openDb } from './lib'

const { flags } = args()
const rawArgs = process.argv.slice(2)
if (rawArgs.includes('--source') || rawArgs.includes('--prefix')) {
  console.error('error: --source and --prefix require an explicit value (--source=<source>, --prefix=<prefix>)')
  process.exit(1)
}
const source = flags.source?.trim()
const prefix = flags.prefix
const all = flags.all === 'true'
const dryRun = flags['dry-run'] === 'true'

if (!source || (prefix === undefined && !all) || prefix === '') {
  console.error('usage: npm run import:delete -- --source=<source> (--prefix=<prefix> | --all) [--dry-run]')
  process.exit(1)
}
if (prefix !== undefined && prefix.includes(':')) {
  console.error('error: --prefix cannot contain ":"')
  process.exit(1)
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&')
}

const conditions: SQL[] = [eq(foods.source, source as never)]
if (prefix !== undefined) conditions.push(like(foods.sourceId, `${escapeLike(prefix)}:%`))
const where = and(...conditions)

const { db, close } = await openDb({ migrate: !dryRun })
try {
  if (dryRun) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(foods)
      .where(where)
    console.log(`Dry run: ${count} record(s) match source=${source}${prefix ? ` prefix=${prefix}` : ''}`)
  } else {
    const deleted = await db.delete(foods).where(where).returning({ id: foods.id })
    console.log(`Deleted ${deleted.length} record(s) from source=${source}${prefix ? ` prefix=${prefix}` : ''}`)
  }
} finally {
  await close()
}
