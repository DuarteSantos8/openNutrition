import { sql } from 'drizzle-orm'
import type { Db } from '@/db'

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

export const LOCK_KEY = 0x4f4e5355

/** Serialize transactions that read, merge, and write supplement translations. */
export async function lockTranslationWrites(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_KEY})`)
}
