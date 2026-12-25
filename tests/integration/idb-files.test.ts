import { IdbFs, PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QuickIdbFs } from '../../local/shims/idbFs'
import { LivePGlite } from '../../local/shims/pg'

// IndexedDB as far as the database's files need it. A transaction is there completely or not at all.
type Files = Map<string, { timestamp: Date; mode: number; contents?: Uint8Array }>
let disk: Files = new Map()
/** What the disk looked like after every transaction: the moments a phone can go off. */
let moments: Files[] = []
let cost = { listed: 0, puts: 0 }
/** No room for a file larger than this: IndexedDB fails that one request, and only aborts all of it when nobody prevents that. */
let room = Infinity

function fakeIndexedDB() {
  let exists = disk.size > 0
  const later = (f: () => void) => setTimeout(f, 0)
  const transaction = (_: string[], mode: string) => {
    const next: Files = new Map(disk)
    let open = 0
    let dead = false
    const tx = { error: null as unknown, oncomplete: null as null | (() => void), onabort: null as null | ((e: unknown) => void), onerror: null as unknown, abort: () => {} }
    const event = { preventDefault() {}, target: { error: null as unknown } }
    const fail = (e: unknown) => {
      if (dead) return
      dead = true
      tx.error = event.target.error = e
      tx.onabort?.(event)
    }
    tx.abort = () => fail(new Error('aborted'))
    const finish = () =>
      later(() => {
        if (open || dead) return
        dead = true
        if (mode === 'readwrite') {
          disk = next
          moments.push(next)
        }
        tx.oncomplete?.()
      })
    const ask = (work: () => unknown) => {
      const req = { result: undefined as unknown, onsuccess: null as null | ((e: unknown) => void), onerror: null }
      open++
      req.result = work()
      later(() => {
        open--
        if (dead) return
        req.onsuccess?.({ target: req })
        finish()
      })
      return req
    }
    const store = {
      indexNames: { contains: () => true },
      get: (k: string) => ask(() => structuredClone(next.get(k))),
      put: (v: never, k: string) => {
        cost.puts++
        const copy = structuredClone(v) as { contents?: Uint8Array }
        if ((copy.contents?.byteLength ?? 0) <= room) return ask(() => next.set(k, copy as never))
        const req = { onsuccess: null, onerror: null as null | ((e: unknown) => void), error: new DOMException('no room', 'QuotaExceededError') }
        open++
        later(() => {
          open--
          let prevented = false
          const e = { target: req, preventDefault: () => (prevented = true) }
          req.onerror?.(e)
          ;(tx.onerror as null | ((e: unknown) => void))?.(e)
          if (prevented) finish()
          else fail(req.error)
        })
        return req
      },
      delete: (k: string) => ask(() => next.delete(k)),
      index: () => ({
        openKeyCursor: () => {
          cost.listed++
          const all = [...disk]
          let i = 0
          const cursor = { get primaryKey() { return all[i][0] }, get key() { return all[i][1].timestamp }, continue: () => (i++, later(step)) }
          const req = { result: null as unknown, onsuccess: null as null | ((e: unknown) => void) }
          const step = () => {
            req.result = i < all.length ? cursor : null
            req.onsuccess?.({ target: req })
          }
          later(step)
          return req
        },
      }),
    }
    finish()
    return Object.assign(tx, { objectStore: () => store })
  }
  return {
    open: () => {
      const db = { transaction, close() {}, objectStoreNames: { contains: () => exists }, createObjectStore: () => ({ indexNames: { contains: () => false }, createIndex() {} }) }
      const req = { result: db, onupgradeneeded: null as null | ((e: unknown) => void), onsuccess: null as null | (() => void), onerror: null }
      later(() => {
        if (!exists) req.onupgradeneeded?.({ target: { result: db, transaction: { objectStore: () => ({ indexNames: { contains: () => true } }) } } })
        exists = true
        req.onsuccess?.()
      })
      return req
    },
  }
}

const start = async (Fs: typeof IdbFs = QuickIdbFs, on: Files = disk) => {
  disk = on
  vi.stubGlobal('indexedDB', fakeIndexedDB())
  const pg = new LivePGlite({ fs: new Fs('diary') })
  await pg.waitReady
  return pg
}
const eaten = async (pg: PGlite) => (await pg.query<{ n: number }>('select n from eaten order by n')).rows.map((r) => r.n)

beforeEach(() => {
  disk = new Map()
  moments = []
  room = Infinity
})
afterEach(() => vi.unstubAllGlobals())

describe('the diary in IndexedDB', () => {
  it('reading costs nothing, saving takes only what changed, and all of it is there after every possible stop', async () => {
    let pg = await start()
    await pg.exec('create table eaten (n int primary key, what text)')
    await eaten(pg)
    cost = { listed: 0, puts: 0 }
    for (let i = 0; i < 5; i++) await eaten(pg)
    expect(cost).toEqual({ listed: 0, puts: 0 })

    moments = []
    const sure: [number, number][] = []
    for (let n = 1; n <= 12; n++) {
      if (n % 3) await pg.query('insert into eaten values ($1, $2)', [n, 'bread'])
      else await pg.transaction(async (tx) => void (await tx.query('insert into eaten values ($1, $2)', [n, 'x'.repeat(9000)])))
      if (n === 6) await pg.exec('checkpoint')
      if (n === 8) await pg.exec('create table later (n int); drop table later')
      sure.push([n, moments.length])
    }
    expect(cost.listed).toBe(0)
    expect(cost.puts).toBeLessThan(150)
    const all = [...moments] // opening them below adds more
    await pg.close()
    // the phone goes off after any of these: what was answered as saved by then is there, and nothing is there in part
    for (let m = 1; m <= all.length; m++) {
      const there = await eaten((pg = await start(QuickIdbFs, all[m - 1])))
      expect(there).toEqual(there.map((_, i) => i + 1))
      expect(there.length).toBeGreaterThanOrEqual(sure.filter(([, at]) => at <= m).length)
      await pg.close()
    }
  }, 120_000)

  it('is the same store for an app without this: it opens it and writes on, and back again', async () => {
    let pg = await start(IdbFs)
    await pg.exec('create table eaten (n int); insert into eaten values (1)')
    await pg.close()
    pg = await start(QuickIdbFs)
    await pg.exec('insert into eaten values (2)')
    await pg.close()
    pg = await start(IdbFs)
    expect(await eaten(pg)).toEqual([1, 2])
    await pg.exec('insert into eaten values (3)')
    await pg.close()
    pg = await start(QuickIdbFs)
    expect(await eaten(pg)).toEqual([1, 2, 3])
    await pg.close()
  }, 60_000)

  it('without room it says so, and saves everything once there is room again', async () => {
    let pg = await start()
    await pg.exec('create table eaten (n int)')
    room = 0
    await expect(pg.query('insert into eaten values (1)')).rejects.toThrow('no room')
    room = Infinity
    await pg.query('insert into eaten values (2)')
    const left = disk
    await pg.close()
    pg = await start(QuickIdbFs, left)
    expect(await eaten(pg)).toEqual([1, 2])
    await pg.close()
  }, 60_000)

  it('when only the large files find no room nothing is saved at all, never a part of it', async () => {
    let pg = await start()
    await pg.exec('create table eaten (n int); insert into eaten values (1); checkpoint')
    const good = disk
    room = 10_000_000
    await expect(pg.exec('insert into eaten values (2); checkpoint')).rejects.toThrow('no room')
    // the answer can come before the rest is written
    await new Promise((ok) => setTimeout(ok, 50))
    expect(disk).toBe(good)
    room = Infinity
    await pg.close().catch(() => {})
    pg = await start(QuickIdbFs, good)
    expect(await eaten(pg)).toEqual([1])
    await pg.close()
  }, 60_000)

  it('a transaction that cannot begin for lack of room leaves none open behind it', async () => {
    let pg = await start()
    await pg.exec('create table eaten (n int)')
    room = 10_000_000
    await expect(pg.query('insert into eaten values (1)')).rejects.toThrow('no room')
    await expect(pg.transaction(async (tx) => void (await tx.query('insert into eaten values (2)')))).rejects.toThrow('no room')
    expect(pg.isInTransaction()).toBe(false)
    room = Infinity
    await pg.query('insert into eaten values (3)')
    const off = disk
    await pg.close()
    pg = await start(QuickIdbFs, off)
    expect(await eaten(pg)).toEqual([1, 3])
    await pg.close()
  }, 60_000)

  it('a file that was only cut short is saved too', async () => {
    const pg = await start()
    const { FS } = pg.Module
    FS.writeFile('/pglite/diary/long', 'x'.repeat(100))
    await pg.syncToFs()
    FS.truncate('/pglite/diary/long', 5)
    await pg.syncToFs()
    expect(disk.get('/pglite/diary/long')?.contents?.length).toBe(5)
    await pg.close()
  }, 60_000)

  it('whoever saves while another one waits is only answered when it is on the disk', async () => {
    const pg = await start()
    const { FS } = pg.Module
    const write = (name: string) => FS.writeFile(`/pglite/diary/${name}`, name)
    write('first')
    const first = pg.syncToFs()
    await new Promise((ok) => setImmediate(ok))
    write('second')
    const second = pg.syncToFs()
    write('third')
    await pg.syncToFs()
    expect([...disk.keys()].filter((k) => /first|second|third/.test(k)).sort()).toEqual(['/pglite/diary/first', '/pglite/diary/second', '/pglite/diary/third'])
    await Promise.all([first, second])
    await pg.close()
  }, 60_000)
})
