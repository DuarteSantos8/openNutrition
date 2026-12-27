// The on-phone database: closing the app, a full disk or storage that does not answer must never cost
// anybody a diary, at the first start, later, or during a restore. PGlite and the web view's storage are
// stand-ins here: `dirs` is what lies on the phone, `die` is the step at which the app is closed.
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Dir { rows: number; diary: boolean; tables: boolean; broken?: boolean; /** so many openings fail, then it is fine */ fails?: number }
const w = vi.hoisted(() => ({
  files: new Map<string, string>(),
  dirs: new Map<string, { rows: number; diary: boolean; tables: boolean; broken?: boolean; fails?: number }>(),
  opened: [] as { name: string; spare: number; packed: boolean }[],
  params: [] as (string[] | undefined)[],
  locked: 0, seed: true, storageDown: false, handleDown: false, lookupDown: false, removeDown: false, full: false,
  step: 0, die: 0, dead: false,
  clients: [] as { onDeath: () => void; died: boolean }[],
}))
/** Every change on the phone is a step; from step `die` on nothing happens any more. */
const step = vi.hoisted(() => () => {
  w.step++
  if (w.die && w.step >= w.die) w.dead = true
  if (w.dead) throw new Error('closed')
})
const named = (name: string, message = name) => Object.assign(new Error(message), { name })

vi.mock('../../local/migrations.gen', () => ({ MIGRATIONS: [] }))
vi.mock('../../local/shims/fs', () => ({
  readFile: async (p: string) => {
    if (w.storageDown) throw new Error('storage does not answer')
    if (!w.files.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return w.files.get(p)!
  },
  writeFile: async (p: string, d: string) => { step(); w.files.set(p, d) },
  rm: async (p: string) => { step(); w.files.delete(p) },
}))
vi.mock('@electric-sql/pglite/opfs-ahp', () => ({ OpfsAhpFS: class { constructor(public name: string, public o: { maintainedPoolSize: number }) {} closeFs = async () => {} } }))
// what it does has its own tests (local-pool-files)
vi.mock('../../local/shims/poolFs', async (real) => ({ ...(await real<object>()), mend: async () => {} }))
// these run on the private file system; IndexedDB has its own tests (idb-files)
vi.mock('@electric-sql/pglite', () => ({
  IdbFs: class {},
  protocol: {},
  PGlite: class {
    static defaultStartParams = ['--single']
    waitReady: Promise<void>
    name = ''
    constructor(o: { fs?: { name: string; o: { maintainedPoolSize: number } }; loadDataDir?: Blob; startParams?: string[] }) {
      w.clients.push(this as never)
      w.params.push(o.startParams)
      if (!o.fs) { this.waitReady = Promise.resolve(); this.name = '(probe)'; return }
      this.name = o.fs.name
      w.opened.push({ name: this.name, spare: o.fs.o.maintainedPoolSize, packed: !!o.loadDataDir })
      this.waitReady = (async () => {
        if (w.locked > 0) { w.locked--; throw named('NoModificationAllowedError') }
        if (!w.dirs.has(this.name)) {
          step()
          if (w.full) throw named('QuotaExceededError')
          const text = o.loadDataDir ? await o.loadDataDir.text() : ''
          w.dirs.set(this.name, { rows: 0, diary: false, tables: false, broken: true })
          step()
          w.dirs.set(this.name, { rows: o.loadDataDir ? 14000 : 0, diary: text.includes('diary'), tables: !!o.loadDataDir })
        }
        const d = w.dirs.get(this.name)!
        if (d.broken || (d.fails ?? 0) > 0) {
          if (d.fails) d.fails--
          throw new Error('does not start')
        }
      })()
      this.waitReady.catch(() => {})
    }
    close = async () => {}
    exec = async () => {}
    query = async (q: string) => {
      const d: Dir | undefined = w.dirs.get(this.name)
      if (!d) return { rows: [] }
      if (/information_schema/.test(q)) return { rows: [{ n: d.tables ? 1 : 0 }] }
      if (/from foods/.test(q)) return { rows: d.rows ? [1] : [] }
      if (/from diary_entries/.test(q)) return { rows: d.diary ? [1] : [] }
      return { rows: [] }
    }
  },
}))
vi.mock('drizzle-orm/pglite', () => ({
  drizzle: (c: { name: string }) => ({ name: c.name, dialect: { migrate: async () => { step(); w.dirs.get(c.name)!.tables = true } }, session: {} }),
}))

const load = async () => {
  vi.resetModules()
  delete (globalThis as { __onDb?: unknown }).__onDb
  Object.assign(w, { step: 0, dead: false })
  return import('../../local/shims/db')
}
/** One start of the app: a new worker. */
const start = async () => (await (await load()).getDb()) as unknown as { name: string }

const HOME = 'opennutrition'
const mine: Dir = { rows: 14500, diary: true, tables: true }
const backup = () => new Blob([Uint8Array.from([0x1f, 0x8b]), 'diary'])

beforeEach(() => {
  Object.assign(w, { files: new Map(), dirs: new Map(), opened: [], params: [], locked: 0, seed: true, storageDown: false, handleDown: false, lookupDown: false, removeDown: false, full: false, die: 0, clients: [] })
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'], shouldAdvanceTime: true, advanceTimeDelta: 400 })
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140',
    storage: { getDirectory: async () => {
      if (w.handleDown) throw named('UnknownError')
      return {
        getDirectoryHandle: async (n: string) => {
          if (w.lookupDown) throw named('UnknownError')
          if (!w.dirs.has(n)) throw named('NotFoundError')
        },
        removeEntry: async (n: string) => {
          step()
          if (w.removeDown) throw named('NoModificationAllowedError')
          if (!w.dirs.delete(n)) throw named('NotFoundError')
        },
      }
    } },
  })
  vi.stubGlobal('FileSystemFileHandle', class { createSyncAccessHandle() {} })
  vi.stubGlobal('indexedDB', { databases: async () => [] })
  vi.stubGlobal('fetch', async () => ({ ok: w.seed, blob: async () => new Blob(['seed']) }))
  // the backup's check unpacks it; here it only has to say yes
  vi.stubGlobal('DecompressionStream', class { readable = new Blob(['PG_VERSION']).stream(); writable = new WritableStream() })
})

describe('the first start on the phone', () => {
  it('unpacks the catalogue once, and later starts only open it', async () => {
    await start()
    await start()
    expect(w.opened).toEqual([{ name: HOME, spare: 400, packed: true }, { name: HOME, spare: 150, packed: false }])
    expect([...w.files]).toEqual([['/.database-name', HOME]])
  })

  it('closed at any step, the next start comes up with the catalogue and leaves nothing behind', async () => {
    for (let at = 1; at < 12; at++) {
      Object.assign(w, { files: new Map(), dirs: new Map(), die: at })
      const died = await start().then(() => false, () => true)
      w.die = 0
      await start()
      expect([...w.dirs.values()], `closed at step ${at}`).toEqual([{ rows: 14000, diary: false, tables: true }])
      expect([...w.files.keys()], `closed at step ${at}`).toEqual(['/.database-name'])
      if (!died) return expect(at).toBeGreaterThan(4)
    }
    throw new Error('it never got through')
  })

  it('one that an older version left without tables is made again', async () => {
    w.dirs.set(HOME, { rows: 0, diary: false, tables: false })
    await start()
    expect([...w.dirs.values()]).toEqual([{ rows: 14000, diary: false, tables: true }])
    const { name } = await start()
    expect(w.dirs.has(name)).toBe(true)
  })

  it('without the catalogue the app starts empty and gets it at the next start, unless it is in use', async () => {
    w.seed = false
    const { name } = await start()
    w.seed = true
    await start()
    expect([...w.dirs.values()]).toEqual([{ rows: 14000, diary: false, tables: true }])
    w.files.clear()
    w.dirs = new Map([[name, { rows: 0, diary: true, tables: true }]])
    await start()
    expect([...w.dirs]).toEqual([[HOME, { rows: 0, diary: true, tables: true }]])
    expect(w.files.get('/.database-name')).toBe(HOME)
  })
})

describe('a diary on the phone stays', () => {
  const kept = () => expect(w.dirs.get(HOME)).toEqual(mine)
  it.each([['noted by an older version', true], ['without a note', false]])('%s: opened as it is', async (_, note) => {
    if (note) w.files.set('/.catalogue-loaded', '1')
    w.dirs.set(HOME, { ...mine })
    expect((await start()).name).toBe(HOME)
    kept()
  })
  it('when the files are still held by the page before, it waits', async () => {
    w.dirs.set(HOME, { ...mine })
    w.locked = 3
    expect((await start()).name).toBe(HOME)
    kept()
  })
  it('when storage, the folder or the database does not answer: an error, and the next start is as before', async () => {
    for (const note of [true, false])
      for (const what of ['storageDown', 'lookupDown', 'handleDown', 'broken'] as const) {
        // without any note and without access there is nothing that says a diary exists
        if (!note && what === 'handleDown') continue
        w.files = new Map(note ? [['/.catalogue-loaded', '1']] : [])
        w.dirs = new Map([[HOME, { ...mine, broken: what === 'broken' }]])
        if (what !== 'broken') w[what] = true
        await expect(start(), what).rejects.toThrow()
        if (what !== 'broken') w[what] = false
        w.dirs.get(HOME)!.broken = undefined
        expect((await start()).name).toBe(HOME)
        kept()
      }
  })
})

describe('restoring a backup', () => {
  it('opens Postgres with a small page cache, also to look into the backup next to the open diary', async () => {
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    expect(w.params.length).toBeGreaterThan(2)
    for (const p of w.params) expect(p).toEqual(['--single', '-c', 'shared_buffers=16MB'])
  })
  it.each([true, false])('closed at any step: the old diary or the restored one, never neither (noted: %s)', async (note) => {
    const seen = new Set<string>()
    for (let at = 1; at < 20; at++) {
      Object.assign(w, { files: new Map(note ? [['/.catalogue-loaded', '1']] : []), dirs: new Map([[HOME, { ...mine }]]), die: 0 })
      const m = await load()
      await m.getDb()
      Object.assign(w, { step: 0, die: at })
      const died = await m.restore(backup()).then(() => w.dead, () => true)
      w.die = 0
      const { name } = await start()
      expect(w.dirs.get(name)!.diary, `closed at step ${at}`).toBe(true)
      vi.setSystemTime(Date.now() + 200_000)
      await start()
      expect(w.dirs.size, `closed at step ${at}`).toBe(1)
      seen.add(name === HOME ? 'old' : 'restored')
      if (!died) return expect(seen).toEqual(new Set(['old', 'restored']))
    }
    throw new Error('it never got through')
  })
  it('with a full disk: an error, and the app goes on with the old diary', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    w.full = true
    await expect(m.restore(backup())).rejects.toThrow('Quota')
    expect(((await m.getDb()) as unknown as { name: string }).name).toBe(HOME)
    expect([...w.dirs]).toEqual([[HOME, mine]])
  })
  it('when the old one cannot be deleted, the restored one counts and the next start clears up', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    w.removeDown = true
    await m.restore(backup())
    w.removeDown = false
    vi.setSystemTime(Date.now() + 200_000)
    const { name } = await start()
    expect(name).not.toBe(HOME)
    expect([...w.dirs.keys()]).toEqual([name])
  })
  it('when the restored one is gone after a hard stop right away, the old one comes back', async () => {
    for (const how of ['broken', 'gone']) {
      Object.assign(w, { files: new Map([['/.database-name', HOME]]), dirs: new Map([[HOME, { ...mine }]]) })
      const m = await load()
      await m.getDb()
      await m.restore(backup())
      const [restored] = [...w.dirs.keys()].filter((n) => n !== HOME)
      if (how === 'broken') w.dirs.get(restored)!.broken = true
      else w.dirs.delete(restored)
      expect((await start()).name, how).toBe(HOME)
      expect([...w.dirs], how).toEqual([[HOME, mine]])
      expect([...w.files], how).toEqual([['/.database-name', HOME]])
    }
  })
  it('that does not open just once is tried again, and stays', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    const [restored] = [...w.dirs.keys()].filter((n) => n !== HOME)
    w.dirs.get(restored)!.fails = 1
    vi.setSystemTime(Date.now() + 3 * 86_400_000)
    expect((await start()).name).toBe(restored)
    expect([...w.dirs.keys()]).toEqual([restored])
  })
  it('going back to the old one is said', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    w.dirs.get([...w.dirs.keys()].find((n) => n !== HOME)!)!.broken = true
    const next = await load()
    const steps: string[] = []
    next.onBootStep((s) => steps.push(s))
    await next.getDb()
    expect(steps.at(-1)).toBe('went-back')
  })
  it('twice in a row: the way back from the second one stays until that one is safe, and nothing is left lying', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    await vi.advanceTimersByTimeAsync(100_000)
    await m.restore(backup())
    const note = w.files.get('/.database-replaced')
    await vi.advanceTimersByTimeAsync(40_000)
    expect(w.files.get('/.database-replaced')).toBe(note)
    expect(w.dirs.size).toBe(2)
    await vi.advanceTimersByTimeAsync(200_000)
    expect([...w.dirs.keys()]).toEqual([w.files.get('/.database-name')])
  })
  it('the old one goes once the restored one has been there for a while', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    expect(w.dirs.size).toBe(2)
    await vi.advanceTimersByTimeAsync(200_000)
    expect([...w.dirs.keys()]).not.toContain(HOME)
    expect(w.dirs.size).toBe(1)
  })
})

describe('Postgres dies while the app is open', () => {
  const die = () => {
    const c = w.clients.at(-1)!
    c.died = true
    c.onDeath()
  }
  it('the next request opens the same database again', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    const first = await m.getDb()
    die()
    expect(m.deaths).toBe(1)
    const [a, b] = await Promise.all([m.getDb(), m.getDb()])
    expect(a).toBe(b)
    expect(a).not.toBe(first)
    expect(w.opened.map((o) => o.name)).toEqual([HOME, HOME])
    expect(w.dirs.get(HOME)).toEqual(mine)
  })
  it('one that was closed before does not matter any more', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    const old = w.clients.at(-1)!
    await m.restore(backup())
    old.onDeath()
    expect(m.deaths).toBe(0)
  })
  it('while a backup comes in: everybody still waits for that one', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    const old = w.clients.at(-1)!
    const restored = m.restore(backup())
    await vi.waitFor(() => expect(w.clients.length).toBeGreaterThan(1))
    old.died = true
    old.onDeath()
    await restored
    const now = (await m.getDb()) as unknown as { name: string }
    expect(now.name).toBe(w.files.get('/.database-name'))
    expect(now.name).not.toBe(HOME)
  })
  it('shortly after a restore, and it does not open at once: what was written since is not given up for the old one', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    const name = w.files.get('/.database-name')!
    Object.assign(w.dirs.get(name)!, { rows: 777, fails: 2 })
    die()
    await expect(m.getDb()).rejects.toThrow()
    await expect(m.getDb()).rejects.toThrow()
    expect(((await m.getDb()) as unknown as { name: string }).name).toBe(name)
    expect(w.dirs.get(name)!.rows).toBe(777)
  })
  it('the same at the very moment the replaced one would be cleared away', async () => {
    w.dirs.set(HOME, { ...mine })
    const m = await load()
    await m.getDb()
    await m.restore(backup())
    const name = w.files.get('/.database-name')!
    Object.assign(w.dirs.get(name)!, { rows: 777, fails: 2 })
    const noted = Number(w.files.get('/.database-replaced')!.split(' ')[1])
    await vi.advanceTimersByTimeAsync(noted + 120_000 - 700 - Date.now())
    expect(w.dirs.size).toBe(2)
    die()
    for (let i = 0; i < 3; i++) await m.getDb().catch(() => {})
    await vi.advanceTimersByTimeAsync(130_000)
    expect(w.dirs.get(name)).toMatchObject({ rows: 777, diary: true })
    await m.getDb()
    expect([...w.dirs.keys()]).toEqual([name])
  })
})

describe('two pages at once (Android makes the screen anew while the diary opens)', () => {
  /** The web view's locks: one holder, the others wait in line. `leave` is a page that goes away. */
  function pages() {
    let held = false
    const line: (() => void)[] = []
    const request = (_: string, run: () => Promise<unknown>) =>
      new Promise<void>((_ok, no) => {
        const go = () => ((held = true), void run().catch(no))
        if (held) line.push(go)
        else go()
      })
    Object.assign(navigator, { locks: { request } })
    return { leave: () => ((held = false), line.shift()?.()) }
  }
  it('the second one waits, also while the first one is still making the database', async () => {
    const { leave } = pages()
    const first = await load()
    await first.getDb()
    // as if the first page was still at it
    w.files.set('/.database-in-the-making', w.files.get('/.database-name')!)
    const before = JSON.stringify([[...w.dirs], [...w.files]])
    const second = await load()
    const opening = second.getDb()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(JSON.stringify([[...w.dirs], [...w.files]])).toBe(before)
    w.files.delete('/.database-in-the-making')
    leave()
    expect(((await opening) as unknown as { name: string }).name).toBe(w.files.get('/.database-name'))
  })
  it('a first page that never goes: the second one says so, touches nothing, and works once it is gone', async () => {
    const { leave } = pages()
    await (await load()).getDb()
    const second = await load()
    const opening = expect(second.getDb()).rejects.toThrow('another page')
    await vi.advanceTimersByTimeAsync(31_000)
    await opening
    expect(second.bootTimes.at(-1)?.[0]).toContain('another page')
    leave()
    expect(((await second.getDb()) as unknown as { name: string }).name).toBe(w.files.get('/.database-name'))
  })
})
