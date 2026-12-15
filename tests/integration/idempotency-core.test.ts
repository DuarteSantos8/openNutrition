// runOnce: the idempotency rules of once(), usable without an HTTP request (the MCP tools use it).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { once, runOnce } from '@/server/idempotency'

let h: Awaited<ReturnType<typeof freshDb>>
let userId: string
let other: string

beforeAll(async () => {
  h = await freshDb()
  userId = (await signUp('idem')).id
  other = (await signUp('idem-other')).id
})
afterAll(() => h.close())

describe('runOnce', () => {
  it('runs once and replays the stored answer for the same key', async () => {
    let runs = 0
    const fn = async () => ({ status: 201, body: { n: ++runs } })
    const a = await runOnce(h.db, userId, 'mcp:test:k1', fn)
    const b = await runOnce(h.db, userId, 'mcp:test:k1', fn)
    expect(a).toEqual({ status: 201, body: { n: 1 }, replayed: false })
    expect(b).toEqual({ status: 201, body: { n: 1 }, replayed: true })
    expect(runs).toBe(1)
  })

  it('keeps keys per user', async () => {
    const r = await runOnce(h.db, other, 'mcp:test:k1', async () => ({ status: 200, body: 'mine' }))
    expect(r.replayed).toBe(false)
    expect(r.body).toBe('mine')
  })

  it('lets only one of two concurrent calls with the same key run', async () => {
    let runs = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = async () => {
      runs++
      await gate
      return { status: 201, body: 'done' }
    }
    const first = runOnce(h.db, userId, 'mcp:test:k2', slow)
    await new Promise((r) => setTimeout(r, 20))
    await expect(runOnce(h.db, userId, 'mcp:test:k2', slow)).rejects.toMatchObject({ status: 409, code: 'in_progress' })
    release()
    await first
    expect(runs).toBe(1)
  })

  it('forgets a failed attempt so a retry can succeed', async () => {
    await expect(runOnce(h.db, userId, 'mcp:test:k3', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    const r = await runOnce(h.db, userId, 'mcp:test:k3', async () => ({ status: 200, body: 'ok' }))
    expect(r).toEqual({ status: 200, body: 'ok', replayed: false })
  })

  it('does not store a non-2xx answer', async () => {
    await runOnce(h.db, userId, 'mcp:test:k4', async () => ({ status: 400, body: 'no' }))
    const r = await runOnce(h.db, userId, 'mcp:test:k4', async () => ({ status: 200, body: 'yes' }))
    expect(r.body).toBe('yes')
  })
  it('an Idempotency-Key that looks like an assistant\'s key never replays the assistant\'s answer on a REST route', async () => {
    await runOnce(h.db, userId, 'mcp:log_quick_entry:abcdefgh', async () => ({ status: 200, body: { from: 'mcp' } }))
    const req = new Request('http://localhost/api/v1/diary/entries', { method: 'POST', headers: { 'idempotency-key': 'mcp:log_quick_entry:abcdefgh' } })
    const res = await once(req, h.db, userId, async () => new Response(JSON.stringify({ from: 'rest' }), { status: 201 }))
    expect(await res.json()).toEqual({ from: 'rest' })
  })
})
