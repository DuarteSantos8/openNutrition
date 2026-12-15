// MCP over HTTP: the OAuth routes, the token groundwork, the /mcp endpoint and the Settings API, one block each.
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest'
import { call, freshDb, signUp, runMigration } from '../helpers'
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
import { count, eq, like, sql } from 'drizzle-orm'
import { GET as summary } from '@/app/api/v1/integration/summary/route'
import { apiTokens, oauthClients, users } from '@/db/schema'
import { createToken } from '@/modules/integration/service'
import { issuer, mcpEnabled, resourceUrl, mcpConfigWarning } from '@/modules/mcp/config'
import { MCP_SCOPES, parseScopes } from '@/modules/mcp/scopes'
import { APP, enableMcp, loggedDb, mcpClient, mcpToken } from '../mcp-helpers'
import { DELETE as mcpDelete, GET as mcpGet, OPTIONS as mcpOptions, POST as mcpPost } from '@/app/mcp/route'
import { GET as list, POST as create } from '@/app/api/v1/me/assistants/route'
import { GET as tokens } from '@/app/api/v1/me/tokens/route'
import { DELETE as revoke } from '@/app/api/v1/me/tokens/[id]/route'
import { GET as exportRoute } from '@/app/api/v1/me/export/route'
import { POST as changePassword } from '@/app/api/v1/me/password/route'
import { verifyAccessToken } from '@/modules/mcp/oauth/tokens'
import { createAssistantToken, MAX_LOCAL_TOKENS } from '@/modules/mcp/assistants'
import { deleteAccount } from '@/modules/account/service'
import type { Db } from '@/db'

// The OAuth routes as a client and a browser meet them: off means not there (404), on means the
// discovery documents, registration, authorize -> consent -> code, token (form or JSON, client id
// in Basic too), revocation, and rate limits for callers without a session.
describe('OAuth routes', () => {
  const APP = 'https://food.example.com'
  const env = { ...process.env }
  let h: Awaited<ReturnType<typeof freshDb>>
  let alice: Awaited<ReturnType<typeof signUp>>

  const enable = (on: boolean) => {
    process.env.APP_URL = APP
    process.env.MCP_ENABLED = on ? 'true' : 'false'
    process.env.LOGIN_REQUIRED = 'true'
    resetConfig()
  }
  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url')
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
  }
  const form = (handler: typeof token, body: Record<string, string>, headers: Record<string, string> = {}) =>
    handler(new Request(APP + '/api/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body) }))

  beforeAll(async () => {
    enable(false)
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

    it('counts bytes, not characters, and stops reading a body with no Content-Length', async () => {
      // 10,000 characters, 20,000 bytes: under the limit as a string length, over it in bytes
      const wide = await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'], client_name: 'é'.repeat(10_000) } })
      expect(wide.status).toBe(400)

      let pulls = 0
      let cancelled = false
      const chunk = new Uint8Array(1024).fill(0x61)
      const stream = new ReadableStream<Uint8Array>({
        pull(c) {
          if (++pulls > 1000) c.close()
          else c.enqueue(chunk)
        },
        cancel() {
          cancelled = true
        },
      })
      const r = await token(new Request(APP + '/api/oauth/token', { method: 'POST', body: stream, duplex: 'half', headers: { 'content-type': 'application/x-www-form-urlencoded' } } as RequestInit))
      expect(r.status).toBe(400)
      expect(pulls).toBeLessThanOrEqual(20)
      expect(cancelled).toBe(true)
    })

    it('registration when the server is full answers 503 temporarily_unavailable', async () => {
      const [{ n }] = await h.db.select({ n: count() }).from(oauthClients)
      // clients registered just now: none of them can make room
      await h.db.insert(oauthClients).values(Array.from({ length: 500 - n }, (_, i) => ({ id: `onc_full${i}`, kind: 'dcr' as const, name: 'x', redirectUris: ['https://f.example.com/cb'] })))
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const r = await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } })
        expect(r.status).toBe(503)
        expect(r.json).toMatchObject({ error: 'temporarily_unavailable' })
        expect(r.headers.get('access-control-allow-origin')).toBe('*')
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^oauth: client registry full/))
      } finally {
        await h.db.delete(oauthClients).where(like(oauthClients.id, 'onc_full%'))
        warn.mockRestore()
      }
    })

    it('limits registrations per address: 20 an hour', async () => {
      const statuses: number[] = []
      for (let i = 0; i < 21; i++) statuses.push((await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } })).status)
      expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true)
      expect(statuses[20]).toBe(429)
      // still refused 59 minutes later; a new hour starts afresh
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(Date.now() + 59 * 60_000)
        expect((await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } })).status).toBe(429)
        vi.setSystemTime(Date.now() + 2 * 60_000)
        expect((await call(register, 'POST', '/api/oauth/register', { body: { redirect_uris: ['https://a.example.com/cb'] } })).status).toBe(201)
      } finally {
        vi.useRealTimers()
      }
    })
  })
})

// MCP groundwork: the switch, the addresses derived from APP_URL, the scopes, and how the existing
// token check treats tokens that belong to the MCP endpoint (audience) or have expired.
describe('switch, addresses, scopes and token checks', () => {
  let h: Awaited<ReturnType<typeof freshDb>>
  let u: Awaited<ReturnType<typeof signUp>>
  const env = { ...process.env }

  beforeAll(async () => {
    process.env.LOGIN_REQUIRED = 'true'
    resetConfig()
    h = await freshDb()
    u = await signUp('tok')
  })
  afterAll(async () => {
    process.env = { ...env }
    resetConfig()
    await h.close()
  })
  afterEach(() => {
    process.env = { ...env, LOGIN_REQUIRED: 'true' }
    resetConfig()
  })

  const read = (token: string) => call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${token}` } })

  describe('switch and addresses', () => {
    it('is off unless MCP_ENABLED is set', () => {
      process.env.LOGIN_REQUIRED = 'true'
      delete process.env.MCP_ENABLED
      resetConfig()
      expect(mcpEnabled()).toBe(false)
      process.env.MCP_ENABLED = 'true'
      resetConfig()
      expect(mcpEnabled()).toBe(true)
    })

    it('stays off on a server without sign-in', () => {
      process.env.MCP_ENABLED = 'true'
      process.env.LOGIN_REQUIRED = 'false'
      resetConfig()
      expect(mcpEnabled()).toBe(false)
    })

    it('derives the issuer and the MCP address from APP_URL', () => {
      process.env.APP_URL = 'https://food.example.com/'
      resetConfig()
      expect(issuer()).toBe('https://food.example.com')
      expect(resourceUrl()).toBe('https://food.example.com/mcp')
      process.env.APP_URL = 'https://example.com/nutrition'
      resetConfig()
      expect(resourceUrl()).toBe('https://example.com/nutrition/mcp')
    })
  })

  describe('scopes', () => {
    it('are the five agreed ones, in order', () => {
      expect(MCP_SCOPES).toEqual(['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'])
    })
    it('parse a space separated list, keep only known ones, no duplicates', () => {
      expect(parseScopes('nutrition:write  nutrition:read offline_access admin nutrition:read')).toEqual(['nutrition:read', 'nutrition:write'])
      expect(parseScopes(undefined)).toEqual([])
    })
  })

  describe('the existing token check', () => {
    it('still accepts a personal token', async () => {
      const { token } = await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
      expect((await read(token)).status).toBe(200)
    })

    it('refuses a token that belongs to the MCP endpoint, whatever its scopes', async () => {
      const { token, record } = await createToken(h.db, u.id, { name: 'assistant', scopes: ['summary:read'] })
      await h.db.update(apiTokens).set({ audience: 'https://food.example.com/mcp' }).where(eq(apiTokens.id, record.id))
      expect((await read(token)).status).toBe(401)
    })

    it('refuses an expired token', async () => {
      const { token, record } = await createToken(h.db, u.id, { name: 'old', scopes: ['summary:read'] })
      await h.db.update(apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, record.id))
      expect((await read(token)).status).toBe(401)
    })
  })

  describe('migration', () => {
    it('applies again after the rollback in docs/MCP.md, which removes assistant tokens and keeps personal ones', async () => {
      enableMcp()
      const owner = await signUp('rollback')
      const { record: kept } = await createToken(h.db, owner.id, { name: 'kept', scopes: ['summary:read'] })
      const assistant = await mcpToken(h.db, owner.id, ['nutrition:read'])
      expect(await h.db.select().from(apiTokens).where(eq(apiTokens.userId, owner.id))).toHaveLength(2)
      // the rollback exactly as docs/MCP.md gives it
      const doc = readFileSync(new URL('../../docs/MCP.md', import.meta.url), 'utf8')
      const block = doc.split('### Updating and going back')[1].match(/```sql\n([\s\S]*?)```/)![1]
      const stmts = block.replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)
      expect(stmts.some((x) => /^DELETE FROM api_tokens WHERE audience IS NOT NULL$/i.test(x))).toBe(true)
      const ledger = async () => {
        const r = await h.db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations where created_at = 1797337112356`)
        return (((r as unknown as { rows?: { n: number }[] }).rows ?? (r as unknown as { n: number }[]))[0]).n
      }
      expect(await ledger()).toBe(1) // 0022 is recorded as applied
      for (const stmt of stmts) await h.db.execute(sql.raw(stmt))
      expect(await ledger()).toBe(0) // the documented SQL takes it out, so the migrator runs it again
      await runMigration(h.db, '0022_mcp_oauth.sql')
      const rows = await h.db.select().from(apiTokens).where(eq(apiTokens.userId, owner.id))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: kept.id, name: 'kept', audience: null, clientId: null, expiresAt: null, grantExpiresAt: null })
      expect(await verifyAccessToken(h.db, assistant.access_token)).toBeNull()
    })
  })
})

// The /mcp endpoint at the HTTP and protocol level, driven by the official SDK client in both
// protocol eras: who gets in, what a refused client is told, and that the server introduces itself.
describe('the /mcp endpoint', () => {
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
})

// Settings, Connected apps, AI assistants: the person sees each assistant connection with what it
// may do and when it was last used, revokes it, and can make a token for local tools.
describe('Settings, AI assistants', () => {
  const env = { ...process.env }
  let h: Awaited<ReturnType<typeof freshDb>>
  let alice: Awaited<ReturnType<typeof signUp>>
  let bob: Awaited<ReturnType<typeof signUp>>

  beforeAll(async () => {
    enableMcp()
    h = await freshDb()
    alice = await signUp('alice')
    bob = await signUp('bob')
  })
  afterAll(async () => {
    process.env = { ...env }
    resetConfig()
    await h.close()
  })
  beforeEach(() => resetRateLimits()) // several tests sign up a person of their own

  describe('with MCP off', () => {
    it('there is nothing to list or create', async () => {
      process.env.MCP_ENABLED = 'false'
      resetConfig()
      expect((await call(list, 'GET', '/x', { cookie: alice.cookie })).status).toBe(404)
      expect((await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'x', scopes: ['nutrition:read'] } })).status).toBe(404)
    })
  })

  describe('with MCP on', () => {
    beforeAll(() => enableMcp())

    it('lists the address and each assistant connection with its permissions, not other tokens', async () => {
      const u = await signUp('listing')
      await mcpToken(h.db, u.id, ['nutrition:read', 'nutrition:write'], 30)
      await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
      await mcpToken(h.db, bob.id, ['nutrition:read'])
      const r = await call(list, 'GET', '/x', { cookie: u.cookie })
      expect(r.status).toBe(200)
      expect(r.json.endpoint).toBe(APP + '/mcp')
      expect(r.json.items).toHaveLength(1)
      expect(r.json.items[0]).toMatchObject({ name: 'Test assistant', kind: 'oauth', scopes: ['nutrition:read', 'nutrition:write'] })
      expect(r.json.items[0].expiresAt).toBeTruthy()
      expect(JSON.stringify(r.json)).not.toMatch(/tokenHash|refreshHash|token_hash/)
    })

    it('the personal token list no longer shows assistant connections twice', async () => {
      const u = await signUp('tokenlist')
      await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
      await mcpToken(h.db, u.id, ['nutrition:read'])
      expect((await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'CLI', scopes: ['nutrition:read'] } })).status).toBe(201)
      const r = await call(tokens, 'GET', '/x', { cookie: u.cookie })
      expect(r.status).toBe(200)
      expect(r.json.items.map((t: { name: string }) => t.name)).toEqual(['openGym'])
    })

    it('a token for local tools works at /mcp only, with read always included', async () => {
      const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Claude Code', scopes: ['nutrition:write'] } })
      expect(r.status).toBe(201)
      expect(r.json.token).toMatch(/^on_/)
      expect(r.json.record.scopes).toEqual(['nutrition:read', 'nutrition:write'])
      expect(await verifyAccessToken(h.db, r.json.token)).toMatchObject({ scopes: ['nutrition:read', 'nutrition:write'] })
      const s = await call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${r.json.token}` } })
      expect(s.status).toBe(401)
    })

    it('only assistant permissions can be put on such a token', async () => {
      const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'x', scopes: ['summary:read'] } })
      expect(r.status).toBe(400)
    })

    it('revoking from Settings ends the connection at once', async () => {
      const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Codex', scopes: ['nutrition:read'] } })
      const d = await call(revoke, 'DELETE', '/x', { cookie: alice.cookie, params: { id: r.json.record.id } })
      expect(d.status).toBe(200)
      expect(await verifyAccessToken(h.db, r.json.token)).toBeNull()
    })

    it('someone else cannot revoke it', async () => {
      const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Mine', scopes: ['nutrition:read'] } })
      expect((await call(revoke, 'DELETE', '/x', { cookie: bob.cookie, params: { id: r.json.record.id } })).status).toBe(404)
      expect(await verifyAccessToken(h.db, r.json.token)).not.toBeNull()
    })

    it('is managed with a session only, never with a token', async () => {
      const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'T', scopes: ['nutrition:read'] } })
      expect((await call(list, 'GET', '/x', { headers: { authorization: `Bearer ${r.json.token}` } })).status).toBe(401)
    })
    it('the personal data export lists assistant connections without any token or refresh-token hash', async () => {
      const u = await signUp('export')
      await mcpToken(h.db, u.id, ['nutrition:read'])
      await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'CLI', scopes: ['nutrition:read'] } })
      const r = await call(exportRoute, 'GET', '/api/v1/me/export', { cookie: u.cookie })
      expect(r.status).toBe(200)
      const tokens = (typeof r.json === 'string' ? JSON.parse(r.json) : r.json).apiTokens as Record<string, unknown>[]
      expect(tokens.filter((t) => t.audience)).toHaveLength(2)
      for (const t of tokens) for (const k of ['tokenHash', 'refreshHash', 'prevRefreshHash', 'prevRefreshUntil']) expect(t, k).not.toHaveProperty(k)
    })
    it('a token for a local tool has a lifetime (default 90 days) and at most ten can exist', async () => {
      const u = await signUp('lifetimes')
      const r = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Thirty', scopes: ['nutrition:read'], days: 30 } })
      expect(r.status).toBe(201)
      const l = await call(list, 'GET', '/x', { cookie: u.cookie })
      const exp = Date.parse(l.json.items.find((i: { name: string }) => i.name === 'Thirty').expiresAt)
      expect(Math.round((exp - Date.now()) / 86_400_000)).toBe(30)
      const d = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Default', scopes: ['nutrition:read'] } })
      const [row] = await h.db.select().from(apiTokens).where(eq(apiTokens.id, d.json.record.id))
      expect(Math.round((row.grantExpiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(90)
      for (let i = 0; i < 8; i++) expect((await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: `T${i}`, scopes: ['nutrition:read'] } })).status).toBe(201)
      expect((await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Eleventh', scopes: ['nutrition:read'] } })).status).toBe(409)
    })

    it('two token requests for the tenth slot: one wins', async () => {
      const u = await signUp('tenth')
      const input = { name: 'T', scopes: ['nutrition:read' as const], days: 90 as const }
      for (let i = 0; i < MAX_LOCAL_TOKENS - 1; i++) await createAssistantToken(h.db, u.id, input)
      const { db: logged, seen } = loggedDb(h.db)
      const results = await Promise.allSettled([createAssistantToken(logged, u.id, input), createAssistantToken(h.db, u.id, input)])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { status: 409, code: 'too_many_tokens' } })
      expect((await call(list, 'GET', '/x', { cookie: u.cookie })).json.items).toHaveLength(MAX_LOCAL_TOKENS)
      // on PostgreSQL the two could both count nine at once: the user's row is locked before counting
      const lock = seen.findIndex((q) => /from "users".*for no key update/i.test(q))
      const counted = seen.findIndex((q) => /from "api_tokens"/.test(q))
      expect(lock).toBeGreaterThanOrEqual(0)
      expect(lock).toBeLessThan(counted)
    })

    it('an expired connection is no longer listed', async () => {
      const u = await signUp('expired')
      const r = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Old', scopes: ['nutrition:read'], days: 30 } })
      await h.db.update(apiTokens).set({ grantExpiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, r.json.record.id))
      expect((await call(list, 'GET', '/x', { cookie: u.cookie })).json.items).toHaveLength(0)
    })

    it('deleting the account locks the person\'s row first, as an assistant\'s change does', async () => {
      const u = await signUp('goodbye')
      const [user] = await h.db.select().from(users).where(eq(users.id, u.id))
      const { db: logged, seen } = loggedDb(h.db)
      const db = new Proxy(logged, {
        get(target, prop, receiver) {
          if (prop !== 'transaction') return Reflect.get(target, prop, receiver)
          return (...a: Parameters<typeof target.transaction>) => {
            seen.push('-- begin')
            return target.transaction(...a)
          }
        },
      }) as Db
      await deleteAccount(db, user, 'correct horse battery', '/nonexistent-upload-dir')
      expect(await h.db.select().from(users).where(eq(users.id, u.id))).toHaveLength(0)
      // an assistant's change holds the person's row, then its reservation; the deletion's cascade
      // reaches that reservation only after the person's row, so the two cannot wait on each other
      const begin = seen.indexOf('-- begin')
      expect(begin).toBeGreaterThanOrEqual(0)
      expect(seen[begin + 1]).toMatch(/from "users".*for update/i)
    })

    it('changing the password ends every assistant connection, not the openGym token', async () => {
      const u = await signUp('pwchange')
      const t = await mcpToken(h.db, u.id, ['nutrition:read'])
      const local = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'CLI', scopes: ['nutrition:read'] } })
      const { token: gym } = await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
      const r = await call(changePassword, 'POST', '/x', { cookie: u.cookie, body: { current: 'correct horse battery', next: 'a new long passphrase' } })
      expect(r.status).toBe(200)
      expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
      expect(await verifyAccessToken(h.db, local.json.token)).toBeNull()
      expect((await call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${gym}` } })).status).toBe(200)
    })
  })
})
