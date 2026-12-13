// The worker's /api/local/sync routes (local/sync.ts) with the phone's database swapped for a test one:
// a refusal from the sync module keeps its status and code, so the page can tell a stale round apart.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDb } from '@/db'
import { users } from '@/db/schema'
import { DEFAULT_SETTINGS } from '@/modules/account/service'
import { connect, disconnect, outbox } from '@/modules/sync/device'
import type { User } from '@/server/session'

const box: { db?: Awaited<ReturnType<typeof createDb>> } = {}
vi.mock('../../local/shims/db', () => ({ getDb: async () => box.db!.db }))
const { syncRoute } = await import('../../local/sync')

let me: User
const req = (method: string, path: string, data?: unknown) =>
  syncRoute({ id: 1, method, url: path, headers: [], body: data === undefined ? null : (new TextEncoder().encode(JSON.stringify(data)).buffer as ArrayBuffer) }, new URL('http://local' + path))

beforeAll(async () => {
  box.db = await createDb('pglite:memory', { migrate: true })
  ;[me] = await box.db.db.insert(users).values({ email: 'local@opennutrition.invalid', displayName: 'You', role: 'admin', settings: { ...DEFAULT_SETTINGS } }).returning()
}, 120_000)
afterAll(() => box.db?.close())

describe('/api/local/sync', () => {
  it('outbox when not connected: 409 not_connected', async () => {
    const r = (await req('GET', '/api/local/sync/outbox'))!
    expect(r.status).toBe(409)
    expect((await r.json()).error.code).toBe('not_connected')
  })

  it('outbox gives the server, token and pairing of one connection; an inbox of an earlier one is 409 stale', async () => {
    await connect(box.db!.db, { server: 'https://a.example', token: 'token-aaaaaaaaaa', serverUserId: crypto.randomUUID() })
    const o = await (await req('GET', '/api/local/sync/outbox'))!.json()
    expect(o).toMatchObject({ server: 'https://a.example', token: 'token-aaaaaaaaaa', serverCursor: null })
    expect(o.pairing).toBe((await outbox(box.db!.db, me)).pairing)
    await disconnect(box.db!.db)
    await connect(box.db!.db, { server: 'https://b.example', token: 'token-bbbbbbbbbb', serverUserId: crypto.randomUUID() })
    const pulled = { cursor: '1', full: true, changes: {}, deleted: {}, refs: { foods: [], supplements: [] } }
    const r = (await req('POST', '/api/local/sync/inbox', { pairing: o.pairing, sentCursor: o.cursor, pushed: [], pulled }))!
    expect(r.status).toBe(409)
    expect((await r.json()).error.code).toBe('stale')
    const state = await (await req('GET', '/api/local/sync'))!.json()
    expect(state).toMatchObject({ connected: true, server: 'https://b.example', serverCursor: null, lastError: null })
  })

  it('an error from a round of an earlier connection is not written onto the new one, nor brings back a stopped one', async () => {
    await connect(box.db!.db, { server: 'https://c.example', token: 'token-cccccccccc', serverUserId: crypto.randomUUID() })
    const before = await (await req('GET', '/api/local/sync'))!.json()
    await req('POST', '/api/local/sync/error', { message: 'unreachable', pairing: 'an-earlier-pairing' })
    expect((await (await req('GET', '/api/local/sync'))!.json()).lastError).toBeNull()
    await req('POST', '/api/local/sync/error', { message: 'unreachable', pairing: before.pairing })
    expect((await (await req('GET', '/api/local/sync'))!.json()).lastError).toBe('unreachable')
    await disconnect(box.db!.db)
    await req('POST', '/api/local/sync/error', { message: 'unreachable', pairing: before.pairing })
    expect(await (await req('GET', '/api/local/sync'))!.json()).toEqual({ connected: false })
  })

  it('an inbox after stop syncing is 409 not_connected and leaves the phone disconnected', async () => {
    await connect(box.db!.db, { server: 'https://d.example', token: 'token-dddddddddd', serverUserId: crypto.randomUUID() })
    const o = await (await req('GET', '/api/local/sync/outbox'))!.json()
    await disconnect(box.db!.db)
    const pulled = { cursor: '7', full: true, changes: {}, deleted: {}, refs: { foods: [], supplements: [] } }
    const r = (await req('POST', '/api/local/sync/inbox', { pairing: o.pairing, sentCursor: o.cursor, pushed: [], pulled }))!
    expect(r.status).toBe(409)
    expect((await r.json()).error.code).toBe('not_connected')
    expect(await (await req('GET', '/api/local/sync'))!.json()).toEqual({ connected: false })
  })
})
