// What only a real PostgreSQL with several connections shows: repeats that overlap, and a server that stops in the
// middle of a write. Skipped without one: TEST_PG_URL=postgres://postgres@127.0.0.1:5432 npx vitest run <this file>
import { and, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, setDbForTests } from '@/db'
import { diaryEntries, idempotencyKeys } from '@/db/schema'
import { call, freshDb, signUp } from '../helpers'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { POST as copy } from '@/app/api/v1/diary/copy/route'

describe.skipIf(!process.env.TEST_PG_URL)('repeats on PostgreSQL', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  let me: Awaited<ReturnType<typeof signUp>>
  beforeAll(async () => {
    h = await freshDb()
    me = await signUp('pg')
  }, 60_000)
  afterAll(() => h.close())

  const names = async (date: string) =>
    (await h.db.select().from(diaryEntries).where(and(eq(diaryEntries.userId, me.id), eq(diaryEntries.date, date)))).map((e) => (e.snapshot as { name: string }).name).sort()
  const log = (key: string, date: string, name = key) =>
    call(add, 'POST', '/x', { cookie: me.cookie, headers: { 'idempotency-key': key }, body: { date, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name, nutrients: { energy: 100 } } } })
  it('twenty at once with one key are one entry', async () => {
    const all = await Promise.all(Array.from({ length: 20 }, () => log('same', '2026-04-01')))
    expect(all.filter((r) => r.status === 201 && !r.headers.get('idempotent-replay')).length).toBe(1)
    expect(all.every((r) => r.status === 201 || r.json.error.code === 'in_progress')).toBe(true)
    expect(await names('2026-04-01')).toEqual(['same'])
  })

  it('twenty that take over one left behind are one entry', async () => {
    await h.db.insert(idempotencyKeys).values({ userId: me.id, key: 'POST /x left', status: 0, response: null, createdAt: new Date(Date.now() - 180_000) })
    await Promise.all(Array.from({ length: 20 }, () => log('left', '2026-04-02')))
    expect(await names('2026-04-02')).toEqual(['left'])
  })

  it('forty different ones at once, more than there are connections, all arrive', async () => {
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => log(`n${i}`, '2026-04-03')))
    expect(all.map((r) => r.status)).toEqual(Array(40).fill(201))
    expect((await names('2026-04-03')).length).toBe(40)
  })

  it('the server stops in the middle of saving, again and again: each entry and each copy once', async () => {
    const postgres = (await import('postgres')).default
    const [{ db: name }] = (await h.db.execute(sql`select current_database() as db`)) as unknown as { db: string }[]
    const admin = postgres(`${process.env.TEST_PG_URL}/postgres`, { max: 1 })
    const want = Array.from({ length: 30 }, (_, i) => `c${String(i).padStart(2, '0')}`)
    const days = Array.from({ length: 10 }, (_, i) => `2026-05-${String(i + 5).padStart(2, '0')}`)
    const copyTo = (toDate: string) => call(copy, 'POST', '/y', { cookie: me.cookie, headers: { 'idempotency-key': toDate }, body: { fromDate: '2026-04-04', toDate } })
    let cutShort = 0
    /** Everything at once, cut off after a moment; then a new server gets what was not confirmed, until all is. */
    async function through(items: string[], send: (x: string) => ReturnType<typeof log>) {
      let left = items
      for (let round = 0; left.length; round++) {
        if (round > 300) throw new Error('never saved')
        const server = await createDb(`${process.env.TEST_PG_URL}/${name}`)
        setDbForTests(server)
        const saved = new Set<string>()
        const all = Promise.all(left.slice(0, 5).map((x) => send(x).then((r) => r.status === 201 && saved.add(x), () => null)))
        await Promise.race([all, new Promise((r) => setTimeout(r, 5 + ((round * 17) % 260)))])
        await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
        if (saved.size < Math.min(5, left.length)) cutShort++
        await Promise.race([all, new Promise((r) => setTimeout(r, 100))])
        left = left.filter((x) => !saved.has(x))
        // two minutes later
        const next = await createDb(`${process.env.TEST_PG_URL}/${name}`)
        await next.db.update(idempotencyKeys).set({ createdAt: new Date(Date.now() - 180_000) }).where(eq(idempotencyKeys.status, 0))
        await next.close()
      }
    }
    await through(want, (x) => log(x, '2026-04-04'))
    await through(days, copyTo)
    expect(cutShort).toBeGreaterThan(3)
    const fresh = await createDb(`${process.env.TEST_PG_URL}/${name}`)
    setDbForTests(fresh)
    h = { db: fresh.db, close: async () => { setDbForTests(undefined); await fresh.close() } }
    await admin.end()
    expect(await names('2026-04-04')).toEqual(want)
    for (const d of days) expect(await names(d)).toEqual(want)
  }, 120_000)
})
