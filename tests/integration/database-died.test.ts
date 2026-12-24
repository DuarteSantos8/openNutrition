// Postgres inside the app can die: storage that refuses a checkpoint, or a crash of its own (out of memory). PGlite
// itself then answers every question with nothing, and no error. See local/shims/pg.ts.
import { afterEach, expect, it, vi } from 'vitest'
import { LivePGlite } from '../../local/shims/pg'
import { mend, SafeFs } from '../../local/shims/poolFs'
import { Phone, random } from '../helpers/crash-opfs'

afterEach(() => vi.unstubAllGlobals())

const full = () => new DOMException('no space', 'QuotaExceededError')
const crash = () => new WebAssembly.RuntimeError('memory access out of bounds')

it.each([
  ['a full phone at a checkpoint', full, 'checkpoint'],
  ['a crash at a checkpoint', crash, 'checkpoint'],
  ['a crash in the middle of writing', crash, "insert into meals select g, repeat('b', 500) from generate_series(2001, 2300) g"],
])('%s: says so, saves no half of anything, and all is there when opened again', async (_, error, sql) => {
  const phone = new Phone(random(1))
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => phone.dir() } })
  let refuse = false
  const open = async () => {
    if (phone.dirs.has('db')) await mend(await phone.dir().getDirectoryHandle('db'))
    const fs = new SafeFs('db', { initialPoolSize: 1250, maintainedPoolSize: 150 })
    const write = fs.write.bind(fs)
    fs.write = (...a) => {
      if (refuse) throw error()
      return write(...a)
    }
    const db = new LivePGlite({ fs })
    await db.waitReady
    return { db, fs }
  }
  const { db, fs } = await open()
  await db.exec("create table meals (id int primary key, note text); insert into meals select g, repeat('a', 500) from generate_series(1, 2000) g")
  // an ordinary error is not the end
  await expect(db.exec('insert into meals values (1, null)')).rejects.toThrow(/duplicate key/)
  const told = vi.fn()
  db.onDeath = told
  refuse = true
  await expect(db.exec(sql)).rejects.toThrow()
  refuse = false
  await expect(db.query('select count(*) from meals')).rejects.toMatchObject({ name: 'DatabaseDiedError' })
  await expect(db.transaction((tx) => tx.query("insert into meals values (9999, 'x')"))).rejects.toMatchObject({ name: 'DatabaseDiedError' })
  expect(told).toHaveBeenCalledTimes(1)
  await fs.closeFs()
  db.bury()
  const next = await open()
  expect((await next.db.query('select count(*)::int as n from meals')).rows).toEqual([{ n: 2000 }])
  await next.db.query("insert into meals values (2001, 'x')")
  await next.db.close()
}, 60_000)
