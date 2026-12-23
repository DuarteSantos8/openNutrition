// PGlite's files in the web view's private file system, made to survive a phone that goes off in the middle
// of something (empty battery, crash). PGlite keeps a list in `state.txt`: which of the files in `data` is
// which, and which are spare. That list and the files reach the disk independently of each other, so after a
// hard stop they can disagree, and PGlite 0.5 takes that badly:
// - a spare file in the list that is not on the disk: the start waits for it for ever, without an error;
// - a last line that is only half there: it never starts again;
// - no list at all (it is emptied before it is written anew, once a minute): it begins with an empty
//   database, and the diary is gone.
// `mend` puts list and files in order before PGlite looks at them, and a copy of the list is always kept.
import { OpfsAhpFS } from '@electric-sql/pglite/opfs-ahp'

const LIST = 'state.txt'
const COPY = 'state.copy.txt'
const FILE = /"([0-9a-f]{8,}-[0-9a-f]{8,})"/g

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

/** Written completely or not at all counts for the reader: a list that does not parse is not used. */
async function put(dir: FileSystemDirectoryHandle, name: string, what: string) {
  const file = (await dir.getFileHandle(name, { create: true })) as unknown as { createSyncAccessHandle: () => Promise<SyncFile> }
  const h = await file.createSyncAccessHandle()
  try {
    h.truncate(0)
    h.write(new TextEncoder().encode(what), { at: 0 })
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

/** The part of a list that can be read: the first line is the whole state, each further one a change. Null without a state. */
export function readable(list: string): string | null {
  const lines = list.split('\n')
  if (!parses(lines[0])) return null
  const torn = lines.findIndex((l) => l !== '' && !parses(l))
  return (torn < 0 ? lines : lines.slice(0, torn)).join('\n')
}

/**
 * The files a list counts on that may be made again, empty: the spare ones, and those taken into use since
 * the list was last written as a whole (what they held is in Postgres' own log). A file that already held
 * something then is not among them: made anew, its loss would go unnoticed.
 */
export function replaceable(list: string): Set<string> {
  const lines = list.split('\n')
  const { root, pool } = JSON.parse(lines[0]) as { root: object; pool: string[] }
  const names = new Set<string>(pool)
  const held = new Set([...JSON.stringify(root).matchAll(FILE)].map((m) => m[1]))
  for (const line of lines.slice(1)) {
    const gone = line.startsWith('{"opp":"deletePoolFile"')
    for (const [, name] of line.matchAll(FILE)) {
      if (gone) names.delete(name)
      else if (!held.has(name)) names.add(name)
    }
  }
  return names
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
  const list = readable(found) ?? readable(await text(dir, COPY))
  const there = new Map<string, FileSystemFileHandle>()
  for await (const [name, h] of data as unknown as AsyncIterable<[string, FileSystemFileHandle]>) there.set(name, h)
  if (list === null) {
    // Nothing written yet: the very first start broke off, PGlite may begin. With something in the files it
    // would begin just the same, on top of a diary nobody can find any more. An error is better.
    for (const h of there.values()) if ((await h.getFile()).size > 0) throw new ListLostError('the list of the database files is lost')
    return
  }
  if (list !== found) await put(dir, LIST, list)
  for (const name of replaceable(list)) if (!there.has(name)) await data.getFileHandle(name, { create: true })
}

export class SafeFs extends OpfsAhpFS {
  #dir: () => Promise<FileSystemDirectoryHandle>
  constructor(name: string, options: ConstructorParameters<typeof OpfsAhpFS>[1]) {
    super(name, options)
    this.#dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name)
  }
  /** PGlite empties the list and writes it anew: the copy is complete on the disk before that begins. */
  override async checkpointState(): Promise<void> {
    await put(await this.#dir(), COPY, JSON.stringify(this.state))
    await super.checkpointState()
  }
}
