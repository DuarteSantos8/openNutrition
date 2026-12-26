// The database goes away in the middle of saving, again and again: the server has to come back by itself.
// Skipped without a real PostgreSQL: TEST_PG_URL=postgres://postgres@127.0.0.1:5432 npx vitest run <this file>
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { freshDb } from '../helpers'
import { createDb, getDb } from '@/db'

const server = process.env.TEST_PG_URL
let h: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => void (server && (h = await freshDb())), 60_000)
afterAll(async () => void (server && (await h.close())))

it.skipIf(!server)('answers right away after thirty lost connections in the middle of saving', async () => {
  const postgres = (await import('postgres')).default
  const [{ name }] = (await h.db.execute(sql`select current_database() as name`)) as unknown as { name: string }[]
  const admin = postgres(`${server}/postgres`, { max: 1 })
  await h.db.execute(sql`create table cut_test (a int)`)
  let cut = 0
  for (let round = 0; round < 30; round++) {
    const db = await getDb()
    const running = Array.from({ length: 12 }, () =>
      db
        .transaction(async (tx) => {
          for (let k = 0; k < 5; k++) await tx.execute(sql`insert into cut_test values (${round})`)
        })
        .catch(() => null),
    )
    await new Promise((r) => setTimeout(r, 3 + (round % 12)))
    cut += (await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`).length
    await Promise.race([Promise.all(running), new Promise((r) => setTimeout(r, 200))])
    const from = Date.now()
    await Promise.all(Array.from({ length: 10 }, async () => (await getDb()).execute(sql`select pg_sleep(0.05)`).catch(() => null)))
    expect(Date.now() - from).toBeLessThan(3000)
  }
  expect(cut).toBeGreaterThan(60)
  // nothing half saved
  const rows = (await (await getDb()).execute(sql`select a, count(*)::int as n from cut_test group by a`)) as unknown as { n: number }[]
  expect(rows.every((r) => r.n % 5 === 0)).toBe(true)
  await admin.end()
}, 60_000)

it.skipIf(!server)('a server with few connections: some saves are refused, the next ones work', async () => {
  const postgres = (await import('postgres')).default
  const [{ name }] = (await (await getDb()).execute(sql`select current_database() as name`)) as unknown as { name: string }[]
  const admin = postgres(`${server}/${name}`, { max: 1, onnotice: () => {} })
  await admin.unsafe('create table few_test (a int)')
  await admin.unsafe('drop role if exists on_few')
  await admin.unsafe('create role on_few login connection limit 8')
  await admin.unsafe('grant all on few_test to on_few')
  const few = await createDb(`${server!.replace(/\/\/[^@]*@/, '//on_few@')}/${name}`)
  const save = (n: number) => Promise.all(Array.from({ length: n }, () => few.db.transaction((tx) => tx.execute(sql`insert into few_test values (1)`)).then(() => true, () => false)))
  expect(await save(12)).toContain(true)
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 400))
    expect(await save(4)).toEqual([true, true, true, true])
  }
  await few.close()
  await admin.unsafe('drop owned by on_few')
  await admin.unsafe('drop role on_few')
  await admin.end()
}, 60_000)
