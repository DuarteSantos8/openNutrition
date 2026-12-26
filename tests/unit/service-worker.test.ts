// The service worker shows the last copy when there is no connection, and also when a proxy answers for a server
// that is away. An error the server itself names is passed on as it is.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const DAY = 'https://food.example.test/api/v1/diary/2026-05-01'
const HOME = 'https://food.example.test/'

function worker() {
  const stores = new Map<string, Map<string, Response>>()
  const key = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, HOME).href
  const open = async (name: string) => {
    const m = stores.get(name) ?? stores.set(name, new Map()).get(name)!
    return { match: async (r: string | { url: string }) => m.get(key(r))?.clone(), put: async (r: string | { url: string }, res: Response) => void m.set(key(r), res) }
  }
  const on: Record<string, (e: unknown) => void> = {}
  let answer: () => Promise<Response> = async () => new Response()
  const self = { location: new URL(HOME), addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f), registration: {}, clients: {} }
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches: { open, match: async () => undefined, delete: async (k: string) => stores.delete(k) }, fetch: () => answer(), URL, Response, Headers, console, Promise, setTimeout })
  return {
    server: (f: () => Promise<Response>) => (answer = f),
    async get(url: string, mode = 'cors') {
      let out: Promise<Response> | undefined
      on.fetch({ request: { url, method: 'GET', mode }, respondWith: (p: Promise<Response>) => (out = p) })
      const res = await out!
      return [res.status, await res.text(), ...(res.headers.has('x-kept-copy') ? ['kept'] : [])]
    },
  }
}

describe('service worker', () => {
  it.each([[DAY, 'cors', ['kept']], [HOME, 'navigate', []]] as const)('%s: the last copy while the server is away, and it says so', async (url, mode, mark) => {
    const sw = worker()
    sw.server(async () => new Response('<html>Bad gateway</html>', { status: 502 }))
    expect(await sw.get(url, mode)).toEqual([502, '<html>Bad gateway</html>']) // nothing kept yet
    sw.server(async () => new Response('good'))
    expect(await sw.get(url, mode)).toEqual([200, 'good'])
    for (const [status, body] of [[502, '<html>Bad gateway</html>'], [503, '{"error":{"code":503}}'], [521, 'error code: 521']] as const) {
      sw.server(async () => new Response(body, { status }))
      expect(await sw.get(url, mode)).toEqual([200, 'good', ...mark])
    }
    sw.server(async () => Promise.reject(new TypeError('network')))
    expect(await sw.get(url, mode)).toEqual([200, 'good', ...mark])
  })

  it('the server’s own errors stay errors', async () => {
    const sw = worker()
    sw.server(async () => new Response('good'))
    await sw.get(DAY)
    for (const [status, body] of [[500, '{"error":{"code":"internal"}}'], [503, '{"error":{"code":"busy"}}'], [401, '{"error":{"code":"unauthenticated"}}']] as const) {
      sw.server(async () => new Response(body, { status }))
      expect(await sw.get(DAY)).toEqual([status, body])
    }
  })

  it('a session that ended takes its days along', async () => {
    const sw = worker()
    sw.server(async () => new Response('good'))
    await sw.get(DAY)
    sw.server(async () => new Response('{"error":{"code":"unauthenticated"}}', { status: 401 }))
    await sw.get(DAY)
    sw.server(async () => new Response('<html>Bad gateway</html>', { status: 502 }))
    expect(await sw.get(DAY)).toEqual([502, '<html>Bad gateway</html>'])
  })
})
