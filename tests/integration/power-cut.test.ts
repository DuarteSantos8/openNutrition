// The on-phone database on a phone that goes off in the middle of writing, again and again (real Postgres,
// pretend storage): it opens every time, and everything the app said was saved is there. PGlite's own
// storage fails this at the first power cut. POWER_CUTS=<how many> POWER_FROM=<seed> for a longer run.
import { afterEach, expect, it, vi } from 'vitest'
import { LivePGlite } from '../../local/shims/pg'
import { mend, SafeFs } from '../../local/shims/poolFs'
import { Phone, random } from '../helpers/crash-opfs'

const from = Number(process.env.POWER_FROM ?? 1)
const runs = Number(process.env.POWER_CUTS ?? 2)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each(Array.from({ length: runs }, (_, i) => from + i))('three power cuts, seed %i', async (seed) => {
  const rand = random(seed)
  const phone = new Phone(rand)
  let passed = 0
  const real = Date.now
  vi.spyOn(Date, 'now').mockImplementation(() => real() + passed)
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => phone.dir() } })
  let fs!: SafeFs
  const start = async () => {
    if (phone.dirs.has('db')) await mend(await phone.dir().getDirectoryHandle('db'))
    fs = new SafeFs('db', { initialPoolSize: 1250, maintainedPoolSize: 150 })
    const db = new LivePGlite({ fs, debug: (process.env.DBG ? 1 : 0) as 0 })
    await db.waitReady
    return db
  }

  let db = await start()
  await db.exec('create table meals (id int primary key, kcal int, note text); create index on meals (kcal)')
  // the very first minutes of a new database are not promised: all its files are new
  passed += 180_000
  const saved = new Map<number, number | null>()
  let id = 0
  for (let round = 0; round < 3; round++) {
    phone.dieAfter(20 + Math.floor(rand() * 400))
    // the one thing that was under way when the phone went off may be there or not
    let open: number | null = null
    while (!phone.off) {
      const what = rand()
      // the list of files is written anew once a minute; here a minute can be over any time
      if (rand() < 0.15) fs.lastCheckpoint = 0
      if (rand() < 0.3) passed += Math.floor(rand() * 30_000)
      const old = [...saved].filter(([, kcal]) => kcal !== null)
      open = null
      if (what < 0.7 || !old.length) {
        open = ++id
        const meal = [id, 'x'.repeat(Math.floor(rand() * 3000))]
        // most of what the app saves is several statements
        if (rand() < 0.5) await db.query('insert into meals values ($1, $1, $2)', meal)
        else
          await db.transaction(async (tx) => {
            await tx.query('insert into meals values ($1, 0, $2)', meal)
            await tx.query('update meals set kcal = id where id = $1', [id])
          })
        if (!phone.off) saved.set(id, id)
      } else if (what < 0.9) {
        const [meal, kcal] = old[Math.floor(rand() * old.length)]
        open = meal
        await db.query(what < 0.8 ? 'update meals set kcal = kcal + 1000000 where id = $1' : 'delete from meals where id = $1', [meal])
        if (!phone.off) saved.set(meal, what < 0.8 ? kcal! + 1000000 : null)
      } else if (what < 0.96) await db.exec('checkpoint')
      else await db.exec(`create table if not exists t${id} (a int); insert into t${id} values (1)`)
    }
    phone.restart()
    await db.close().catch(() => {})
    db = await start()
    const there = new Map((await db.query<{ id: number; kcal: number }>('select id, kcal from meals')).rows.map((r) => [r.id, r.kcal]))
    for (const [meal, kcal] of saved) if (meal !== open) expect(there.get(meal) ?? null, `meal ${meal}, cut ${round + 1}`).toBe(kcal)
    if (open !== null) saved.set(open, there.get(open) ?? null)
    for (const meal of there.keys()) expect(saved.has(meal), `meal ${meal} from nowhere`).toBe(true)
    const [, viaIndex] = await db.exec('set enable_seqscan = off; select count(*)::int as n from meals where kcal > 0; reset enable_seqscan')
    expect(viaIndex.rows[0].n).toBe(there.size)
  }
  await db.close()
}, 120_000)

it.each(['a single statement', 'several statements in one go'])('%s, answered, and off it goes', async (how) => {
  // a phone that keeps nothing it was not told to make safe
  const phone = new Phone(() => 0.1)
  let passed = 0
  const real = Date.now
  vi.spyOn(Date, 'now').mockImplementation(() => real() + passed)
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => phone.dir() } })
  const start = async () => {
    if (phone.dirs.has('db')) await mend(await phone.dir().getDirectoryHandle('db'))
    const db = new LivePGlite({ fs: new SafeFs('db', { initialPoolSize: 1250, maintainedPoolSize: 150 }) })
    await db.waitReady
    return db
  }
  const db = await start()
  await db.exec('create table meals (id int primary key)')
  passed += 180_000
  await db.query('insert into meals values (1)')
  if (how === 'a single statement') await db.query('insert into meals values (2)')
  else await db.transaction((tx) => tx.query('insert into meals values (2)'))
  phone.restart()
  await db.close().catch(() => {})
  const again = await start()
  expect((await again.query('select id from meals order by id')).rows).toEqual([{ id: 1 }, { id: 2 }])
  await again.close()
}, 60_000)
