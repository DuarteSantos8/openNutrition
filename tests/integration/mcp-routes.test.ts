// The OAuth routes as a client and a browser meet them: off means not there (404), on means the
// discovery documents, registration, authorize -> consent -> code, token (form or JSON, client id
// in Basic too), revocation, and rate limits for callers without a session.
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { POST as register, OPTIONS as registerOptions } from '@/app/api/oauth/register/route'
import { GET as authorize } from '@/app/api/oauth/authorize/route'
import { POST as token } from '@/app/api/oauth/token/route'
import { POST as revokeRoute } from '@/app/api/oauth/revoke/route'
import { GET as prm } from '@/app/api/oauth/metadata/resource/route'
import { GET as asm } from '@/app/api/oauth/metadata/server/route'
import { GET as connectView } from '@/app/api/v1/connect/[id]/route'
import { POST as connectApprove } from '@/app/api/v1/connect/[id]/approve/route'
import { POST as connectDeny } from '@/app/api/v1/connect/[id]/deny/route'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

const APP = 'https://food.example.com'
const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>

const enable = (on: boolean) => {
  process.env.APP_URL = APP
  process.env.MCP_ENABLED = on ? 'true' : 'false'
  resetConfig()
}
const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}
const form = (handler: typeof token, body: Record<string, string>, headers: Record<string, string> = {}) =>
  handler(new Request(APP + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) }))

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
})
afterAll(async () => {
  process.env = { ...env }
  resetConfig()
  await h.close()
})
beforeEach(() => resetRateLimits())

describe('with MCP off (the default)', () => {
  beforeAll(() => enable(false))
  it('every OAuth and consent route answers 404', async () => {
    const id = '00000000-0000-0000-0000-000000000000'
    const results = [
      await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } }),
      await call(authorize, 'GET', '/api/oauth/authorize?client_id=x'),
      await call(token, 'POST', '/api/oauth/token', { body: { grant_type: 'refresh_token' } }),
      await call(revokeRoute, 'POST', '/api/oauth/revoke', { body: { token: 'x' } }),
      await call(prm, 'GET', '/.well-known/oauth-protected-resource/mcp'),
      await call(asm, 'GET', '/.well-known/oauth-authorization-server'),
      await call(connectView, 'GET', '/x', { cookie: alice.cookie, params: { id } }),
      await call(connectApprove, 'POST', '/x', { cookie: alice.cookie, params: { id }, body: { scopes: ['nutrition:read'], days: 90 } }),
      await call(connectDeny, 'POST', '/x', { cookie: alice.cookie, params: { id }, body: {} }),
    ]
    expect(results.map((r) => r.status)).toEqual(Array(9).fill(404))
  })
})

describe('with MCP on', () => {
  beforeAll(() => enable(true))

  it('serves both discovery documents, readable from any origin', async () => {
    const r = await call(prm, 'GET', '/.well-known/oauth-protected-resource/mcp', { headers: { origin: 'http://localhost:6274' } })
    expect(r.status).toBe(200)
    expect(r.json.resource).toBe(APP + '/mcp')
    expect(r.headers.get('access-control-allow-origin')).toBe('*')
    const a = await call(asm, 'GET', '/.well-known/oauth-authorization-server')
    expect(a.json.issuer).toBe(APP)
  })

  it('answers the CORS preflight of browser-based clients', async () => {
    const r = await registerOptions()
    expect(r.status).toBe(204)
    expect(r.headers.get('access-control-allow-methods')).toContain('POST')
  })

  it('runs the whole sign-in: register, authorize, consent, code, token, revoke', async () => {
    const reg = await call(register, 'POST', '/api/oauth/register', { body: { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } })
    expect(reg.status).toBe(201)
    const clientId = reg.json.client_id
    const { verifier, challenge } = pkce()
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256', state: 's1', scope: 'nutrition:read nutrition:write', resource: APP + '/mcp' })
    const auth = await call(authorize, 'GET', '/api/oauth/authorize?' + q)
    expect(auth.status).toBe(302)
    const consentUrl = new URL(auth.headers.get('location')!)
    expect(consentUrl.origin).toBe(APP)
    const id = consentUrl.pathname.split('/').pop()!
    expect(consentUrl.pathname).toBe('/connect/' + id)

    const view = await call(connectView, 'GET', '/x', { cookie: alice.cookie, params: { id } })
    expect(view.json).toMatchObject({ client: { name: 'Claude', redirectHost: 'claude.ai' }, requested: ['nutrition:read', 'nutrition:write'] })
    const ok = await call(connectApprove, 'POST', '/x', { cookie: alice.cookie, params: { id }, body: { scopes: ['nutrition:read', 'nutrition:write'], days: 90 } })
    expect(ok.status).toBe(200)
    const back = new URL(ok.json.redirect)
    expect(back.searchParams.get('state')).toBe('s1')
    expect(back.searchParams.get('iss')).toBe(APP)

    const t = await form(token, { grant_type: 'authorization_code', code: back.searchParams.get('code')!, code_verifier: verifier, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', resource: APP + '/mcp' }, { authorization: 'Basic ' + Buffer.from(encodeURIComponent(clientId) + ':').toString('base64') })
    expect(t.status).toBe(200)
    expect(t.headers.get('cache-control')).toBe('no-store')
    const tj = await t.json()
    expect(tj).toMatchObject({ token_type: 'Bearer', scope: 'nutrition:read nutrition:write' })

    const rt = await form(token, { grant_type: 'refresh_token', refresh_token: tj.refresh_token, client_id: clientId })
    expect(rt.status).toBe(200)
    const rv = await form(revokeRoute, { token: (await rt.json()).refresh_token, client_id: clientId })
    expect(rv.status).toBe(200)
  })

  it('token errors are RFC 6749 JSON, never stored by a cache', async () => {
    const r = await form(token, { grant_type: 'authorization_code', code: 'nope', client_id: 'x', code_verifier: 'v'.repeat(43) })
    expect(r.status).toBe(400)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.json()).toMatchObject({ error: 'invalid_grant' })
    const j = await call(token, 'POST', '/api/oauth/token', { body: { grant_type: 'password' } })
    expect(j.json).toMatchObject({ error: 'unsupported_grant_type' })
  })

  it('an unknown client gets an error page and no redirect', async () => {
    const r = await call(authorize, 'GET', '/api/oauth/authorize?client_id=onc_nope&redirect_uri=https%3A%2F%2Fevil.example.com%2Fcb')
    expect(r.status).toBe(400)
    expect(r.headers.get('location')).toBeNull()
    expect(r.headers.get('content-type')).toContain('text/html')
    expect(String(r.json)).not.toContain('<script')
  })

  it('consent is for a signed-in person only, never for a token', async () => {
    const id = '00000000-0000-0000-0000-000000000000'
    expect((await call(connectView, 'GET', '/x', { params: { id } })).status).toBe(401)
    expect((await call(connectApprove, 'POST', '/x', { params: { id }, headers: { authorization: 'Bearer on_x' }, body: { scopes: [], days: 90 } })).status).toBe(401)
  })

  it('approve from another site is refused (same-origin check)', async () => {
    const id = '00000000-0000-0000-0000-000000000000'
    const r = await call(connectApprove, 'POST', '/x', { cookie: alice.cookie, params: { id }, headers: { origin: 'https://evil.example.com', host: 'food.example.com' }, body: { scopes: ['nutrition:read'], days: 90 } })
    expect(r.status).toBe(403)
  })

  it('a flood of registrations does not block a valid token request from the same address', async () => {
    for (let i = 0; i < 40; i++) await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://flood.example.com/cb'] } })
    const reg = await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] } })
    expect(reg.status).toBe(429)
    const { mcpToken } = await import('../mcp-helpers')
    const t = await mcpToken(h.db, alice.id, ['nutrition:read'])
    const r = await form(token, { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.client_id })
    expect(r.status).toBe(200)
  })

  it('failed token requests are limited per address', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 32; i++) statuses.push((await form(token, { grant_type: 'refresh_token', refresh_token: 'onr_wrong', client_id: 'onc_x' })).status)
    expect(statuses.slice(0, 30).every((s) => s === 400)).toBe(true)
    expect(statuses.at(-1)).toBe(429)
  })

  it('refuses oversized bodies on the OAuth routes', async () => {
    const big = JSON.stringify({ redirect_uris: ['https://a.example.com/cb'], client_name: 'x'.repeat(20_000) })
    const r = await register(new Request(APP + '/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(big.length) }, body: big }))
    expect(r.status).toBe(413)
  })

  it('limits registrations per address', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } })).status)
    expect(statuses.slice(0, 30).every((s) => s === 201)).toBe(true)
    expect(statuses[30]).toBe(429)
  })
})
