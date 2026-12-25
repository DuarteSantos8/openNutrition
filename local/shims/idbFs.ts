// PGlite's files in IndexedDB (the iPhone app). PGlite asks after every single question, reading ones too, which
// of its 1,100 files changed, and has IndexedDB list all it holds for that: a third of a second each time, a second
// and a half to open one day. Here is remembered what is saved, so IndexedDB is only asked to take what changed.
// What is stored stays exactly the same: an app without this file opens it, and the other way round.
import { IdbFs } from '@electric-sql/pglite'

type Entry = { timestamp: Date; mode: number; contents?: Uint8Array }
type Done<T> = (e: unknown, value: T) => void
interface Emscripten {
  FS: {
    readdir: (path: string) => string[]
    stat: (path: string) => { mode: number; mtime: Date }
    isDir: (mode: number) => boolean
    filesystems: { IDBFS: { DB_STORE_NAME: string; getDB: (name: string, done: Done<IDBDatabase>) => void; loadLocalEntry: (path: string, done: Done<Entry>) => void } }
  }
}

export class QuickIdbFs extends IdbFs {
  /** What IndexedDB holds: when each file was last changed. */
  #saved = new Map<string, number>()

  get #em() {
    return (this.pg as unknown as { Module: Emscripten }).Module
  }
  get #root() {
    return `/pglite/${this.dataDir}`
  }

  #files(): Map<string, number> {
    const { FS } = this.#em
    const all = new Map<string, number>()
    const look = (dir: string) => {
      for (const name of FS.readdir(dir)) {
        if (name === '.' || name === '..') continue
        const path = `${dir}/${name}`
        const s = FS.stat(path)
        all.set(path, s.mtime.getTime())
        if (FS.isDir(s.mode)) look(path)
      }
    }
    look(this.#root)
    return all
  }

  override async initialSyncFs() {
    await super.initialSyncFs()
    this.#saved = this.#files()
  }

  override async syncToFs() {
    const { IDBFS } = this.#em.FS.filesystems
    const db = await new Promise<IDBDatabase>((ok, no) => IDBFS.getDB(this.#root, (e, d) => (e ? no(e) : ok(d))))
    // from here to the end of the last `put` nothing else runs: all files are from the same moment
    const now = this.#files()
    const changed = [...now].filter(([path, at]) => this.#saved.get(path) !== at).map(([path]) => path)
    const gone = [...this.#saved.keys()].filter((path) => !now.has(path))
    if (!changed.length && !gone.length) return
    // whatever is written after this has a later time, never the same millisecond
    const newest = Math.max(...changed.map((path) => now.get(path)!), 0)
    while (Date.now() === newest);
    await new Promise<void>((ok, no) => {
      const tx = db.transaction([IDBFS.DB_STORE_NAME], 'readwrite')
      tx.oncomplete = () => ok()
      tx.onabort = tx.onerror = (e) => {
        e.preventDefault()
        no(tx.error ?? (e.target as IDBRequest).error)
      }
      const store = tx.objectStore(IDBFS.DB_STORE_NAME)
      const fail = (e: unknown) => {
        no(e)
        tx.abort()
      }
      try {
        for (const path of changed.sort())
          IDBFS.loadLocalEntry(path, (e, entry) => {
            if (e) throw e
            // a part of a larger piece of memory would be stored with all of that
            const c = entry.contents
            store.put(c && c.byteLength < c.buffer.byteLength ? { ...entry, contents: c.slice() } : entry, path)
          })
        for (const path of gone) store.delete(path)
      } catch (e) {
        fail(e)
      }
    })
    this.#saved = now
  }
}
