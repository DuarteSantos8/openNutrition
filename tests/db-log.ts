// The test database seen through a second drizzle instance that records every query it sends: for
// tests that check a lock is taken before a read, where PGlite (one transaction at a time) cannot
// show the race itself.
import type { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import type { Db } from '@/db'
import * as schema from '@/db/schema'

export function loggedDb(db: Db): { db: Db; seen: string[] } {
  const seen: string[] = []
  const client = (db as unknown as { $client: PGlite }).$client
  return { db: drizzle(client, { schema, logger: { logQuery: (q) => seen.push(q) } }) as unknown as Db, seen }
}
