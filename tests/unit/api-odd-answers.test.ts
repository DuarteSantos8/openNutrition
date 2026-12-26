// Something between the app and its server (a proxy, a login page) can answer in the server's place.
// Such an answer is an error with a readable code, never data a screen then falls over.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/lib/client/api'

const answers = (status: number, body: string | null) => vi.stubGlobal('fetch', async () => new Response(body, { status }))
const failure = () => api('/api/v1/foods/external-search', { body: { provider: 'off', q: 'pizza' } }).then(() => null, (e: unknown) => e as ApiError)

afterEach(() => vi.unstubAllGlobals())

describe('api with an answer that is not the server’s', () => {
  it.each([
    ['a page with status 200', 200, '<html>Sign in</html>', 'bad_answer'],
    ['an error with a number as its status', 403, '{"status":403,"error":"Forbidden"}', 'http_403'],
    ['an error with a number as its code', 502, '{"error":{"code":502}}', 'server_away'],
    ['a proxy page for a server that restarts', 503, '<html>Service Unavailable</html>', 'server_away'],
    ['Cloudflare without the server', 521, 'error code: 521', 'server_away'],
    ['our own server about another service', 502, '{"error":{"code":"provider_error","message":"x"}}', 'provider_error'],
    ['an error that is only text', 500, 'oops', 'http_500'],
  ])('%s', async (_n, status, body, code) => {
    answers(status, body)
    const e = await failure()
    expect(e).toBeInstanceOf(ApiError)
    expect(e!.code).toBe(code)
  })

  it('keeps an empty answer and our own codes as they are', async () => {
    answers(204, null)
    expect(await api('/api/v1/x')).toBeNull()
    answers(429, '{"error":{"code":"provider_rate_limited","message":"slow down"}}')
    expect(await failure()).toMatchObject({ code: 'provider_rate_limited', message: 'slow down' })
  })

  it('a connection that goes while the answer is on its way counts as no connection', async () => {
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"entry":'))
        c.error(new TypeError('network error'))
      },
    }), { status: 200 }))
    expect(await failure()).toMatchObject({ code: 'offline', offline: true })
  })
})
