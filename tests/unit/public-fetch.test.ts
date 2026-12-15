// fetchPublicText's redirect and size rules, with node:https replaced by a scripted server.
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Scripted = { status: number; location?: string; body?: string }
const script: Scripted[] = []
const seen: string[] = []

vi.mock('node:https', () => {
  const get = (url: URL, _opts: unknown, cb: (res: EventEmitter) => void) => {
    seen.push(url.toString())
    const step = script.shift() ?? { status: 500 }
    const res = Object.assign(new EventEmitter(), {
      statusCode: step.status,
      headers: step.location ? { location: step.location } : {},
      resume: () => {},
      destroy: () => {},
    })
    const req = new EventEmitter()
    queueMicrotask(() => {
      cb(res)
      if (step.status < 300 || step.status >= 400) {
        if (step.body) res.emit('data', Buffer.from(step.body))
        res.emit('end')
      }
    })
    return req
  }
  return { default: { get }, get }
})

afterEach(() => {
  script.length = 0
  seen.length = 0
})

describe('fetchPublicText', () => {
  it('follows a redirect by default', async () => {
    const { fetchPublicText } = await import('@/server/publicFetch')
    script.push({ status: 302, location: 'https://b.example.com/x' }, { status: 200, body: 'hello' })
    const r = await fetchPublicText('https://a.example.com/x')
    expect(r).toEqual({ url: 'https://b.example.com/x', text: 'hello' })
  })

  it('refuses any redirect with maxRedirects 0', async () => {
    const { fetchPublicText } = await import('@/server/publicFetch')
    script.push({ status: 302, location: 'https://b.example.com/x' }, { status: 200, body: 'hello' })
    await expect(fetchPublicText('https://a.example.com/x', { maxRedirects: 0 })).rejects.toMatchObject({ status: 502, code: 'fetch_failed' })
    expect(seen).toEqual(['https://a.example.com/x'])
  })

  it('refuses a body over maxBytes when strictSize is set, instead of cutting it', async () => {
    const { fetchPublicText } = await import('@/server/publicFetch')
    script.push({ status: 200, body: 'x'.repeat(50) })
    await expect(fetchPublicText('https://a.example.com/x', { maxBytes: 10, strictSize: true })).rejects.toMatchObject({ status: 502, code: 'too_large' })
  })
})
