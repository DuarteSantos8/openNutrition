// Two devices pushing the same records in opposite order at the same time, on a real Postgres
// (PGlite has one connection, so nothing there runs concurrently). Runs only when
// SYNC_TEST_DATABASE_URL points at an empty, throwaway database, e.g.
//   docker run -d --name on-sync-test -e POSTGRES_PASSWORD=x -p 127.0.0.1:55432:5432 postgres:17-alpine
//   SYNC_TEST_DATABASE_URL=postgres://postgres:x@127.0.0.1:55432/postgres npx vitest run tests/integration/sync-concurrency.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb } from '@/db'
import { users } from '@/db/schema'
import { DEFAULT_SETTINGS } from '@/modules/account/service'
import { push } from '@/modules/sync/service'
import type { User } from '@/server/session'

const url = process.env.SYNC_TEST_DATABASE_URL
let h: Awaited<ReturnType<typeof createDb>>
let me: User

beforeAll(async () => {
  if (!url) return
  h = await createDb(url, { migrate: true })
  ;[me] = (await h.db.insert(users).values({ email: `race-${crypto.randomUUID()}@example.invalid`, displayName: 'Race', settings: { ...DEFAULT_SETTINGS } }).returning()) as unknown as User[]
}, 120_000)
afterAll(() => h?.close())

describe.skipIf(!url)('push under concurrency (real Postgres)', () => {
  it('opposite orders of the same records neither deadlock nor refuse anything', async () => {
    const weight = (key: string, date: string, kg: number, at: Date) => ({ table: 'body_weights' as const, key, updatedAt: at.toISOString(), row: { date, weightKg: kg, note: null, source: 'manual', createdAt: at.toISOString() } })
    const failures: unknown[] = []
    let refused = 0
    for (let i = 0; i < 40; i++) {
      const a = crypto.randomUUID()
      const b = crypto.randomUUID()
      const day = (n: number) => `2025-${String((i % 12) + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`
      const t = new Date(Date.now() - 60_000)
      const one = [weight(a, day(1), 60, t), weight(b, day(2), 61, t)]
      const two = [weight(b, day(2), 62, new Date(t.getTime() + 1000)), weight(a, day(1), 63, new Date(t.getTime() + 1000))]
      const results = await Promise.allSettled([push(h.db, me, { changes: one }), push(h.db, me, { changes: two })])
      for (const r of results) {
        if (r.status === 'rejected') failures.push(r.reason)
        else refused += r.value.rejected.filter((x) => x.reason === 'invalid').length
      }
    }
    expect(failures).toEqual([])
    expect(refused).toBe(0)
  }, 120_000)
})
