// The /mcp endpoint at the HTTP and protocol level, driven by the official SDK client in both
// protocol eras: who gets in, what a refused client is told, and that the server introduces itself.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { APP, enableMcp, mcpClient, mcpToken } from '../mcp-helpers'
import { DELETE as mcpDelete, GET as mcpGet, OPTIONS as mcpOptions, POST as mcpPost } from '@/app/mcp/route'
import { mcpConfigWarning } from '@/modules/mcp/config'
import { apiTokens } from '@/db/schema'
import { createToken } from '@/modules/integration/service'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } }
const post = (headers: Record<string, string>, body: unknown = init) =>
  mcpPost(new Request(APP + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) }))

beforeAll(async () => {
  enableMcp()
  h = await freshDb()
  alice = await signUp('alice')
})
afterAll(async () => {
  process.env = { ...env }
  resetConfig()
  await h.close()
})
beforeEach(() => resetRateLimits())

describe('who gets in', () => {
  it('without a token: 401 with the challenge Claude and ChatGPT start their sign-in from', async () => {
    const r = await post({})
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toBe(`Bearer realm="openNutrition", resource_metadata="${APP}/.well-known/oauth-protected-resource/mcp", scope="nutrition:read"`)
  })

  it('with an unknown token: 401 invalid_token', async () => {
    const r = await post({ authorization: 'Bearer on_nope' })
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  it('a personal token (openGym, coach links) is not an assistant token', async () => {
    const { token } = await createToken(h.db, alice.id, { name: 'gym', scopes: ['summary:read'] })
    expect((await post({ authorization: `Bearer ${token}` })).status).toBe(401)
  })

  it('a session cookie is not enough either', async () => {
    expect((await post({ cookie: alice.cookie })).status).toBe(401)
  })

  it('a browser page from another origin is refused (DNS rebinding); the app\'s own origin passes', async () => {
    const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
    expect((await post({ authorization: `Bearer ${t.access_token}`, origin: 'https://evil.example.com' })).status).toBe(403)
    expect((await post({ authorization: `Bearer ${t.access_token}`, origin: APP })).status).toBe(200)
  })

  it('GET and DELETE are not used by this stateless endpoint', async () => {
    const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
    const auth = { authorization: `Bearer ${t.access_token}` }
    expect((await mcpGet(new Request(APP + '/mcp', { headers: auth }))).status).toBe(405)
    expect((await mcpDelete(new Request(APP + '/mcp', { method: 'DELETE', headers: auth }))).status).toBe(405)
  })

  it('a revoked connection stops at the next request', async () => {
    const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
    expect((await post({ authorization: `Bearer ${t.access_token}` })).status).toBe(200)
    await h.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.audience, APP + '/mcp'))
    expect((await post({ authorization: `Bearer ${t.access_token}` })).status).toBe(401)
  })

  it('requests without a token always get the sign-in challenge, never a rate limit', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 40; i++) statuses.push((await post({})).status)
    expect(new Set(statuses)).toEqual(new Set([401]))
  })

  it('too many refused tokens from one address are slowed down', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 32; i++) statuses.push((await post({ authorization: 'Bearer on_wrong' })).status)
    expect(statuses.at(-1)).toBe(429)
  })

  it('with MCP off the endpoint is not there', async () => {
    process.env.MCP_ENABLED = 'false'
    resetConfig()
    expect((await post({})).status).toBe(404)
    enableMcp()
  })
})

describe('browser clients on an allowed origin (MCP Inspector)', () => {
  const INSPECTOR = 'http://localhost:6274'
  beforeAll(() => {
    process.env.MCP_ALLOWED_ORIGINS = INSPECTOR
    resetConfig()
  })
  afterAll(() => {
    delete process.env.MCP_ALLOWED_ORIGINS
    resetConfig()
  })

  it('the preflight is answered for that origin only', async () => {
    const ok = await mcpOptions(new Request(APP + '/mcp', { method: 'OPTIONS', headers: { origin: INSPECTOR, 'access-control-request-method': 'POST' } }))
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/authorization/i)
    expect(ok.headers.get('access-control-allow-headers')).toMatch(/mcp-protocol-version/i)
    const no = await mcpOptions(new Request(APP + '/mcp', { method: 'OPTIONS', headers: { origin: 'https://evil.example.com' } }))
    expect(no.status).toBe(403)
    expect(no.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('answers, the 401 challenge included, are readable by that origin', async () => {
    const r = await post({ origin: INSPECTOR })
    expect(r.status).toBe(401)
    expect(r.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
    expect(r.headers.get('access-control-expose-headers')).toMatch(/www-authenticate/i)
    const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
    const ok = await post({ origin: INSPECTOR, authorization: `Bearer ${t.access_token}` })
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(INSPECTOR)
  })
})

describe('startup', () => {
  it('warns when MCP is switched on on a server without sign-in', () => {
    process.env.MCP_ENABLED = 'true'
    process.env.LOGIN_REQUIRED = 'false'
    resetConfig()
    expect(mcpConfigWarning()).toMatch(/LOGIN_REQUIRED=false/)
    process.env.LOGIN_REQUIRED = 'true'
    resetConfig()
    expect(mcpConfigWarning()).toBeNull()
    delete process.env.LOGIN_REQUIRED
    enableMcp()
  })
})

describe('the protocol, both eras', () => {
  for (const era of ['legacy', 'modern'] as const) {
    it(`${era}: introduces itself with instructions and lists tools`, async () => {
      const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
      const client = await mcpClient(mcpPost, t.access_token, era)
      expect(client.getServerVersion()).toMatchObject({ name: 'opennutrition', title: 'openNutrition' })
      expect(client.getInstructions()).toMatch(/unknown/i)
      const tools = await client.listTools()
      expect(Array.isArray(tools.tools)).toBe(true)
      await client.close()
    })
  }
})

describe('unchanged app', () => {
  it('the session API still works next to it', async () => {
    const { GET: me } = await import('@/app/api/v1/me/route')
    expect((await call(me, 'GET', '/x', { cookie: alice.cookie })).status).toBe(200)
  })
})
