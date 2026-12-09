// The page side of "Sync with my server" (src/lib/client/deviceSync.ts) with the worker and the server
// faked: which connection a failed round is recorded on, and what screens hear after a round.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { path: string; body: unknown }
const worker = vi.hoisted(() => ({ calls: [] as Call[], answers: {} as Record<string, () => unknown> }))
vi.mock('@/lib/client/transport', () => ({
  apiFetch: async (path: string, init?: { body?: string }) => {
    worker.calls.push({ path, body: init?.body ? JSON.parse(init.body) : undefined })
    const answer = worker.answers[path]
    return answer ? answer() : new Response(JSON.stringify({ ok: true }), { status: 200 })
  },
}))
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const outbox = (pairing: string) => ({ pairing, server: 'https://b.example', token: 't', serverCursor: null, cursor: '1', batches: [{ changes: [], refs: {} }] })
const errors = () => worker.calls.filter((c) => c.path === '/api/local/sync/error').map((c) => c.body)

const { syncNow, SYNC_EVENT, UNREACHABLE } = await import('@/lib/client/deviceSync')
const events: { applied: number }[] = []

beforeEach(() => {
  worker.calls = []
  events.length = 0
  const w = new EventTarget()
  w.addEventListener(SYNC_EVENT, (e) => events.push((e as CustomEvent).detail))
  vi.stubGlobal('window', w)
  worker.answers = { '/api/local/sync': () => json({ connected: true, pairing: 'pairing-a' }) }
})
afterEach(() => vi.unstubAllGlobals())

describe('a sync round on the phone', () => {
  it('a server failure is recorded on the connection the outbox used, even when another was made after the status was read', async () => {
    worker.answers['/api/local/sync/outbox'] = () => json(outbox('pairing-b'))
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(syncNow()).rejects.toThrow()
    expect(errors()).toEqual([{ message: UNREACHABLE, pairing: 'pairing-b' }])
    expect(events).toEqual([expect.objectContaining({ applied: 0 })])
  })

  it('a failure before the outbox answers is recorded on the connection of the status', async () => {
    worker.answers['/api/local/sync/outbox'] = () => json({ error: { code: 'busy', message: 'try again' } }, 500)
    await expect(syncNow()).rejects.toThrow()
    expect(errors()).toEqual([{ message: 'try again', pairing: 'pairing-a' }])
  })

  it('a round that brought records tells the screens how many, so they reload (AppProvider listens)', async () => {
    worker.answers['/api/local/sync/outbox'] = () => json(outbox('pairing-a'))
    worker.answers['/api/local/sync/inbox'] = () => json({ applied: 3 })
    vi.stubGlobal('fetch', async () => json({ applied: 0, rejected: [], replaced: [], refs: { foods: [], supplements: [] } }))
    await syncNow()
    expect(worker.calls.find((c) => c.path === '/api/local/sync/inbox')?.body).toMatchObject({ pairing: 'pairing-a' })
    expect(errors()).toEqual([])
    expect(events).toEqual([expect.objectContaining({ applied: 3 })])
  })
})
