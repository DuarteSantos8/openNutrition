// The web view's private file system as a phone that can go off at any moment sees it: everything has a
// version in memory and one on the disk. `flush` makes one file's contents safe. When the phone goes off,
// what was not flushed is there, gone, or there in part, by chance.
export type Rand = () => number
export const random = (seed: number): Rand => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const PAGE = 4096
const named = (name: string) => Object.assign(new Error(name), { name })

class Entry {
  now = new Uint8Array(0)
  size = 0
  /** What is safe, and which pages of `now` are not. */
  disk = new Uint8Array(0)
  dirty = new Set<number>()
  resized = false
  /** The smallest it has been since: nothing old is left beyond that. */
  low = 0
  /** Whether the entry in the folder is safe yet. */
  safe = false
  open = false
}

export class Phone {
  files = new Map<string, Entry>()
  dirs = new Set<string>([''])
  flushes = 0
  private writes = 0
  private cutAt = Infinity
  /** What is on the disk after the power cut, once it has happened. The app runs on and knows nothing of it. */
  private left: Map<string, Entry> | null = null
  constructor(public rand: Rand) {}

  /** The phone goes off after so many more writes. */
  dieAfter(writes: number) {
    this.cutAt = this.writes + writes
  }

  get off() {
    return this.left !== null
  }

  private tick() {
    if (++this.writes >= this.cutAt && !this.left) this.left = this.remains()
  }

  /** Switched on again. */
  restart() {
    this.files = this.left ?? this.remains()
    this.left = null
    this.cutAt = Infinity
  }

  private remains(): Map<string, Entry> {
    const left = new Map<string, Entry>()
    for (const [path, f] of this.files) {
      // the entry and the contents of a file reach the disk independently of each other
      if (!f.safe && this.rand() < 0.5) continue
      const all = this.rand()
      // nothing of it arrived, some of it, or everything
      const size = all < 0.3 ? f.disk.length : f.size
      const next = new Uint8Array(size)
      next.set(f.disk.subarray(0, all < 0.3 ? size : Math.min(size, f.low)))
      for (const p of f.dirty) {
        const at = p * PAGE
        const end = Math.min(at + PAGE, size, f.size)
        if (all >= 0.3 && at < end && (all > 0.8 || this.rand() < 0.5)) next.set(f.now.subarray(at, end), at)
      }
      left.set(path, Object.assign(new Entry(), { now: next, size, low: size, disk: next.slice(), safe: true }))
    }
    return left
  }

  private handle(path: string) {
    // an app from before the power cut keeps what it had open and does not reach the files of the next one
    const file = this.files.get(path)!
    const get = () => file
    return {
      kind: 'file',
      name: path.split('/').pop()!,
      getFile: async () => {
        const f = get()
        return new Blob([f.now.slice(0, f.size)])
      },
      createSyncAccessHandle: async () => {
        const f = get()
        if (f.open) throw named('NoModificationAllowedError')
        f.open = true
        return {
          getSize: () => f.size,
          read: (into: ArrayBuffer | Uint8Array, o?: { at?: number }) => {
            const to = into instanceof ArrayBuffer ? new Uint8Array(into) : into
            const at = o?.at ?? 0
            const from = f.now.subarray(at, Math.max(at, Math.min(f.size, at + to.length)))
            to.set(from)
            return from.length
          },
          write: (data: ArrayBuffer | Uint8Array, o?: { at?: number }) => {
            this.tick()
            const from = data instanceof ArrayBuffer ? new Uint8Array(data) : data
            const at = o?.at ?? 0
            const end = at + from.length
            if (end > f.now.length) {
              const more = new Uint8Array(Math.max(end, f.now.length * 2))
              more.set(f.now.subarray(0, f.size))
              f.now = more
            }
            f.now.set(from, at)
            if (end > f.size) Object.assign(f, { size: end, resized: true })
            for (let p = Math.floor(at / PAGE); p * PAGE < end; p++) f.dirty.add(p)
            return from.length
          },
          truncate: (size: number) => {
            if (size === f.size) return
            this.tick()
            const next = new Uint8Array(size)
            next.set(f.now.subarray(0, Math.min(size, f.size)))
            Object.assign(f, { now: next, size, resized: true, low: Math.min(f.low, size) })
          },
          flush: () => {
            this.flushes++
            if (f.dirty.size || f.resized) f.disk = f.now.slice(0, f.size)
            Object.assign(f, { dirty: new Set(), resized: false, safe: true, low: f.size })
          },
          close: () => void (f.open = false),
        }
      },
    }
  }

  dir(path = ''): FileSystemDirectoryHandle {
    const at = (n: string) => (path ? `${path}/${n}` : n)
    const here = () => {
      const start = path ? path + '/' : ''
      return [...this.files.keys()].filter((p) => p.startsWith(start) && !p.slice(start.length).includes('/'))
    }
    return {
      kind: 'directory',
      getDirectoryHandle: async (n: string, o?: { create?: boolean }) => {
        if (!this.dirs.has(at(n))) {
          if (!o?.create) throw named('NotFoundError')
          this.dirs.add(at(n))
        }
        return this.dir(at(n))
      },
      getFileHandle: async (n: string, o?: { create?: boolean }) => {
        if (!this.files.has(at(n))) {
          if (!o?.create) throw named('NotFoundError')
          this.files.set(at(n), new Entry())
        }
        return this.handle(at(n))
      },
      removeEntry: async (n: string) => {
        if (!this.files.delete(at(n))) throw named('NotFoundError')
      },
      entries: () => this.list(here()),
      [Symbol.asyncIterator]: () => this.list(here()),
    } as unknown as FileSystemDirectoryHandle
  }

  private async *list(paths: string[]) {
    for (const p of paths) yield [p.split('/').pop()!, this.handle(p)] as const
  }
}
