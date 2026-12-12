import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/client/api'
import { getStackRevision, noteStackMutation, subscribeStackRevision } from '@/lib/client/stackSource'

afterEach(() => vi.unstubAllGlobals())

describe('stack revision', () => {
  it('bumps only for writes that can change the reminders', () => {
    const before = getStackRevision()
    const heard = vi.fn()
    const off = subscribeStackRevision(heard)
    noteStackMutation('GET', '/api/v1/stack')
    noteStackMutation('POST', '/api/v1/intakes')
    noteStackMutation('PATCH', '/api/v1/diary/entries/1')
    expect(getStackRevision()).toBe(before)
    noteStackMutation('PATCH', '/api/v1/stack/abc')
    noteStackMutation('PUT', '/api/v1/supplements/abc')
    expect(getStackRevision()).toBe(before + 2)
    expect(heard).toHaveBeenCalledTimes(2)
    off()
    noteStackMutation('DELETE', '/api/v1/stack/abc')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('bumps after a stack write commits, not while it is in flight', async () => {
    let release!: (r: Response) => void
    const gate = new Promise<Response>((r) => {
      release = r
    })
    vi.stubGlobal('fetch', vi.fn(() => gate))
    const before = getStackRevision()
    const write = api('/api/v1/stack/abc', { method: 'PATCH', body: {} })
    await Promise.resolve()
    expect(getStackRevision()).toBe(before)
    release(new Response('{}', { status: 200 }))
    await write
    expect(getStackRevision()).toBe(before + 1)
  })

  it('does not bump when the write fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"code":"nope"}}', { status: 400 })))
    const before = getStackRevision()
    await expect(api('/api/v1/stack/abc', { method: 'PATCH', body: {} })).rejects.toBeTruthy()
    expect(getStackRevision()).toBe(before)
  })
})
