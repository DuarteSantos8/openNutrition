// PGlite's files in the web view's private file system, made to survive a phone that goes off in the middle
// of something (empty battery, crash). PGlite keeps a list in `state.txt`: which of the files in `data` is
// which, and which are spare. PGlite 0.5 takes a hard stop badly:
// - a file in the list that never reached the disk: the start waits for ever, without an error;
// - a last line that is only half there, or no list at all (it is emptied once a minute, to be written anew):
//   it never starts again;
// - data that Postgres takes for written but that is not: Postgres refuses to start;
// - a file that was made shortly before is gone altogether, flushed or not. Chromium notes new and removed files
//   in a database that it never syncs, and PGlite puts the newest of its spare files to use first.
// `mend` puts list and files in order before PGlite looks at them, and `SafeFs` sees to it that everything
// is on the disk in the order Postgres relies on. tests/integration/power-cut.test.ts tries it out.
import { OpfsAhpFS } from '@electric-sql/pglite/opfs-ahp'

const LIST = 'state.txt'
const COPY = 'state.copy.txt'

/** After this long the system has written down by itself that a file is there (Linux: some 35 s), in ms. */
export const SETTLED = 120_000

/** So long without a single new file means that there will be none, in ms. */
const NO_FILES = 10_000

/** When PGlite made a file: the first part of its name. */
const madeAt = (name: string) => parseInt(name, 16) + 1704063600
const settled = (name: string) => Math.abs(Date.now() - madeAt(name)) > SETTLED
/** Newest first: PGlite takes the last one. */
const newestFirst = (a: string, b: string) => madeAt(b) - madeAt(a) || (a < b ? 1 : -1)

/**
 * Files Postgres makes again by itself when they are not there: its cache of the catalogue (written anew at a
 * start, so often lost), the maps of free and visible space, the note of the running server.
 */
const EXPENDABLE = /\/(pg_internal\.init(\.\d+)?|postmaster\.(pid|opts)|\d+_(fsm|vm))$/

/** Only workers have it, so TypeScript's page types leave it out. */
interface SyncFile {
  truncate: (size: number) => void
  write: (data: Uint8Array, options: { at: number }) => number
  flush: () => void
  close: () => void
}

const missing = (e: unknown) => (e as Error).name === 'NotFoundError'

async function text(dir: FileSystemDirectoryHandle, name: string): Promise<string> {
  try {
    return await (await (await dir.getFileHandle(name)).getFile()).text()
  } catch (e) {
    if (missing(e)) return ''
    throw e
  }
}

/** Written completely or not at all counts for the reader: a list that does not parse is not used. The first `keep` bytes stay as they are. */
async function put(dir: FileSystemDirectoryHandle, name: string, what: string, keep = 0) {
  const file = (await dir.getFileHandle(name, { create: true })) as unknown as { createSyncAccessHandle: () => Promise<SyncFile> }
  const h = await file.createSyncAccessHandle()
  try {
    h.truncate(keep)
    h.write(new TextEncoder().encode(what), { at: keep })
    h.flush()
  } finally {
    h.close()
  }
}

const parses = (line: string) => {
  try {
    return typeof JSON.parse(line) === 'object'
  } catch {
    return false
  }
}

/**
 * The part of a list that can be read: the first line is the whole state, each further one a change. Null
 * without a state. Where the last write only half arrived there are zeros, right behind a line that is fine.
 */
export function readable(list: string): string | null {
  const [good] = list.split('\0', 1)
  const lines = good.split('\n')
  if (!parses(lines[0])) return null
  const torn = lines.findIndex((l) => l !== '' && !parses(l))
  return (torn < 0 ? lines : lines.slice(0, torn)).join('\n')
}

interface Place {
  type: string
  backingFilename?: string
  children?: Record<string, Place>
}

/** What a list says once all its changes are done: the files in use by their path, and the spare ones. */
export function contents(list: string): { used: Map<string, string>; spare: Set<string>; held: Set<string> } {
  const [first, ...changes] = list.split('\n')
  const { root, pool } = JSON.parse(first) as { root: Place; pool: string[] }
  const used = new Map<string, string>()
  const walk = (place: Place, path: string) => {
    if (place.backingFilename) used.set(path, place.backingFilename)
    for (const [name, child] of Object.entries(place.children ?? {})) walk(child, `${path}/${name}`)
  }
  walk(root, '')
  const held = new Set(used.values())
  const spare = new Set(pool)
  const path = (p: unknown) => '/' + String(p).split('/').filter(Boolean).join('/')
  const drop = (p: string) => {
    if (used.has(p)) spare.add(used.get(p)!)
    used.delete(p)
  }
  for (const line of changes) {
    if (!line) continue
    const { opp, args } = JSON.parse(line) as { opp: string; args: unknown[] }
    if (opp === 'createPoolFile') spare.add(args[0] as string)
    else if (opp === 'deletePoolFile') spare.delete(args[0] as string)
    else if (opp === 'unlink') drop(path(args[0]))
    else if (opp === 'createFileNode') {
      const file = (args[1] as Place).backingFilename!
      used.set(path(args[0]), file)
      spare.delete(file)
    } else if (opp === 'rename') {
      const [from, to] = [path(args[0]), path(args[1])]
      if (from === to) continue
      for (const [p, file] of [...used]) {
        if (p !== from && !p.startsWith(from + '/')) continue
        drop(to + p.slice(from.length))
        used.delete(p)
        used.set(to + p.slice(from.length), file)
      }
    }
  }
  return { used, spare, held }
}

export class ListLostError extends Error {
  override name = 'ListLostError'
}

/** Before PGlite opens the database in `dir`: see the top of this file. */
export async function mend(dir: FileSystemDirectoryHandle): Promise<void> {
  let data: FileSystemDirectoryHandle
  try {
    data = await dir.getDirectoryHandle('data')
  } catch (e) {
    if (missing(e)) return
    throw e
  }
  const found = await text(dir, LIST)
  const own = readable(found)
  const list = own ?? readable(await text(dir, COPY))
  const there = new Map<string, FileSystemFileHandle>()
  for await (const [name, h] of data as unknown as AsyncIterable<[string, FileSystemFileHandle]>) there.set(name, h)
  if (list === null) {
    // Nothing written yet: the very first start broke off, PGlite may begin. With something in the files it
    // would begin just the same, on top of a diary nobody can find any more. An error is better.
    for (const h of there.values()) if ((await h.getFile()).size > 0) throw new ListLostError('the list of the database files is lost')
    return
  }
  const { used, spare, held } = contents(list)
  const changes: string[] = []
  const note = (opp: string, ...args: unknown[]) => changes.push('\n' + JSON.stringify({ opp, args }))
  // a spare file has to be empty, else its old contents turn up in the next file it is used for
  const good = await Promise.all([...spare].map(async (name) => {
    try {
      const h = there.get(name)
      if (!h) return null
      if ((await h.getFile()).size > 0) await put(data, name, '')
      return name
    } catch (e) {
      // in the folder, but the file itself is gone
      if (missing(e)) return null
      throw e
    }
  }))
  const usable = new Set(good.filter((n) => n !== null))
  for (const name of spare) if (!usable.has(name)) note('deletePoolFile', name)
  const ready = [...usable].filter(settled).sort(newestFirst)
  // A file that already held something when the list was last written as a whole stays missing: made anew,
  // its loss would go unnoticed. What came after that is in Postgres' own log; an old spare file takes its
  // place, a new one could be gone again after the next hard stop.
  const unsure = [...used].filter(([path, name]) => !held.has(name) || EXPENDABLE.test(path))
  // asked for all at once: one after the other, these few hundred took a phone seconds at every start
  const here = await Promise.all(unsure.map(([, name]) => there.get(name)?.getFile().catch((e) => {
    if (missing(e)) return null
    throw e
  })))
  for (const [k, [path, name]] of unsure.entries()) {
    const expendable = EXPENDABLE.test(path)
    if (here[k]) continue
    if (expendable) {
      note('unlink', path)
      note('deletePoolFile', name)
      continue
    }
    const instead = ready.pop()
    if (!instead) {
      if (there.has(name)) await data.removeEntry(name)
      await put(data, name, '')
      continue
    }
    note('unlink', path)
    note('deletePoolFile', name)
    note('createFileNode', path, { type: 'file', lastModified: Date.now(), mode: 32768, backingFilename: instead })
  }
  if (own === null) await put(dir, LIST, list + changes.join(''))
  else if (changes.length || list !== found) await put(dir, LIST, changes.join(''), new TextEncoder().encode(list).length)
}

const LOG = '/pg_wal'
const CONTROL = '/global/pg_control'

/**
 * PGlite runs Postgres without fsync and only makes its log (WAL) safe. But Postgres throws the log away at
 * every checkpoint, trusting that everything else is on the disk by then. Here it is, in the order Postgres
 * needs: the log before the data it describes, all data before the control file says so, the control file
 * before the old log goes. Between checkpoints nothing is slower than before.
 */
export class SafeFs extends OpfsAhpFS {
  #dir: () => Promise<FileSystemDirectoryHandle>
  /** Files with something that is not safe yet, by path; the log is PGlite's own business. */
  #unsafe = new Set<string>()
  #logUnsafe = false
  #paths = new Map<number, string>()
  /** No new files before this time (`performance.now()`): the storage did not make any just now. */
  #noFilesUntil = 0
  /** When the copy of the list was made, if that was just now. */
  #copyMade: number | null = null
  #onStep: (what: string) => void
  constructor(name: string, options: ConstructorParameters<typeof OpfsAhpFS>[1], onStep: (what: string) => void = () => {}) {
    super(name, options)
    this.#onStep = onStep
    this.#dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name)
  }
  /** Opens all files; PGlite loads Postgres itself after that. */
  override async init(...args: Parameters<OpfsAhpFS['init']>) {
    const options = await super.init(...args)
    this.#onStep('files open')
    return options
  }

  /** Called once Postgres is loaded and about to start. */
  override async initialSyncFs(): Promise<void> {
    await super.initialSyncFs()
    this.#onStep('postgres loaded')
  }

  /**
   * PGlite empties the list and writes it anew. Before that, everything the new one names is on the disk
   * (what is missing later counts as lost, see `mend`), and so is a complete copy.
   */
  override async checkpointState(): Promise<void> {
    this.settle()
    const dir = await this.#dir()
    this.#copyMade ??= await dir.getFileHandle(COPY).then(() => 0, () => Date.now())
    await put(dir, COPY, JSON.stringify(this.state))
    // a copy that is new itself is nothing to rely on yet: until then the list just goes on
    if (Math.abs(Date.now() - this.#copyMade) > SETTLED) await super.checkpointState()
    else this.lastCheckpoint = Date.now()
  }

  /**
   * New spare files wait at the back until all older ones are used, and none is ever removed. When the storage
   * makes no more files (a full phone), PGlite would wait for them for ever: it goes on with those that are there.
   */
  override async maintainPool(size = this.maintainedPoolSize): Promise<void> {
    if (this.state.pool.length >= size || performance.now() < this.#noFilesUntil) return
    let done = false
    const all = super.maintainPool(size).finally(() => (done = true))
    for (let had = -1; !done; ) {
      if (this.state.pool.length === had) {
        this.#noFilesUntil = performance.now() + 60_000
        break
      }
      had = this.state.pool.length
      let stop: ReturnType<typeof setTimeout>
      await Promise.race([all, new Promise((ok) => (stop = setTimeout(ok, NO_FILES)))]).finally(() => clearTimeout(stop))
    }
    this.state.pool.sort(newestFirst)
  }

  /** PGlite closes the list last, and not at all when it cannot be flushed: nobody could open the database again then. */
  override closeFs(): Promise<void> {
    const handle = (globalThis as { FileSystemSyncAccessHandle?: { prototype: SyncFile } }).FileSystemSyncAccessHandle?.prototype
    const flush = handle?.flush
    if (!handle || !flush) return super.closeFs()
    handle.flush = function () {
      try {
        flush.call(this)
      } catch {
        // closed all the same
      }
    }
    // it does all of its work before it first waits for something
    const closed = super.closeFs()
    handle.flush = flush
    return closed
  }

  override open(path: string, flags?: string, mode?: number): number {
    const fd = super.open(path, flags, mode)
    this.#paths.set(fd, path)
    return fd
  }

  override close(fd: number): void {
    super.close(fd)
    this.#paths.delete(fd)
  }

  override write(fd: number, buffer: Uint8Array, offset: number, length: number, position: number): number {
    const path = this.#paths.get(fd) ?? ''
    if (path.startsWith(LOG)) {
      this.#logUnsafe = true
      return super.write(fd, buffer, offset, length, position)
    }
    if (path === CONTROL) this.settle()
    else if (this.#logUnsafe) this.flush()
    this.#unsafe.add(path)
    const n = super.write(fd, buffer, offset, length, position)
    if (path === CONTROL) this.settle()
    return n
  }

  override writeFile(path: string, data: string | Uint8Array, options?: { encoding?: string; mode?: number; flag?: string }): void {
    super.writeFile(path, data, options)
    // also when it is empty: the file itself has to be there
    this.#unsafe.add(path)
  }

  override rename(from: string, to: string): void {
    // what takes the place of another file must be complete first
    if (this.#unsafe.has(from)) this.settle()
    super.rename(from, to)
  }

  override unlink(path: string): void {
    super.unlink(path)
    this.#unsafe.delete(path)
  }

  // Both empty the file that goes away, to use it again. Before that, the list has to say that it is gone:
  // otherwise it would still be there after a hard stop, but empty.
  override _renameState(from: string, to: string, live = false): void {
    if (live) this.flush()
    super._renameState(from, to, live)
  }

  override _unlinkState(path: string, live = false): void {
    if (live) this.flush()
    super._unlinkState(path, live)
  }

  override truncate(path: string, size = 0): void {
    if (this.#logUnsafe) this.flush()
    super.truncate(path, size)
  }

  /** The log and the list of files. */
  override flush(): void {
    super.flush()
    this.#logUnsafe = false
  }

  /** Everything written so far is on the disk when this returns. */
  settle(): void {
    this.flush()
    // "truncated" to the size it has is how a file gets onto PGlite's list of what to flush
    for (const path of this.#unsafe) super.truncate(path, this.lstat(path).size)
    super.flush()
    this.#unsafe.clear()
  }
}
