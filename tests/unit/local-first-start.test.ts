// The on-phone database: a first start that breaks off must not lock anybody out, and nothing that may
// hold a diary is ever deleted. PGlite and the web view's storage are stand-ins here.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Dir = { rows: number; broken?: boolean }
const w = vi.hoisted(() => ({ files: new Map<string, string>(), dirs: new Map<string, { rows: number; broken?: boolean }>(), opened: [] as { name: string; spare: number; packed: boolean }[], dieAt: '' as '' | 'unpack' | 'mark', seed: true, storageDown: false }))

vi.mock('../../local/migrations.gen', () => ({ MIGRATIONS: [] }))
vi.mock('../../local/shims/fs', () => ({
  readFile: async (p: string) => {
    if (w.storageDown) throw new Error('storage does not answer')
    if (!w.files.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return w.files.get(p)!
  },
  writeFile: async (p: string, d: string) => {
    if (w.dieAt === 'mark' && p === '/.catalogue-loaded') throw new Error('closed')
    w.files.set(p, d)
  },
  rm: async (p: string) => void w.files.delete(p),
}))
vi.mock('@electric-sql/pglite/opfs-ahp', () => ({ OpfsAhpFS: class { constructor(public name: string, public o: { maintainedPoolSize: number }) {} } }))
vi.mock('@electric-sql/pglite', () => ({
  PGlite: class {
    waitReady: Promise<void>
    name: string
    constructor(o: { fs: { name: string; o: { maintainedPoolSize: number } }; loadDataDir?: Blob }) {
      this.name = o.fs.name
      w.opened.push({ name: this.name, spare: o.fs.o.maintainedPoolSize, packed: !!o.loadDataDir })
      const had: Dir | undefined = w.dirs.get(this.name)
      if (!had) w.dirs.set(this.name, { rows: o.loadDataDir ? 14000 : 0, broken: w.dieAt === 'unpack' })
      this.waitReady = w.dirs.get(this.name)!.broken ? Promise.reject(new Error('does not start')) : Promise.resolve()
    }
    close = async () => {}
    exec = async () => {}
  },
}))
vi.mock('drizzle-orm/pglite', () => ({ drizzle: (c: { name: string }) => ({ name: c.name, dialect: { migrate: async () => {} }, session: { all: async () => [{ n: w.dirs.get(c.name)!.rows }] } }) }))

/** One start of the app: a new worker. */
async function start() {
  vi.resetModules()
  const m = await import('../../local/shims/db')
  return (await m.createDb()).db as unknown as { name: string }
}

beforeEach(() => {
  Object.assign(w, { files: new Map(), dirs: new Map(), opened: [], dieAt: '', seed: true, storageDown: false })
  vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 400 })
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140',
    storage: { getDirectory: async () => ({
      getDirectoryHandle: async (n: string) => { if (!w.dirs.has(n)) throw new Error('none') },
      removeEntry: async (n: string) => { if (!w.dirs.delete(n)) throw Object.assign(new Error('none'), { name: 'NotFoundError' }) },
    }) },
  })
  vi.stubGlobal('FileSystemFileHandle', class { createSyncAccessHandle() {} })
  vi.stubGlobal('indexedDB', { databases: async () => [] })
  vi.stubGlobal('fetch', async () => ({ ok: w.seed, blob: async () => new Blob(['seed']) }))
})

const HOME = 'opennutrition'
describe('the first start on the phone', () => {
  it('unpacks the catalogue once, and later starts only open it', async () => {
    await start()
    await start()
    expect(w.opened).toEqual([{ name: HOME, spare: 400, packed: true }, { name: HOME, spare: 150, packed: false }])
    expect([...w.files.keys()]).toEqual(['/.catalogue-loaded'])
  })
  it('closed while unpacking or right after: the next start makes it again', async () => {
    for (const at of ['unpack', 'mark'] as const) {
      w.files.clear(); w.dirs.clear(); w.opened = []
      w.dieAt = at
      await expect(start()).rejects.toThrow()
      w.dieAt = ''
      await start()
      expect(w.opened.at(-1)).toEqual({ name: HOME, spare: 400, packed: true })
      expect(w.dirs.get(HOME)).toEqual({ rows: 14000, broken: false })
      expect([...w.files.keys()]).toEqual(['/.catalogue-loaded'])
    }
  })
  it('an unfinished one from before the mark existed stays, and a new one is made beside it for good', async () => {
    w.dirs.set(HOME, { rows: 0, broken: true })
    const db = await start()
    expect(db.name).toMatch(/^opennutrition-\d+$/)
    expect(w.dirs.has(HOME)).toBe(true)
    expect((await start()).name).toBe(db.name)
    expect(w.dirs.size).toBe(2)
  })
  it('one without the mark that opens and holds something is kept, and marked', async () => {
    w.dirs.set(HOME, { rows: 3 })
    await start()
    expect(w.dirs.get(HOME)!.rows).toBe(3)
    expect(w.files.has('/.catalogue-loaded')).toBe(true)
  })
  it('without the catalogue the app starts empty, and gets it at the next start', async () => {
    w.seed = false
    await start()
    w.seed = true
    await start()
    expect(w.dirs.get(HOME)!.rows).toBe(14000)
  })
  it('a finished one that does not open, or storage that does not answer, is an error and changes nothing', async () => {
    w.files.set('/.catalogue-loaded', '1')
    w.dirs.set(HOME, { rows: 500, broken: true })
    await expect(start()).rejects.toThrow('does not start')
    w.dirs.set(HOME, { rows: 500 })
    w.storageDown = true
    await expect(start()).rejects.toThrow('storage')
    w.storageDown = false
    await start()
    expect(w.dirs).toEqual(new Map([[HOME, { rows: 500 }]]))
  })
})
