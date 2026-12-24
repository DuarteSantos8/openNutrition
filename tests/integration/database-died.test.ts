// Postgres inside the app can die: storage that refuses a checkpoint, or a crash of its own (out of memory). PGlite
// itself then answers every question with nothing, and no error. See local/shims/pg.ts.
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { LivePGlite } from '../../local/shims/pg'
import { mend, SafeFs } from '../../local/shims/poolFs'
import { Phone, random, SyncHandle } from '../helpers/crash-opfs'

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
    return { db }
  }
  const { db } = await open()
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
  // what the app does with it: its files and its memory are free again
  await db.close()
  expect((db as unknown as { mod?: unknown }).mod).toBeUndefined()
  const next = await open()
  expect((await next.db.query('select count(*)::int as n from meals')).rows).toEqual([{ n: 2000 }])
  await next.db.query("insert into meals values (2001, 'x')")
  await next.db.close()
}, 60_000)

const plain = (phone: Phone) => async () => {
  if (phone.dirs.has('db')) await mend(await phone.dir().getDirectoryHandle('db'))
  const db = new LivePGlite({ fs: new SafeFs('db', { initialPoolSize: 1250, maintainedPoolSize: 150 }) })
  await db.waitReady
  return db
}

it('a phone with no room for new files: goes on with the ones it has, and opens again', async () => {
  const phone = new Phone(random(1))
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => phone.dir() } })
  // PGlite leaves these refusals unhandled; in the app that is a line in the console
  const listeners = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  const odd: unknown[] = []
  process.on('unhandledRejection', (e) => void ((e as Error).name === 'QuotaExceededError' || odd.push(e)))
  onTestFinished(() => {
    process.removeAllListeners('unhandledRejection')
    for (const l of listeners) process.on('unhandledRejection', l)
  })
  const open = plain(phone)
  const db = await open()
  phone.refuses.files = true
  for (let i = 0; i < 40; i++) await db.exec(`create table t${i} (id int primary key, note text); insert into t${i} values (1, 'x')`)
  await db.close()
  const again = await open()
  expect((await again.query('select id from t39')).rows).toEqual([{ id: 1 }])
  await again.close()
  expect(odd).toEqual([])
}, 90_000)

it('a list of files that cannot be flushed does not lock the database', async () => {
  const phone = new Phone(random(1))
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => phone.dir() } })
  vi.stubGlobal('FileSystemSyncAccessHandle', SyncHandle)
  const open = plain(phone)
  const db = await open()
  await db.exec('create table meals (id int); insert into meals values (1)')
  phone.refuses.flush = true
  await db.close().catch(() => {})
  phone.refuses.flush = false
  expect([...phone.files.values()].filter((f) => f.open)).toEqual([])
  const again = await open()
  expect((await again.query('select id from meals')).rows).toEqual([{ id: 1 }])
  await again.close()
}, 60_000)
