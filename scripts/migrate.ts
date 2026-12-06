// Brings $DATABASE_URL up to db/changelog. Safe to run repeatedly.
//
// postgres:// and mysql:// run real Liquibase (`liquibase update`: the binary on PATH, as in the
// tools image, or the Docker image). pglite:, and any URL with MIGRATE_RUNNER=ts, use the
// TypeScript runner on the SQL Liquibase generated into db/generated/ (no Java needed).
// A database drizzle's migrator made is first finished to drizzle's last migration (0017).
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { createDb } from '../src/db'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}

if (url.startsWith('pglite:') || process.env.MIGRATE_RUNNER === 'ts') {
  const h = await createDb(url, { migrate: true })
  await h.close()
} else {
  // the drizzle bridge only concerns Postgres; Liquibase's preconditions then mark the baseline as run
  if (url.startsWith('postgres')) {
    const h = await createDb(url, { migrate: false, finishLegacy: true })
    await h.close()
  }
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'db/liquibase.mjs'), 'update'], { stdio: 'inherit', env: process.env })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
console.log('migrations applied')
