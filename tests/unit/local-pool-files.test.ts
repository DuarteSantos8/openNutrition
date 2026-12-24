// The list of the on-phone database's files after a phone went off in the middle of something.
import { describe, expect, it } from 'vitest'
import { contents, ListLostError, mend, readable } from '../../local/shims/poolFs'

const A = '18f0a1b2c3d-00000001', B = '18f0a1b2c3d-00000002', C = '18f0a1b2c3d-00000003', D = '18f0a1b2c3d-00000004'
const node = (f: string) => ({ type: 'file', lastModified: 1, mode: 32768, backingFilename: f })
const state = JSON.stringify({ root: { type: 'directory', lastModified: 1, mode: 16384, children: { PG_VERSION: node(A) } }, pool: [B, C] })
const op = (opp: string, ...args: unknown[]) => JSON.stringify({ opp, args })

/** A folder on the phone: names and what is in them. */
function folder(files: Record<string, string>, data?: Record<string, string>) {
  const dir = (of: Record<string, string>, sub?: unknown) => ({
    getDirectoryHandle: async () => {
      if (!sub) throw Object.assign(new Error('no folder'), { name: 'NotFoundError' })
      return sub
    },
    getFileHandle: async (n: string, o?: { create?: boolean }) => {
      if (!(n in of)) {
        if (!o?.create) throw Object.assign(new Error('no file'), { name: 'NotFoundError' })
        of[n] = ''
      }
      return handle(of, n)
    },
    async *[Symbol.asyncIterator]() {
      for (const n of Object.keys(of)) yield [n, handle(of, n)]
    },
  })
  const handle = (of: Record<string, string>, n: string) => ({
    getFile: async () => ({ size: of[n].length, text: async () => of[n] }),
    createSyncAccessHandle: async () => ({
      truncate: (size: number) => void (of[n] = of[n].slice(0, size)),
      write: (d: Uint8Array) => ((of[n] += new TextDecoder().decode(d)), d.length),
      flush() {},
      close() {},
    }),
  })
  return dir(files, data && dir(data)) as unknown as FileSystemDirectoryHandle
}

describe('the list of the database files', () => {
  it('in order: nothing is touched', async () => {
    const files = { 'state.txt': state }, data = { [A]: '17', [B]: '', [C]: '' }
    await mend(folder(files, data))
    expect(files).toEqual({ 'state.txt': state })
    expect(data).toEqual({ [A]: '17', [B]: '', [C]: '' })
  })

  it('a spare file that never reached the disk is struck off the list', async () => {
    const files = { 'state.txt': `${state}\n${op('createPoolFile', D)}` }
    const data: Record<string, string> = { [A]: '17', [B]: '' }
    await mend(folder(files, data))
    expect(data).toEqual({ [A]: '17', [B]: '' })
    expect([...contents(files['state.txt']).spare]).toEqual([B])
  })

  it('a new file that never reached the disk gets an old spare one instead', async () => {
    const files = { 'state.txt': `${state}\n${op('createPoolFile', D)}\n${op('createFileNode', '/base/1', node(D))}` }
    const data: Record<string, string> = { [A]: '17', [B]: '', [C]: '' }
    await mend(folder(files, data))
    const { used, spare } = contents(files['state.txt'])
    expect(used.get('/base/1')).toBe(B)
    expect([...spare]).toEqual([C])
    expect(data).toEqual({ [A]: '17', [B]: '', [C]: '' })
  })

  it('one that held data and is gone is not replaced by an empty one', async () => {
    const data: Record<string, string> = { [B]: 'x', [C]: '' }
    await mend(folder({ 'state.txt': `${state}\n${op('setLastModified', '/PG_VERSION', 5)}\n${op('createFileNode', '/again', node(A))}` }, data))
    expect(Object.keys(data)).toEqual([B, C])
  })

  it('one that Postgres makes again by itself is struck off, however long it was there', async () => {
    const cache = JSON.stringify({ root: { type: 'directory', lastModified: 1, mode: 16384, children: { PG_VERSION: node(A), 'pg_internal.init': node(D), '1249_vm': node(C), 1249: node('18f0a1b2c3d-00000005') } }, pool: [B] })
    const files = { 'state.txt': cache }
    await mend(folder(files, { [A]: '17', [B]: '' }))
    const { used, spare } = contents(files['state.txt'])
    expect([...used.keys()].sort()).toEqual(['/1249', '/PG_VERSION'])
    expect([...spare]).toEqual([B])
  })

  it('follows what happened to the files since the list was written', () => {
    const after = (...ops: string[]) => {
      const { used, spare } = contents([state, ...ops].join('\n'))
      return [Object.fromEntries(used), [...spare].sort()]
    }
    expect(after(op('deletePoolFile', C))).toEqual([{ '/PG_VERSION': A }, [B]])
    expect(after(op('createFileNode', '/base/1', node(B)))).toEqual([{ '/PG_VERSION': A, '/base/1': B }, [C]])
    expect(after(op('unlink', '/PG_VERSION'))).toEqual([{}, [A, B, C]])
    expect(after(op('createFileNode', '/new', node(B)), op('rename', '/new', '/PG_VERSION'))).toEqual([{ '/PG_VERSION': B }, [A, C]])
    expect(after(op('createFileNode', '/x/1', node(B)), op('rename', '/x', '/y'))).toEqual([{ '/PG_VERSION': A, '/y/1': B }, [C]])
  })

  it('a spare file with old contents is emptied, one in use is not touched', async () => {
    const data: Record<string, string> = { [A]: '17', [B]: 'old', [C]: 'new' }
    await mend(folder({ 'state.txt': `${state}\n${op('createFileNode', '/base/1', node(C))}` }, data))
    expect(data).toEqual({ [A]: '17', [B]: '', [C]: 'new' })
  })

  it('a torn last line is dropped, the rest stays', async () => {
    const good = `${state}\n${op('mkdir', '/x', {})}`
    const files = { 'state.txt': `${good}\n{"opp":"createFil` }
    await mend(folder(files, { [A]: '17', [B]: '', [C]: '' }))
    expect(files['state.txt']).toBe(good)
    // the last line arrived, what came after it did not
    expect(readable(`${good}\0\0\0`)).toBe(good)
    expect(readable(`${state}\0`)).toBe(state)
    expect(readable('\0\0')).toBeNull()
    expect(readable('')).toBeNull()
    expect(readable(state.slice(0, 40))).toBeNull()
  })

  it('an emptied list comes back from the copy', async () => {
    for (const broken of ['', state.slice(0, 50)]) {
      const files = { 'state.txt': broken, 'state.copy.txt': state }
      await mend(folder(files, { [A]: '17', [B]: '', [C]: '' }))
      expect(files['state.txt']).toBe(state)
    }
  })

  it('without list and copy: an error when there is data, a fresh start when there is none', async () => {
    await expect(mend(folder({ 'state.txt': '' }, { [A]: '17' }))).rejects.toThrow(ListLostError)
    await mend(folder({ 'state.txt': '' }, { [A]: '' }))
    await mend(folder({}))
  })
})
