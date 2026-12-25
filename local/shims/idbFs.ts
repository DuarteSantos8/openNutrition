// PGlite's files in IndexedDB (the iPhone app). PGlite asks after every single question, reading ones too, which
// of its 1,100 files changed, and has IndexedDB list all it holds for that: a third of a second each time, a second
// and a half to open one day. Here is remembered what is saved, so IndexedDB is only asked to take what changed.
// What is stored stays exactly the same: an app without this file opens it, and the other way round.
import { IdbFs } from '@electric-sql/pglite'

type Entry = { timestamp: Date; mode: number; contents?: Uint8Array }
type Done<T> = (e: unknown, value: T) => void
type Seen = { at: number; size: number }
interface Emscripten {
  FS: {
    readdir: (path: string) => string[]
    stat: (path: string) => { mode: number; mtime: Date; size: number }
    isDir: (mode: number) => boolean
    filesystems: { IDBFS: { DB_STORE_NAME: string; getDB: (name: string, done: Done<IDBDatabase>) => void; loadLocalEntry: (path: string, done: Done<Entry>) => void } }
  }
}

export class QuickIdbFs extends IdbFs {
  /** What IndexedDB holds: when each file was last changed, and how long it is (cutting one short leaves its time). */
  #saved = new Map<string, Seen>()

  get #em() {
    return (this.pg as unknown as { Module: Emscripten }).Module
  }
  get #root() {
    return `/pglite/${this.dataDir}`
  }

  #files(): Map<string, Seen> {
    const { FS } = this.#em
    const all = new Map<string, Seen>()
    const look = (dir: string) => {
      for (const name of FS.readdir(dir)) {
        if (name === '.' || name === '..') continue
        const path = `${dir}/${name}`
        const s = FS.stat(path)
        all.set(path, { at: s.mtime.getTime(), size: s.size })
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
    const changed = [...now]
      .filter(([path, f]) => {
        const was = this.#saved.get(path)
        return !was || was.at !== f.at || was.size !== f.size
      })
      .map(([path]) => path)
    const gone = [...this.#saved.keys()].filter((path) => !now.has(path))
    if (!changed.length && !gone.length) return
    // whatever is written after this has a later time, never the same millisecond
    const times = new Set(changed.map((path) => now.get(path)!.at))
    while (times.has(Date.now()));
    await new Promise<void>((ok, no) => {
      const tx = db.transaction([IDBFS.DB_STORE_NAME], 'readwrite')
      tx.oncomplete = () => ok()
      // All or nothing. No onerror with preventDefault here (Emscripten has one): on a full phone the one file that
      // did not fit was left out and the others kept, and Postgres never opened such a mix again
      tx.onabort = () => no(tx.error ?? new Error('not saved'))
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
