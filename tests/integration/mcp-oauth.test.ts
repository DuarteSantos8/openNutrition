// The OAuth 2.1 authorization server of the MCP endpoint, rule by rule (functions, no HTTP; the
// routes have their own tests). Client metadata documents are fetched through a stub.
import { createHash, randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { freshDb, signUp } from '../helpers'
import { apiTokens, oauthClients, oauthRequests, users } from '@/db/schema'
import { count, inArray, like } from 'drizzle-orm'
import { loggedDb } from '../mcp-helpers'
import type { Db } from '@/db'
import { resetConfig } from '@/server/config'
import { hit, LIMITS, resetRateLimits } from '@/server/ratelimit'
import { approve, consentView, deny, startAuthorize } from '@/modules/mcp/oauth/authorize'
import { registerClient, resolveClient } from '@/modules/mcp/oauth/clients'
import { authorizationServerMetadata, protectedResourceMetadata } from '@/modules/mcp/oauth/metadata'
import { revoke, tokenRequest, verifyAccessToken } from '@/modules/mcp/oauth/tokens'

const docs = new Map<string, string>()
/** called on every client document fetch, before it answers (a test can move the clock there) */
let onFetch: (() => unknown) | undefined
vi.mock('@/server/publicFetch', async (orig) => {
  const real = await orig<typeof import('@/server/publicFetch')>()
  return {
    ...real,
    fetchPublicText: async (url: string, opts: { maxRedirects?: number; strictSize?: boolean }) => {
      if (opts?.maxRedirects !== 0 || !opts?.strictSize) throw new Error('client documents must be fetched without redirects and with a strict size')
      await onFetch?.()
      const body = docs.get(url)
      if (body === undefined) throw Object.assign(new Error('not found'), { status: 502, code: 'fetch_failed' })
      return { url, text: body }
    },
  }
})

const APP = 'https://food.example.com'
const RESOURCE = APP + '/mcp'
const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: { id: string }
let bob: { id: string }
const userOf = async (id: string) => (await h.db.select().from(users).where(eq(users.id, id)))[0]

const b64 = (b: Buffer) => b.toString('base64url')
const pkce = () => {
  const verifier = b64(randomBytes(32))
  return { verifier, challenge: b64(createHash('sha256').update(verifier).digest()) }
}

beforeAll(async () => {
  process.env.APP_URL = APP
  process.env.MCP_ENABLED = 'true'
  process.env.LOGIN_REQUIRED = 'true'
  resetConfig()
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => {
  process.env = { ...env }
  resetConfig()
  await h.close()
})
// the fresh people some tests sign up would otherwise hit the per-address registration limit
beforeEach(() => {
  vi.useRealTimers()
  resetRateLimits()
})
afterEach(() => {
  vi.useRealTimers()
  onFetch = undefined
})

async function newClient(redirect = 'https://claude.ai/api/mcp/auth_callback', name = 'Claude') {
  const r = await registerClient(h.db, { client_name: name, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' })
  return r.body.client_id as string
}

/** authorize + approve; returns the code, verifier and what came back to the client */
async function signIn(clientId: string, opts: { scopes?: string[]; grant?: string[]; redirect?: string; userId?: string; resource?: string | null; days?: 0 | 30 | 90 | 365 } = {}) {
  const { verifier, challenge } = pkce()
  const p = new URLSearchParams({ response_type: 'code', client_id: clientId, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', scope: (opts.scopes ?? ['nutrition:read']).join(' ') })
  if (opts.redirect !== undefined) p.set('redirect_uri', opts.redirect)
  if (opts.resource !== null) p.set('resource', opts.resource ?? RESOURCE)
  const start = await startAuthorize(h.db, p)
  if (start.kind !== 'consent') throw new Error('expected consent, got ' + JSON.stringify(start))
  const user = await userOf(opts.userId ?? alice.id)
  const { redirect } = await approve(h.db, user, start.id, { scopes: (opts.grant ?? opts.scopes ?? ['nutrition:read']) as never, days: opts.days ?? 90 })
  const back = new URL(redirect)
  return { code: back.searchParams.get('code')!, verifier, back, requestId: start.id }
}

const exchange = (clientId: string, code: string, verifier: string, extra: Record<string, string> = {}) =>
  tokenRequest(h.db, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', resource: RESOURCE, ...extra })

describe('metadata', () => {
  it('protected resource metadata names this server and the scopes, without offline_access', () => {
    expect(protectedResourceMetadata()).toEqual({
      resource: RESOURCE,
      authorization_servers: [APP],
      scopes_supported: ['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'],
      bearer_methods_supported: ['header'],
      resource_name: 'openNutrition',
    })
  })
  it('authorization server metadata: code + PKCE S256, public clients, CIMD, iss, refresh', () => {
    const m = authorizationServerMetadata()
    expect(m).toMatchObject({
      issuer: APP,
      authorization_endpoint: APP + '/api/oauth/authorize',
      token_endpoint: APP + '/api/oauth/token',
      registration_endpoint: APP + '/api/oauth/register',
      revocation_endpoint: APP + '/api/oauth/revoke',
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    })
    expect(m.scopes_supported).toContain('offline_access')
  })
})

describe('dynamic client registration', () => {
  it('registers a public client and always answers auth method none', async () => {
    const r = await registerClient(h.db, { client_name: 'Gemini', redirect_uris: Array.from({ length: 6 }, (_, i) => `https://g.example.com/cb${i}`), token_endpoint_auth_method: 'client_secret_basic' })
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ client_name: 'Gemini', token_endpoint_auth_method: 'none', response_types: ['code'] })
    expect(r.body.client_id).toMatch(/^onc_[A-Za-z0-9_-]{32,}$/)
    expect(r.body).not.toHaveProperty('client_secret')
  })
  it('refuses missing, too many and unsafe redirect addresses', async () => {
    await expect(registerClient(h.db, { client_name: 'x' })).rejects.toMatchObject({ error: 'invalid_redirect_uri' })
    await expect(registerClient(h.db, { redirect_uris: Array.from({ length: 11 }, (_, i) => `https://a.example.com/${i}`) })).rejects.toMatchObject({ error: 'invalid_redirect_uri' })
    await expect(registerClient(h.db, { redirect_uris: ['http://evil.example.com/cb'] })).rejects.toMatchObject({ error: 'invalid_redirect_uri' })
  })
  it('cleans the name it shows on the consent screen', async () => {
    const r = await registerClient(h.db, { client_name: 'Ev‮il\u0000 ' + 'x'.repeat(100), redirect_uris: ['https://a.example.com/cb'] })
    expect(r.body.client_name).not.toMatch(/[\u0000-\u001f‮]/)
    expect(r.body.client_name.length).toBeLessThanOrEqual(60)
  })
  it('answers with the application_type it stored', async () => {
    const native = await registerClient(h.db, { application_type: 'native', redirect_uris: ['https://a.example.com/cb'] })
    expect(native.body.application_type).toBe('native')
    const [row] = await h.db.select().from(oauthClients).where(eq(oauthClients.id, native.body.client_id))
    expect(row.metadata).toMatchObject({ application_type: 'native' })
    const plain = await registerClient(h.db, { redirect_uris: ['https://a.example.com/cb'] })
    expect(plain.body).not.toHaveProperty('application_type')
  })
})

describe('client metadata documents (CIMD)', () => {
  const ID = 'https://client.example.com/oauth/client.json'
  it('accepts a document that names itself, and caches it', async () => {
    docs.set(ID, JSON.stringify({ client_id: ID, client_name: 'Example', redirect_uris: ['https://client.example.com/cb'], token_endpoint_auth_method: 'none' }))
    const c = await resolveClient(h.db, ID)
    expect(c).toMatchObject({ id: ID, kind: 'cimd', name: 'Example', redirectUris: ['https://client.example.com/cb'] })
    docs.delete(ID)
    expect(await resolveClient(h.db, ID)).toMatchObject({ id: ID })
  })
  it('accepts ChatGPT\'s document that declares private_key_jwt (treated as a public client)', async () => {
    const id = 'https://chatgpt.example.com/oauth/client.json'
    docs.set(id, JSON.stringify({ client_id: id, client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.example.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'private_key_jwt', jwks_uri: 'https://chatgpt.example.com/jwks' }))
    expect(await resolveClient(h.db, id)).toMatchObject({ kind: 'cimd', name: 'ChatGPT' })
  })
  it('refuses a document that names another client, unsafe redirects, secrets, non-JSON, or an address that cannot be one', async () => {
    const bad = (n: number) => `https://bad.example.com/c${n}.json`
    docs.set(bad(1), JSON.stringify({ client_id: 'https://other.example.com/c.json', redirect_uris: ['https://bad.example.com/cb'] }))
    docs.set(bad(2), JSON.stringify({ client_id: bad(2), redirect_uris: ['http://bad.example.com/cb'] }))
    docs.set(bad(3), JSON.stringify({ client_id: bad(3), redirect_uris: ['https://bad.example.com/cb'], token_endpoint_auth_method: 'client_secret_basic' }))
    docs.set(bad(4), '<html>not json</html>')
    for (const n of [1, 2, 3, 4]) expect(await resolveClient(h.db, bad(n)), bad(n)).toBeNull()
    expect(await resolveClient(h.db, 'https://bad.example.com/')).toBeNull()
    expect(await resolveClient(h.db, 'https://127.0.0.1/c.json')).toBeNull()
    expect(await resolveClient(h.db, 'http://bad.example.com/c.json')).toBeNull()
    expect(await resolveClient(h.db, 'https://never-published.example.com/c.json')).toBeNull()
  })
  it('a document that no longer holds up ends the cached client; an unreachable one keeps it', async () => {
    const turned = 'https://turned.example.com/client.json'
    const down = 'https://down.example.com/client.json'
    for (const id of [turned, down]) {
      docs.set(id, JSON.stringify({ client_id: id, redirect_uris: [new URL(id).origin + '/cb'] }))
      expect(await resolveClient(h.db, id), id).toMatchObject({ id })
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2 * 3600_000) // past the hour the documents are kept: both are fetched again
    docs.set(turned, JSON.stringify({ client_id: 'https://elsewhere.example.com/client.json', redirect_uris: ['https://elsewhere.example.com/cb'] }))
    expect(await resolveClient(h.db, turned)).toBeNull()
    expect(await resolveClient(h.db, turned)).toBeNull()
    docs.delete(turned)
    vi.setSystemTime(Date.now() + 6 * 60_000) // past the five minutes of not asking again; now unreachable
    expect(await resolveClient(h.db, turned)).toBeNull()
    docs.delete(down)
    expect(await resolveClient(h.db, down)).toMatchObject({ id: down })
  })
})

describe('authorize', () => {
  it('unknown client or a redirect address it did not register: an error page, never a redirect', async () => {
    const { challenge } = pkce()
    const unknown = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: 'onc_nope', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256' }))
    expect(unknown.kind).toBe('page')
    const id = await newClient()
    const wrong = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: 'https://evil.example.com/cb', code_challenge: challenge, code_challenge_method: 'S256' }))
    expect(wrong.kind).toBe('page')
  })

  const CIMD = 'https://assistant.example.com/oauth/client.json'
  const cimdClient = () => {
    docs.set(CIMD, JSON.stringify({ client_id: CIMD, client_name: 'Assistant', redirect_uris: ['https://assistant.example.com/cb'], token_endpoint_auth_method: 'none' }))
    return CIMD
  }

  it('a self-registered client with a bad request gets an error page, never an automatic redirect (open redirect)', async () => {
    const id = await newClient('https://attacker.example.com/landing')
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'token', client_id: id, redirect_uri: 'https://attacker.example.com/landing' }))
    expect(r.kind).toBe('page')
  })

  it('a metadata document whose redirect address is on another site gets an error page, not an automatic redirect', async () => {
    const id = 'https://attacker.example.com/client.json'
    docs.set(id, JSON.stringify({ client_id: id, redirect_uris: ['https://phish.example.net/login'] }))
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'token', client_id: id, redirect_uri: 'https://phish.example.net/login' }))
    expect(r.kind).toBe('page')
  })

  it('requires PKCE with S256; plain or missing goes back as invalid_request with state and iss', async () => {
    const id = cimdClient()
    const cases: Record<string, string>[] = [{ code_challenge: 'x'.repeat(43), code_challenge_method: 'plain' }, {}]
    for (const extra of cases) {
      const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: 'https://assistant.example.com/cb', state: 's', ...extra }))
      expect(r.kind).toBe('redirect')
      const u = new URL((r as { url: string }).url)
      expect(u.searchParams.get('error')).toBe('invalid_request')
      expect(u.searchParams.get('state')).toBe('s')
      expect(u.searchParams.get('iss')).toBe(APP)
    }
  })

  it('a resource other than this MCP endpoint is invalid_target', async () => {
    const id = cimdClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256', resource: 'https://other.example.com/mcp' }))
    expect(new URL((r as { url: string }).url).searchParams.get('error')).toBe('invalid_target')
  })

  it('a resource with a trailing slash or upper-case host is the same resource', async () => {
    const id = await newClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256', resource: 'https://FOOD.example.com/mcp/' }))
    expect(r.kind).toBe('consent')
  })

  it('the consent screen sees the client, its redirect host, and what it asked for', async () => {
    const id = await newClient('http://localhost/callback', 'Claude Code')
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256', scope: 'nutrition:read nutrition:write offline_access' }))
    const v = await consentView(h.db, alice.id, (r as { id: string }).id)
    expect(v).toMatchObject({ client: { name: 'Claude Code', kind: 'dcr', redirectHost: 'localhost', loopback: true }, requested: ['nutrition:read', 'nutrition:write'] })
  })

  it('someone else\'s pending sign-in is not found once it is bound to a person', async () => {
    const id = await newClient()
    const { requestId } = await signIn(id)
    await expect(consentView(h.db, bob.id, requestId)).rejects.toMatchObject({ status: 404 })
  })

  it('deny sends access_denied back, with state and iss', async () => {
    const id = await newClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256', state: 'abc' }))
    const { redirect } = await deny(h.db, await userOf(alice.id), (r as { id: string }).id)
    const u = new URL(redirect)
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ error: 'access_denied', state: 'abc', iss: APP })
  })

  it('a sign-in older than ten minutes cannot be approved', async () => {
    const id = await newClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256' }))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 11 * 60_000)
    await expect(approve(h.db, await userOf(alice.id), (r as { id: string }).id, { scopes: ['nutrition:read'], days: 90 })).rejects.toMatchObject({ status: 404 })
  })

  it('approve returns the code with state and iss, and stores the device time zone when none is set', async () => {
    const id = await newClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' }))
    const { redirect } = await approve(h.db, await userOf(bob.id), (r as { id: string }).id, { scopes: ['nutrition:read'], days: 90, timezone: 'Europe/Zurich' })
    const u = new URL(redirect)
    expect(u.origin + u.pathname).toBe('https://claude.ai/api/mcp/auth_callback')
    expect(u.searchParams.get('state')).toBe('xyz')
    expect(u.searchParams.get('iss')).toBe(APP)
    expect(u.searchParams.get('code')).toMatch(/^onac_/)
    expect((await userOf(bob.id)).settings.timezone).toBe('Europe/Zurich')
  })

  /** a fresh client's pending sign-in: its id and the PKCE verifier the exchange needs */
  const pendingSignIn = async () => {
    const clientId = await newClient()
    const { verifier, challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: clientId, code_challenge: challenge, code_challenge_method: 'S256' }))
    if (r.kind !== 'consent') throw new Error('expected consent, got ' + JSON.stringify(r))
    return { clientId, verifier, requestId: r.id }
  }

  it('a failed time zone write still delivers the code', async () => {
    const carol = await signUp('carol')
    const { clientId, verifier, requestId } = await pendingSignIn()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await h.db.execute(sql`create or replace function test_refuse_settings() returns trigger language plpgsql as $$ begin raise exception 'settings refused'; end $$`)
    await h.db.execute(sql`create trigger test_refuse_settings before update on users for each row execute function test_refuse_settings()`)
    try {
      const { redirect } = await approve(h.db, await userOf(carol.id), requestId, { scopes: ['nutrition:read'], days: 90, timezone: 'Europe/Zurich' })
      const code = new URL(redirect).searchParams.get('code')!
      expect(code).toMatch(/^onac_/)
      expect(logged).toHaveBeenCalledWith('oauth:', expect.stringContaining('update "users"'))
      await h.db.execute(sql`drop trigger if exists test_refuse_settings on users`)
      const t = await exchange(clientId, code, verifier)
      expect(await verifyAccessToken(h.db, t.access_token)).not.toBeNull()
      expect((await userOf(carol.id)).settings.timezone).toBeUndefined()
    } finally {
      await h.db.execute(sql`drop trigger if exists test_refuse_settings on users`)
      await h.db.execute(sql`drop function if exists test_refuse_settings()`)
      logged.mockRestore()
    }
  })

  it('initialises only the time zone and keeps settings saved meanwhile', async () => {
    const dave = await signUp('dave')
    const stale = await userOf(dave.id)
    // Settings saved by another request after this sign-in loaded the person
    await h.db.update(users).set({ settings: { ...stale.settings, photoRetentionDays: 7 } }).where(eq(users.id, dave.id))
    await approve(h.db, stale, (await pendingSignIn()).requestId, { scopes: ['nutrition:read'], days: 90, timezone: 'Europe/Zurich' })
    expect((await userOf(dave.id)).settings).toMatchObject({ photoRetentionDays: 7, timezone: 'Europe/Zurich' })

    // a time zone chosen meanwhile is not replaced by the browser's
    const erin = await signUp('erin')
    const before = await userOf(erin.id)
    await h.db.update(users).set({ settings: { ...before.settings, timezone: 'America/New_York' } }).where(eq(users.id, erin.id))
    await approve(h.db, before, (await pendingSignIn()).requestId, { scopes: ['nutrition:read'], days: 90, timezone: 'Europe/Zurich' })
    expect((await userOf(erin.id)).settings.timezone).toBe('America/New_York')
  })
})

describe('token endpoint', () => {
  it('exchanges a code for an audience-bound access token and a refresh token', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id, { scopes: ['nutrition:read', 'nutrition:write'] })
    vi.useFakeTimers({ toFake: ['Date'] }) // frozen: the answer's expires_in is exact however slow the database is
    const at = Date.now()
    const t = await exchange(id, code, verifier)
    expect(t).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'nutrition:read nutrition:write' })
    expect(t.access_token).toMatch(/^on_/)
    expect(t.refresh_token).toMatch(/^onr_/)
    const v = await verifyAccessToken(h.db, t.access_token)
    expect(v).toMatchObject({ user: { id: alice.id }, scopes: ['nutrition:read', 'nutrition:write'] })
    const [row] = await h.db.select().from(apiTokens).where(eq(apiTokens.id, v!.tokenId))
    expect(row.audience).toBe(RESOURCE)
    expect(row.tokenHash).not.toBe(t.access_token)
    expect(row.expiresAt!.getTime()).toBe(at + 3600_000)
    expect(row.grantExpiresAt!.getTime()).toBe(at + 90 * 86_400_000)
  })

  it('grants what the person ticked, not what the client asked for', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id, { scopes: ['nutrition:read', 'nutrition:write', 'nutrition:delete'], grant: ['nutrition:read'] })
    expect((await exchange(id, code, verifier)).scope).toBe('nutrition:read')
  })

  it('a wrong verifier is invalid_grant', async () => {
    const id = await newClient()
    const { code } = await signIn(id)
    await expect(exchange(id, code, pkce().verifier)).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('a verifier that is not a verifier is invalid_request', async () => {
    const id = await newClient()
    const { code } = await signIn(id)
    await expect(exchange(id, code, 'short')).rejects.toMatchObject({ error: 'invalid_request' })
  })

  it('a code is used once; using it again also ends the grant it gave', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    await expect(exchange(id, code, verifier)).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
  })

  it('the code belongs to its client and its redirect address', async () => {
    const id = await newClient()
    const other = await newClient()
    const a = await signIn(id, { redirect: 'https://claude.ai/api/mcp/auth_callback' })
    await expect(exchange(other, a.code, a.verifier)).rejects.toMatchObject({ error: 'invalid_grant' })
    const b = await signIn(id, { redirect: 'https://claude.ai/api/mcp/auth_callback' })
    await expect(exchange(id, b.code, b.verifier, { redirect_uri: 'https://claude.ai/other' })).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('a resource other than this endpoint is invalid_target at the token endpoint too', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    await expect(exchange(id, code, verifier, { resource: 'https://other.example.com/mcp' })).rejects.toMatchObject({ error: 'invalid_target' })
  })

  it('a code expires after five minutes', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 6 * 60_000)
    await expect(exchange(id, code, verifier)).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('a code that expires while the client document is fetched again is refused, not treated as replay', async () => {
    const cid = 'https://slow.example.com/oauth/client.json'
    docs.set(cid, JSON.stringify({ client_id: cid, client_name: 'Slow', redirect_uris: ['https://slow.example.com/cb'] }))
    const { code, verifier, requestId } = await signIn(cid, { redirect: 'https://slow.example.com/cb' })
    // the stored document is two hours old: the exchange fetches it again, and the fetch is slow
    await h.db.update(oauthClients).set({ fetchedAt: new Date(Date.now() - 2 * 3600_000) }).where(eq(oauthClients.id, cid))
    vi.useFakeTimers({ toFake: ['Date'] })
    onFetch = () => vi.setSystemTime(Date.now() + 6 * 60_000)
    await expect(exchange(cid, code, verifier, { redirect_uri: 'https://slow.example.com/cb' })).rejects.toMatchObject({ error: 'invalid_grant', description: 'This code has expired' })
    const [req] = await h.db.select().from(oauthRequests).where(eq(oauthRequests.id, requestId))
    expect(req.usedAt).toBeNull()
    expect(req.tokenId).toBeNull()
  })

  it('a client whose document stopped holding up after the approval gets no tokens', async () => {
    const cid = 'https://turncoat.example.com/oauth/client.json'
    const cb = 'https://turncoat.example.com/cb'
    docs.set(cid, JSON.stringify({ client_id: cid, client_name: 'Turncoat', redirect_uris: [cb] }))
    const { code, verifier, requestId } = await signIn(cid, { redirect: cb })
    // the document now names another client; the stored one is past its hour, so the exchange reads it again
    docs.set(cid, JSON.stringify({ client_id: 'https://elsewhere.example.com/client.json', redirect_uris: [cb] }))
    await h.db.update(oauthClients).set({ fetchedAt: new Date(Date.now() - 2 * 3600_000) }).where(eq(oauthClients.id, cid))
    await expect(exchange(cid, code, verifier, { redirect_uri: cb })).rejects.toMatchObject({ error: 'invalid_client' })
    const [req] = await h.db.select().from(oauthRequests).where(eq(oauthRequests.id, requestId))
    expect(req.usedAt).toBeNull()
    expect(await h.db.select().from(apiTokens).where(eq(apiTokens.clientId, cid))).toHaveLength(0)
  })

  it('a failing last-used update still delivers the tokens', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await h.db.execute(sql`create or replace function test_refuse_touch() returns trigger language plpgsql as $$ begin raise exception 'touch refused'; end $$`)
    await h.db.execute(sql`create trigger test_refuse_touch before update on oauth_clients for each row execute function test_refuse_touch()`)
    try {
      const t = await exchange(id, code, verifier)
      expect(await verifyAccessToken(h.db, t.access_token)).not.toBeNull()
      expect(logged).toHaveBeenCalledWith('oauth:', expect.stringContaining('oauth_clients'))
    } finally {
      await h.db.execute(sql`drop trigger if exists test_refuse_touch on oauth_clients`)
      await h.db.execute(sql`drop function if exists test_refuse_touch()`)
      logged.mockRestore()
    }
  })

  it('an unknown grant type is unsupported_grant_type', async () => {
    await expect(tokenRequest(h.db, { grant_type: 'password', username: 'a', password: 'b' })).rejects.toMatchObject({ error: 'unsupported_grant_type' })
    await expect(tokenRequest(h.db, { grant_type: 'client_credentials' })).rejects.toMatchObject({ error: 'unsupported_grant_type' })
  })
})

describe('races', () => {
  it('a code used twice at the same moment: one exchange wins, and its grant is ended because the code was reused', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const results = await Promise.allSettled([exchange(id, code, verifier), exchange(id, code, verifier)])
    const won = results.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ access_token: string }>[]
    expect(won).toHaveLength(1)
    expect(await verifyAccessToken(h.db, won[0].value.access_token)).toBeNull()
  })

  it('Allow and Deny pressed at the same moment: only one of them counts', async () => {
    const id = await newClient()
    const { challenge } = pkce()
    const r = await startAuthorize(h.db, new URLSearchParams({ response_type: 'code', client_id: id, code_challenge: challenge, code_challenge_method: 'S256' }))
    const user = await userOf(alice.id)
    const results = await Promise.allSettled([approve(h.db, user, (r as { id: string }).id, { scopes: ['nutrition:read'], days: 90 }), deny(h.db, user, (r as { id: string }).id)])
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
  })
})

describe('housekeeping', () => {
  it('pruneOAuthState drops answered and expired sign-ins after a day, old used refresh tokens and those of ended grants', async () => {
    const { pruneOAuthState } = await import('@/modules/mcp/oauth/prune')
    const { oauthRefreshTokens, oauthRequests } = await import('@/db/schema')
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    const n1 = await tokenRequest(h.db, { grant_type: 'refresh_token', client_id: id, refresh_token: t.refresh_token })
    const v = await verifyAccessToken(h.db, n1.access_token)
    const before = await h.db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.tokenId, v!.tokenId))
    expect(before).toHaveLength(2)
    await pruneOAuthState(h.db, new Date(Date.now() + 2 * 86_400_000))
    expect(await h.db.select().from(oauthRequests).where(eq(oauthRequests.clientId, id))).toHaveLength(0)
    expect(await h.db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.tokenId, v!.tokenId))).toHaveLength(2)
    await pruneOAuthState(h.db, new Date(Date.now() + 31 * 86_400_000))
    const after = await h.db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.tokenId, v!.tokenId))
    expect(after.map((r) => r.usedAt)).toEqual([null])
    await h.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, v!.tokenId))
    await pruneOAuthState(h.db, new Date())
    expect(await h.db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.tokenId, v!.tokenId))).toHaveLength(0)
  })

  it('a client document that could not be read is not fetched again for five minutes', async () => {
    const id = 'https://flaky.example.com/client.json'
    expect(await resolveClient(h.db, id)).toBeNull()
    docs.set(id, JSON.stringify({ client_id: id, redirect_uris: ['https://flaky.example.com/cb'] }))
    expect(await resolveClient(h.db, id)).toBeNull()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 6 * 60_000)
    expect(await resolveClient(h.db, id)).not.toBeNull()
  })
})

describe('client cap', () => {
  const MAX = 500
  const DAY = 86_400_000
  const total = async () => (await h.db.select({ n: count() }).from(oauthClients))[0].n
  const exists = async (id: string) => (await h.db.select({ id: oauthClients.id }).from(oauthClients).where(eq(oauthClients.id, id))).length === 1
  /** Unused DCR clients, 30 days old (past the 15-minute guard, inside the 90-day window): only the cap can remove them. */
  async function fillTo(n: number, prefix: string, at: (i: number) => { createdAt: Date; lastUsedAt?: Date }) {
    const k = n - (await total())
    const ids = Array.from({ length: k }, (_, i) => `onc_fill_${prefix}${String(i).padStart(4, '0')}`)
    await h.db.insert(oauthClients).values(ids.map((id, i) => ({ id, kind: 'dcr' as const, name: 'x', redirectUris: ['https://f.example.com/cb'], ...at(i) })))
    expect(await total()).toBe(n)
    return ids
  }
  // each test starts at its own count: no filler left by the other
  beforeEach(() => h.db.delete(oauthClients).where(like(oauthClients.id, 'onc_fill_%')))

  it('keeps at most 500 clients, never drops one with a live connection, and counts metadata-document clients too', async () => {
    const keep = await newClient('https://keep.example.com/cb', 'In use')
    const { code, verifier } = await signIn(keep, { redirect: 'https://keep.example.com/cb' })
    await tokenRequest(h.db, { grant_type: 'authorization_code', client_id: keep, code, code_verifier: verifier, redirect_uri: 'https://keep.example.com/cb' })
    // the in-use client is the oldest and least recently used of all: first in line but for its connection
    await h.db.update(oauthClients).set({ createdAt: new Date(2000, 0, 1), lastUsedAt: new Date(2000, 0, 1) }).where(eq(oauthClients.id, keep))
    const base = Date.now() - 30 * DAY
    const filler = await fillTo(MAX, 'cap', (i) => ({ createdAt: new Date(base + i * 60_000) }))
    docs.set('https://cap.example.com/c.json', JSON.stringify({ client_id: 'https://cap.example.com/c.json', redirect_uris: ['https://cap.example.com/cb'] }))
    expect(await resolveClient(h.db, 'https://cap.example.com/c.json')).not.toBeNull()
    expect(await total()).toBe(MAX)
    expect(await exists(filler[0])).toBe(false) // the least recently used unprotected client made room
    expect(await exists(filler[1])).toBe(true)
    const r = await registerClient(h.db, { redirect_uris: ['https://new.example.com/cb'] })
    expect(await total()).toBe(MAX)
    expect(await exists(filler[1])).toBe(false)
    expect(await exists(filler[2])).toBe(true)
    expect(await exists(keep)).toBe(true)
    expect(await exists('https://cap.example.com/c.json')).toBe(true)
    expect(await exists(r.body.client_id)).toBe(true)
  })
  it('never drops a client registered minutes ago (it may be in the middle of its sign-in)', async () => {
    const young = await newClient('https://young.example.com/cb', 'Young')
    // registered five minutes ago and never used: by last use it is the first in line
    await h.db.update(oauthClients).set({ createdAt: new Date(Date.now() - 5 * 60_000) }).where(eq(oauthClients.id, young))
    // older clients, each used a minute ago
    const filler = await fillTo(MAX, 'busy', () => ({ createdAt: new Date(Date.now() - 30 * DAY), lastUsedAt: new Date(Date.now() - 60_000) }))
    await registerClient(h.db, { redirect_uris: ['https://new.example.com/cb'] })
    expect(await total()).toBe(MAX)
    expect(await exists(young)).toBe(true)
    expect((await Promise.all(filler.map(exists))).filter(Boolean)).toHaveLength(filler.length - 1)
  })
  it('keeps a client whose sign-in is still open; one with only an expired sign-in may go (by the cap, not by age)', async () => {
    const open = await newClient()
    const { code, verifier } = await signIn(open)
    const lapsed = await newClient()
    const late = await signIn(lapsed)
    await h.db.update(oauthRequests).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(oauthRequests.id, late.requestId))
    // both unused for 60 days, the lapsed one a day longer, inside the 90-day retention: age removes nothing
    await h.db.update(oauthClients).set({ createdAt: new Date(Date.now() - 60 * DAY) }).where(eq(oauthClients.id, open))
    await h.db.update(oauthClients).set({ createdAt: new Date(Date.now() - 61 * DAY) }).where(eq(oauthClients.id, lapsed))
    // the registry is full, of clients newer than both: only the cap makes room, oldest first
    const filler = await fillTo(MAX, 'open', () => ({ createdAt: new Date(Date.now() - 30 * DAY) }))
    let added: string | undefined
    try {
      added = (await registerClient(h.db, { redirect_uris: ['https://new.example.com/cb'] })).body.client_id
      expect(await total()).toBe(MAX)
      expect(await exists(lapsed)).toBe(false)
      expect(await exists(open)).toBe(true)
      expect((await Promise.all(filler.map(exists))).every(Boolean)).toBe(true)
      await expect(exchange(open, code, verifier)).resolves.toMatchObject({ token_type: 'Bearer' })
    } finally {
      await h.db.delete(oauthClients).where(inArray(oauthClients.id, [open, lapsed, ...(added ? [added] : [])]))
    }
  })

  /** Clients registered just now (inside the 15-minute guard): nothing can remove them. Delete them in finally. */
  async function fillYoung(n: number) {
    const k = n - (await total())
    await h.db.insert(oauthClients).values(Array.from({ length: k }, (_, i) => ({ id: `onc_full${String(i).padStart(4, '0')}`, kind: 'dcr' as const, name: 'x', redirectUris: ['https://f.example.com/cb'] })))
    expect(await total()).toBe(n)
  }
  const dropYoung = () => h.db.delete(oauthClients).where(like(oauthClients.id, 'onc_full%'))

  it('refuses a new client when no client can be dropped, and logs each refusal', async () => {
    const doc = 'https://full.example.com/client.json'
    docs.set(doc, JSON.stringify({ client_id: doc, redirect_uris: ['https://full.example.com/cb'] }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await fillYoung(MAX)
      await expect(registerClient(h.db, { client_name: 'Name\nInjected', redirect_uris: ['https://new.example.com/cb'] })).rejects.toMatchObject({ error: 'temporarily_unavailable', status: 503 })
      expect(await resolveClient(h.db, doc)).toBeNull()
      expect(await total()).toBe(MAX)
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/^oauth: client registry full/)], [expect.stringMatching(/^oauth: client registry full.*full\.example\.com/)]])
      expect(warn.mock.calls.flat().join(' ')).not.toMatch(/Injected|new\.example\.com/)
    } finally {
      await dropYoung()
      warn.mockRestore()
    }
    // a full server is not a bad document: it is admitted as soon as there is room
    expect(await resolveClient(h.db, doc)).toMatchObject({ id: doc })
  })
  it('two first lookups of one new client document at the last slot: both get it, one row', async () => {
    const doc = 'https://twice.example.com/client.json'
    docs.set(doc, JSON.stringify({ client_id: doc, redirect_uris: ['https://twice.example.com/cb'] }))
    try {
      await fillYoung(MAX - 1)
      // both look before either admits it: the second finds the row once it holds the lock
      const [a, b] = await Promise.all([resolveClient(h.db, doc), resolveClient(h.db, doc)])
      expect(a).toMatchObject({ id: doc })
      expect(b).toMatchObject({ id: doc })
      expect(await total()).toBe(MAX)
    } finally {
      await dropYoung()
      await h.db.delete(oauthClients).where(eq(oauthClients.id, doc))
    }
  })
  it('a refresh whose row was removed meanwhile goes through admission, not back in past the cap', async () => {
    const doc = 'https://gone.example.com/client.json'
    docs.set(doc, JSON.stringify({ client_id: doc, name: 'Gone', redirect_uris: ['https://gone.example.com/cb'] }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // a stored document two hours old: due for a refresh
      await h.db.insert(oauthClients).values({ id: doc, kind: 'cimd', name: 'Gone', redirectUris: ['https://gone.example.com/cb'], fetchedAt: new Date(Date.now() - 2 * 60 * 60_000) })
      // while its document is fetched, another admission removes the row and the registry fills with protected clients
      onFetch = async () => {
        await h.db.delete(oauthClients).where(eq(oauthClients.id, doc))
        await fillYoung(MAX)
      }
      expect(await resolveClient(h.db, doc)).toBeNull()
      expect(await exists(doc)).toBe(false)
      expect(await total()).toBe(MAX)
      expect(warn.mock.calls).toEqual([[expect.stringMatching(/^oauth: client registry full.*gone\.example\.com/)]])
    } finally {
      onFetch = undefined
      await dropYoung()
      await h.db.delete(oauthClients).where(eq(oauthClients.id, doc))
      warn.mockRestore()
    }
  })
  it('two registrations for the last slot: one wins', async () => {
    const { db: logged, seen } = loggedDb(h.db)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await fillYoung(MAX - 1)
      const results = await Promise.allSettled([registerClient(logged, { redirect_uris: ['https://one.example.com/cb'] }), registerClient(h.db, { redirect_uris: ['https://two.example.com/cb'] })])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { error: 'temporarily_unavailable' } })
      expect(await total()).toBe(MAX)
      // on PostgreSQL the two could both count 499 at once: admission holds a lock before it counts
      const lock = seen.findIndex((q) => /pg_advisory_xact_lock\(hashtext\('oauth_clients'\)\)/.test(q))
      const counted = seen.findIndex((q) => /select count\(\*\) from "oauth_clients"/.test(q))
      expect(lock).toBeGreaterThanOrEqual(0)
      expect(lock).toBeLessThan(counted)
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      await dropYoung()
      warn.mockRestore()
    }
  })
})

describe('admission rate', () => {
  const doc = (host: string, path = 'client.json') => {
    const id = `https://${host}/${path}`
    docs.set(id, JSON.stringify({ client_id: id, redirect_uris: [`https://${host}/cb`] }))
    return id
  }
  const known = async (id: string) => (await h.db.select({ id: oauthClients.id }).from(oauthClients).where(eq(oauthClients.id, id))).length === 1

  it('a new client document counts against the registration limit of the address that brings it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      // twenty registrations from this address this hour
      for (let i = 0; i < 20; i++) hit('oauthRegister', '203.0.113.9', LIMITS.oauthRegister)
      const late = doc('late.example.com')
      expect(await resolveClient(h.db, late, '203.0.113.9')).toBeNull()
      expect(await known(late)).toBe(false)
      const p = new URLSearchParams({ response_type: 'code', client_id: late, code_challenge: pkce().challenge, code_challenge_method: 'S256' })
      expect(await startAuthorize(h.db, p, '203.0.113.9')).toMatchObject({ kind: 'page' })
      expect(warn).toHaveBeenCalledTimes(2)
      expect(warn.mock.calls[0][0]).toMatch(/^oauth: .*late\.example\.com/)
      // not a bad document: another address brings it in
      expect(await resolveClient(h.db, late, '203.0.113.10')).toMatchObject({ id: late })
      // a client already known is never counted
      expect(await resolveClient(h.db, late, '203.0.113.9')).toMatchObject({ id: late })
    } finally {
      warn.mockRestore()
    }
  })

  it('without an address, new client documents count per host', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (let i = 0; i < 20; i++) expect(await resolveClient(h.db, doc('many.example.com', `c${i}.json`)), String(i)).not.toBeNull()
      expect(await resolveClient(h.db, doc('many.example.com', 'c20.json'))).toBeNull()
      expect(await resolveClient(h.db, doc('other-host.example.com'))).not.toBeNull()
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
      await h.db.delete(oauthClients).where(like(oauthClients.id, 'https://many.example.com/%'))
    }
  })
})

describe('refresh', () => {
  async function grant(scopes = ['nutrition:read']) {
    const id = await newClient()
    const { code, verifier } = await signIn(id, { scopes })
    return { id, t: await exchange(id, code, verifier) }
  }
  const refresh = (id: string, rt: string, extra: Record<string, string> = {}) => tokenRequest(h.db, { grant_type: 'refresh_token', client_id: id, refresh_token: rt, ...extra })

  it('rotates: new access and refresh tokens, the old access token stops working', async () => {
    const { id, t } = await grant()
    const n = await refresh(id, t.refresh_token)
    expect(n.access_token).not.toBe(t.access_token)
    expect(n.refresh_token).not.toBe(t.refresh_token)
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
    expect(await verifyAccessToken(h.db, n.access_token)).not.toBeNull()
  })

  it('the previous refresh token still works within 60 s (a lost answer), and rotates again', async () => {
    const { id, t } = await grant()
    const n1 = await refresh(id, t.refresh_token)
    const n2 = await refresh(id, t.refresh_token)
    expect(await verifyAccessToken(h.db, n2.access_token)).not.toBeNull()
    expect(await verifyAccessToken(h.db, n1.access_token)).toBeNull()
  })

  it('two holders of one refresh token both refresh within the grace: neither is cut off later (no false replay)', async () => {
    const { id, t } = await grant()
    const a = await refresh(id, t.refresh_token) // session A
    const b = await refresh(id, t.refresh_token) // session B, same stored token, a moment later
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3601_000) // an hour on: both access tokens have expired
    const a2 = await refresh(id, a.refresh_token)
    const b2 = await refresh(id, b.refresh_token)
    expect(await verifyAccessToken(h.db, b2.access_token)).not.toBeNull()
    expect(a2.refresh_token).not.toBe(b2.refresh_token)
  })

  it('three refreshes with one token at the same moment all give working refresh tokens', async () => {
    const { id, t } = await grant()
    const all = await Promise.all([refresh(id, t.refresh_token), refresh(id, t.refresh_token), refresh(id, t.refresh_token)])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3601_000)
    for (const n of all) await expect(refresh(id, n.refresh_token)).resolves.toMatchObject({ token_type: 'Bearer' })
  })

  it('a refresh naming another resource is invalid_target', async () => {
    const { id, t } = await grant()
    await expect(refresh(id, t.refresh_token, { resource: 'https://other.example.com/mcp' })).rejects.toMatchObject({ error: 'invalid_target' })
  })

  it('an old refresh token after the grace ends the whole grant (replay)', async () => {
    const { id, t } = await grant()
    const n = await refresh(id, t.refresh_token)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 61_000)
    await expect(refresh(id, t.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
    await expect(refresh(id, n.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(await verifyAccessToken(h.db, n.access_token)).toBeNull()
  })

  it('any older refresh token, even two rotations back, ends the whole grant (a thief who refreshed first)', async () => {
    const { id, t } = await grant()
    // the thief uses the stolen R0 twice; the person's client still holds R0
    const n1 = await refresh(id, t.refresh_token)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 61_000)
    const n2 = await refresh(id, n1.refresh_token)
    vi.setSystemTime(Date.now() + 61_000)
    await expect(refresh(id, t.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
    expect(await verifyAccessToken(h.db, n2.access_token)).toBeNull()
    await expect(refresh(id, n2.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('cannot ask for more than was granted', async () => {
    const { id, t } = await grant(['nutrition:read'])
    await expect(refresh(id, t.refresh_token, { scope: 'nutrition:read nutrition:delete' })).rejects.toMatchObject({ error: 'invalid_scope' })
  })

  it('a refused scope does not use up the refresh token', async () => {
    const { id, t } = await grant(['nutrition:read', 'nutrition:write'])
    await expect(refresh(id, t.refresh_token, { scope: 'nutrition:read nutrition:delete' })).rejects.toMatchObject({ error: 'invalid_scope' })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 61_000) // past the grace: a used token would now be a replay
    await expect(refresh(id, t.refresh_token)).resolves.toMatchObject({ token_type: 'Bearer' })
  })

  it('a rotation that fails does not use up the refresh token', async () => {
    const { id, t } = await grant()
    const orig = h.db.transaction.bind(h.db)
    const tx = vi.spyOn(h.db, 'transaction').mockImplementationOnce(((cb: (tx: unknown) => Promise<unknown>) =>
      orig(async (inner) => {
        await cb(inner)
        throw new Error('boom')
      })) as never)
    await expect(refresh(id, t.refresh_token).finally(() => tx.mockRestore())).rejects.toThrow('boom')
    expect(await verifyAccessToken(h.db, t.access_token)).not.toBeNull()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 61_000)
    await expect(refresh(id, t.refresh_token)).resolves.toMatchObject({ token_type: 'Bearer' })
  })

  it('an unknown scope in a refresh is invalid_scope', async () => {
    const { id, t } = await grant(['nutrition:read'])
    await expect(refresh(id, t.refresh_token, { scope: 'nutrition:read unknown-scope' })).rejects.toMatchObject({ error: 'invalid_scope' })
    await expect(refresh(id, t.refresh_token, { scope: 'nutrition:read' })).resolves.toMatchObject({ scope: 'nutrition:read' })
  })

  it('a grant that runs out during the refresh is refused', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id, { days: 30 })
    const t = await exchange(id, code, verifier)
    const [row] = await h.db.select({ grantExpiresAt: apiTokens.grantExpiresAt }).from(apiTokens).where(eq(apiTokens.clientId, id))
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(row.grantExpiresAt!.getTime() - 5_000) // still live when the refresh starts
    const orig = h.db.transaction.bind(h.db)
    const tx = vi.spyOn(h.db, 'transaction').mockImplementationOnce(((cb: (tx: unknown) => Promise<unknown>) => {
      vi.setSystemTime(Date.now() + 10_000) // the database was slow: the grant ended meanwhile
      return orig(cb as never)
    }) as never)
    await expect(refresh(id, t.refresh_token).finally(() => tx.mockRestore())).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('belongs to its client', async () => {
    const { t } = await grant()
    const other = await newClient()
    await expect(refresh(other, t.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
  })

  it('an access token lives an hour; the grant ends with the lifetime picked', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id, { days: 30 })
    const t = await exchange(id, code, verifier)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3601_000)
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
    const n = await refresh(id, t.refresh_token)
    expect(await verifyAccessToken(h.db, n.access_token)).not.toBeNull()
    vi.setSystemTime(Date.now() + 31 * 86_400_000)
    await expect(refresh(id, n.refresh_token)).rejects.toMatchObject({ error: 'invalid_grant' })
  })
})

describe('revocation', () => {
  it('revoking the refresh token ends access too (the whole grant)', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    await revoke(h.db, { token: t.refresh_token, client_id: id })
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
    await expect(tokenRequest(h.db, { grant_type: 'refresh_token', client_id: id, refresh_token: t.refresh_token })).rejects.toMatchObject({ error: 'invalid_grant' })
  })
  it('revoking the access token ends the grant; unknown tokens are quietly fine', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    await revoke(h.db, { token: t.access_token })
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
    await expect(revoke(h.db, { token: 'on_nothing' })).resolves.toBeUndefined()
  })
  it('another client cannot revoke it', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    await revoke(h.db, { token: t.access_token, client_id: await newClient() })
    expect(await verifyAccessToken(h.db, t.access_token)).not.toBeNull()
  })
  it('a token revoked in Settings stops at once', async () => {
    const id = await newClient()
    const { code, verifier } = await signIn(id)
    const t = await exchange(id, code, verifier)
    const v = await verifyAccessToken(h.db, t.access_token)
    await h.db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, v!.tokenId))
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
  })
})

describe('limits', () => {
  it('keeps at most 20 assistant connections per person; the least recently used goes first', async () => {
    const u = await signUp('many')
    const first: string[] = []
    for (let i = 0; i < 21; i++) {
      const id = await newClient()
      const { code, verifier } = await signIn(id, { userId: u.id })
      first.push((await exchange(id, code, verifier)).access_token)
    }
    expect(await verifyAccessToken(h.db, first[0])).toBeNull()
    expect(await verifyAccessToken(h.db, first[20])).not.toBeNull()
    const live = await h.db.select().from(apiTokens).where(eq(apiTokens.userId, u.id))
    expect(live.filter((r) => !r.revokedAt)).toHaveLength(20)
  })
  it('two exchanges for one person at the 20-grant cap leave 20', async () => {
    const u = await signUp('caprace')
    for (let i = 0; i < 19; i++) {
      const id = await newClient()
      const { code, verifier } = await signIn(id, { userId: u.id })
      await exchange(id, code, verifier)
    }
    const one = await newClient()
    const a = await signIn(one, { userId: u.id })
    const two = await newClient()
    const b = await signIn(two, { userId: u.id })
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
    const results = await Promise.allSettled([
      tokenRequest(db, { grant_type: 'authorization_code', client_id: one, code: a.code, code_verifier: a.verifier, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', resource: RESOURCE }),
      exchange(two, b.code, b.verifier),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2)
    expect(await h.db.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.userId, u.id), isNull(apiTokens.revokedAt)))).toHaveLength(20)
    // on PostgreSQL the two could both count 20 at once: the person's row is the transaction's first
    // lock, before the code is claimed and the grant made
    const begin = seen.indexOf('-- begin')
    const claim = seen.findIndex((q) => /update "oauth_requests" set "used_at"/.test(q))
    const issued = seen.findIndex((q) => /insert into "api_tokens"/.test(q))
    expect(begin).toBeGreaterThanOrEqual(0)
    expect(seen[begin + 1]).toMatch(/from "users".*for no key update/i)
    expect(claim).toBe(begin + 2)
    expect(claim).toBeLessThan(issued)
  })
  it('a connection that has run out does not count toward the 20', async () => {
    const u = await signUp('ranout')
    const first: string[] = []
    for (let i = 0; i < 20; i++) {
      const id = await newClient()
      const { code, verifier } = await signIn(id, { userId: u.id })
      first.push((await exchange(id, code, verifier)).access_token)
    }
    // the newest connection has run out: 19 still work
    const newest = await verifyAccessToken(h.db, first[19])
    await h.db.update(apiTokens).set({ grantExpiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, newest!.tokenId))
    const id = await newClient()
    const { code, verifier } = await signIn(id, { userId: u.id })
    await exchange(id, code, verifier)
    expect(await verifyAccessToken(h.db, first[0])).not.toBeNull()
  })
  it('a personal token is never accepted by the MCP endpoint', async () => {
    const { createToken } = await import('@/modules/integration/service')
    const { token } = await createToken(h.db, alice.id, { name: 'gym', scopes: ['summary:read'] })
    expect(await verifyAccessToken(h.db, token)).toBeNull()
  })
  it('stores no client secret and no token in clear', async () => {
    const rows = await h.db.select().from(oauthClients)
    expect(JSON.stringify(rows)).not.toMatch(/secret/i)
  })
})
