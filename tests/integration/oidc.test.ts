import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { POST as passwordLogin } from '@/app/api/v1/auth/login/route'
import { GET as config } from '@/app/api/v1/auth/config/route'
import { resetRateLimits } from '@/server/ratelimit'
import { resetConfig } from '@/server/config'
import { call as callRoute, freshDb, cookieFrom, signUp } from '../helpers'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { GET as start } from '@/app/api/v1/auth/oidc/start/route'
import { GET as finish } from '@/app/api/v1/auth/oidc/callback/route'
import { GET as me } from '@/app/api/v1/me/route'
import { DELETE as signOutOthers } from '@/app/api/v1/me/sessions/route'
import { POST as logout } from '@/app/api/v1/auth/logout/route'
import { POST as createDeviceCode } from '@/app/api/v1/auth/device-code/route'
import { POST as redeemDeviceCode } from '@/app/api/v1/auth/device-code/redeem/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as options } from '@/app/api/v1/auth/passkey/register/options/route'
import { POST as register } from '@/app/api/v1/auth/passkey/register/route'
import { POST as loginOptions } from '@/app/api/v1/auth/passkey/options/route'
import { POST as login } from '@/app/api/v1/auth/passkey/route'
import type { PGlite } from '@electric-sql/pglite'
import { SoftPasskey } from '../webauthn-soft'


let db: Awaited<ReturnType<typeof freshDb>>
beforeAll(async () => { db = await freshDb() })
beforeEach(() => resetRateLimits())
afterAll(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  resetConfig()
  await db.close()
})

it('offers provider sign-in only when configured', async () => {
  vi.stubEnv('OIDC_ISSUER', '')
  resetConfig()
  const path = '/api/v1/auth/config'
  expect((await call(config, 'GET', path)).json.oidc).toBeFalsy()
  configure()
  expect((await call(config, 'GET', path)).json.oidc).toBe(true)
})

it('omits provider sign-in when OIDC is disabled and the proxy origin is missing', async () => {
  vi.stubEnv('OIDC_ISSUER', '')
  vi.stubEnv('TRUST_PROXY', 'true')
  resetConfig()
  const result = await callRoute(config, 'GET', '/api/v1/auth/config')
  expect(result.json.login).toBe(true)
  expect(result.json.oidc).toBeUndefined()
  expect(cookieFrom(result)).toBe('')
  vi.unstubAllEnvs()
  resetConfig()
})

it.each([false, true])('offers and starts OIDC only at the configured origin (trusted proxy: %s)', async (proxy) => {
  configure()
  vi.stubEnv('APP_URL', 'https://mobile.example:8443')
  vi.stubEnv('OIDC_ORIGIN', origin)
  vi.stubEnv('TRUST_PROXY', String(proxy))
  resetConfig()
  const provider = vi.fn(async () => Response.json({
    issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
    jwks_uri: issuer + '/keys', code_challenge_methods_supported: ['S256'],
  }))
  vi.stubGlobal('fetch', provider)

  const request = (publicUrl: string) => {
    const url = new URL(publicUrl)
    const host = publicUrl === origin ? 'FOOD.EXAMPLE:443' : url.host
    return proxy ? {
      baseUrl: 'http://internal.example',
      headers: { 'x-forwarded-host': host, 'x-forwarded-proto': url.protocol.slice(0, -1) },
    } : { baseUrl: publicUrl }
  }
  const configPath = '/api/v1/auth/config'
  const startPath = '/api/v1/auth/oidc/start'
  const canonical = await callRoute(config, 'GET', configPath, request(origin))
  expect(canonical.json.oidc).toBe(true)
  const cookie = cookieFrom(canonical)
  expect(cookie).toMatch(/^__Host-on_oidc_/)

  for (const alternateOrigin of ['https://mobile.example:8443', origin + ':8443']) {
    const alternateRequest = request(alternateOrigin)
    const alternate = await callRoute(config, 'GET', configPath, alternateRequest)
    expect(alternate.json.login).toBe(true)
    expect(alternate.json.oidc).toBeUndefined()
    expect(cookieFrom(alternate)).toBe('')
    expect((await callRoute(start, 'GET', startPath, { ...alternateRequest, cookie })).status).toBe(404)
  }
  expect(provider).not.toHaveBeenCalled()

  const started = await callRoute(start, 'GET', startPath, { ...request(origin), cookie })
  expect(started.status).toBe(303)
  const target = new URL(started.headers.get('location')!)
  expect(target.searchParams.get('redirect_uri')).toBe(origin + callback)
  expect(target.searchParams.get('code_challenge_method')).toBe('S256')
  vi.unstubAllEnvs()
  resetConfig()
})

function configure() {
  vi.stubEnv('APP_URL', 'https://food.example')
  vi.stubEnv('OIDC_ISSUER', 'https://id.example')
  vi.stubEnv('OIDC_CLIENT_ID', 'nutrition')
  vi.stubEnv('OIDC_CLIENT_SECRET', 'test')
  vi.stubEnv('OIDC_USERS', '{"https://id.example":{"subject":"12345678-1234-4234-8234-123456789abc"}}')
  resetConfig()
}

const issuer = 'https://id.example'
const origin = 'https://food.example'
const call: typeof callRoute = (handler, method, path, opts) =>
  callRoute(handler, method, path, { baseUrl: handler === config || handler === start ? origin : undefined, ...opts })
async function complete(path: string, cookie: string, base = origin, forwarded = {}) {
  const response = await finish(new Request(base + path, { headers: { cookie, ...forwarded } }), undefined)
  return { headers: response.headers, status: response.status }
}
const callback = '/api/v1/auth/oidc/callback'
const failed = 'https://food.example/login?oidc=failed'
const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url')

async function authorize(id: string, claims: object = {}, methods = ['S256'], wrongKey = false, metadata: object = {}, cookie?: string, next?: string, headers?: Record<string, string>) {
  configure()
  vi.stubEnv('OIDC_USERS', JSON.stringify({ [issuer]: { subject: id } }))
  resetConfig()
  const codes = new Map<string, URLSearchParams>()
  const provider = vi.fn(async (input: string, init: RequestInit) => {
    const url = new URL(input)
    if (url.pathname === '/.well-known/openid-configuration') return Response.json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/keys', code_challenge_methods_supported: methods, ...metadata,
    })
    if (url.pathname === '/keys') return Response.json({ keys: [(wrongKey ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : key).publicKey.export({ format: 'jwk' })] })
    const form = new URLSearchParams(String(init.body))
    const request = codes.get(form.get('code')!)
    codes.delete(form.get('code')!)
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (!request || request.get('code_challenge') !== challenge || form.get('redirect_uri') !== request.get('redirect_uri')) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 })
    }
    const now = Math.floor(Date.now() / 1000)
    const jwt = encode({ alg: 'RS256' }) + '.' + encode({
      iss: issuer, sub: 'subject', aud: 'nutrition', nonce: request.get('nonce'), exp: now + 60, iat: now, ...claims,
    })
    const signature = sign('sha256', Buffer.from(jwt), key.privateKey).toString('base64url')
    return Response.json({ access_token: 'access', token_type: 'Bearer', id_token: jwt + '.' + signature })
  })
  vi.stubGlobal('fetch', provider)
  const browser = cookie ?? cookieFrom(await call(config, 'GET', '/api/v1/auth/config'))
  const query = next ? '?next=' + encodeURIComponent(next) : ''
  const response = await call(start, 'GET', '/api/v1/auth/oidc/start' + query, { cookie: browser, headers })
  const target = new URL(response.headers.get('location')!)
  const params = target.searchParams
  const code = params.get('state')!
  codes.set(code, params)
  const path = callback + '?state=' + code + '&code=' + code
  return { target, cookie: cookieFrom(response) || browser, startHeaders: response.headers, path, provider }
}

it.each([
  ['/settings?tab=account&view=devices', '/settings?tab=account&view=devices'],
  ['https://other.example/', '/'], ['//other.example/', '/'], ['/\\other.example/', '/'],
  ['/\t/other.example/', '/'], ['/..//other.example/', '/'],
])('returns to a safe local destination for %j', async (next, expected) => {
  const a = await authorize((await signUp()).id, {}, ['S256'], false, {}, undefined, next)
  expect(a.target.searchParams.has('next')).toBe(false)
  const result = await complete(a.path + '&next=' + encodeURIComponent('//other.example/'), a.cookie)
  expect(result.headers.get('location')).toBe(origin + expected)
})

it('keeps the existing diary and passkey and issues a revocable session only once', async () => {
  configure()
  await signUp('admin')
  const passkey = new SoftPasskey('https://food.example', 'food.example')
  const opts = await call(options, 'POST', '/x', { body: { email: 'user@example.test', displayName: 'User' } })
  const account = await call(register, 'POST', '/x', { body: { cid: opts.json.cid, credential: passkey.create(opts.json.options) } })
  const date = '2026-03-05'
  const body = { date, mealSlot: 'lunch', custom: { name: 'Pasta', nutrients: { energy: 650 } }, amount: 1, unit: 'serving', sourceKind: 'custom' }
  expect((await call(add, 'POST', '/x', { cookie: cookieFrom(account), body })).status).toBe(201)
  const other = await signUp()
  const otherBody = { ...body, custom: { name: 'Rice', nutrients: { energy: 200 } } }
  expect((await call(add, 'POST', '/x', { cookie: other.cookie, body: otherBody })).status).toBe(201)
  const a = await authorize(account.json.user.id)
  expect(a.target.searchParams.get('code_challenge_method')).toBe('S256')
  expect(a.target.searchParams.get('redirect_uri')).toBe('https://food.example' + callback)
  expect(a.target.searchParams.get('scope')).toBe('openid')
  const results = await Promise.all([1, 2].map(() => complete(a.path, a.cookie)))
  expect(results.filter(r => r.headers.get('location') === failed)).toHaveLength(1)
  expect(a.provider.mock.calls.filter(([url]) => new URL(url).pathname === '/token')).toHaveLength(1)
  const cookie = cookieFrom(results.find(r => cookieFrom(r).startsWith('__Host-on_oidc_session_'))!)
  expect(cookie).not.toBe(cookieFrom(account))
  expect((await call(me, 'GET', '/x', { cookie })).json.user.role).toBe('user')
  expect((await call(day, 'GET', '/x', { cookie, params: { date } })).json.totals.food.totals.energy).toBe(650)
  const second = await authorize(other.id)
  const secondCookie = cookieFrom(await complete(second.path, second.cookie))
  expect((await call(me, 'GET', '/x', { cookie: secondCookie })).json.user.id).toBe(other.id)
  expect((await call(day, 'GET', '/x', { cookie: secondCookie, params: { date } })).json.totals.food.totals.energy).toBe(200)
  await call(logout, 'POST', '/x', { cookie })
  expect((await call(me, 'GET', '/x', { cookie: secondCookie })).status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie })).status).toBe(401)
  const challenge = await call(loginOptions, 'POST', '/x', { body: {} })
  const again = await call(login, 'POST', '/x', { body: { cid: challenge.json.cid, credential: passkey.get(challenge.json.options) } })
  expect(again.json.user.id).toBe(account.json.user.id)
})

it.each([
  { nonce: 'other' }, { nonce: undefined }, { aud: ['nutrition', 'gym'] }, { aud: ['nutrition', 'gym'], azp: 'gym' }, { aud: ['nutrition', 'gym'], azp: 'nutrition' }, { iss: 'https://other.example' }, { aud: 'gym' }, { azp: 'gym' },
  { iat: 1 }, { exp: 1 }, { iat: 4102444800 }, { sub: 'unknown', email: 'user@example.test', email_verified: true },
])('refuses incorrect or unassigned claims %j', async claims => {
  const account = await signUp()
  const a = await authorize(account.id, claims)
  const result = await complete(a.path, a.cookie)
  expect(result.headers.get('location')).toBe(failed)
  expect(result.headers.has('set-cookie')).toBe(false)
})

it('rejects a signature from a different key and a provider offering only plain PKCE', async () => {
  const account = await signUp()
  const a = await authorize(account.id, {}, ['S256'], true)
  expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
  expect((await authorize(account.id, {}, ['plain'])).target.href).toBe(failed)
})

it.each([
  (path: string) => path + '&state=other',
  (path: string) => path + '&error=access_denied',
  (path: string) => path + '&code=other',
  (path: string) => path.replace('state=', 'state=x'),
  (path: string) => path.replace('oidc/callback', 'gym/callback'),
])('rejects ambiguous or misplaced callbacks before exchange %#', async change => {
  const a = await authorize((await signUp()).id)
  expect((await complete(change(a.path), a.cookie)).headers.get('location')).toBe(failed)
  expect(a.provider).toHaveBeenCalledTimes(1)
})

it('binds the callback to the browser and public origin without consuming other attempts', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  for (const cookie of ['', 'gym_session=other', a.cookie.split('=')[0] + '=wrong']) {
    expect((await complete(a.path, cookie)).headers.get('location')).toBe(failed)
  }
  for (const base of ['http://food.example', 'https://gym.example', 'https://food.example:444']) {
    expect((await complete(a.path, a.cookie, base)).headers.get('location')).toBe(failed)
  }
  expect(a.provider).toHaveBeenCalledTimes(1)
  expect(cookieFrom(await complete(a.path, a.cookie))).toMatch(/^__Host-on_oidc_session_/)
})

it('accepts a singleton audience array for this client', async () => {
  const a = await authorize((await signUp()).id, { aud: ['nutrition'], azp: 'nutrition' })
  expect(cookieFrom(await complete(a.path, a.cookie))).toMatch(/^__Host-on_oidc_session_/)
})

it('rejects mismatched discovery and insecure endpoints', async () => {
  const account = await signUp()
  for (const metadata of [{ issuer: 'https://other.example' }, { token_endpoint: 'http://id.example/token' }]) {
    expect((await authorize(account.id, {}, ['S256'], false, metadata)).target.href).toBe(failed)
  }
})

it('expires unused attempts before exchanging a code', async () => {
  const a = await authorize((await signUp()).id)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + 301_000)
    expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
    expect(a.provider).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it.each([
  ['OIDC_ISSUER', ''], ['OIDC_CLIENT_SECRET', ''], ['APP_URL', 'http://food.example'],
  ['LOGIN_REQUIRED', 'false'], ['COOKIE_SECURE', 'false'], ['OIDC_USERS', 'invalid'],
  ['OIDC_ORIGIN', 'https://food.example/path'], ['OIDC_ORIGIN', 'http://food.example'],
])('disables both routes for %s=%s', async (name, value) => {
  configure()
  vi.stubEnv(name, value)
  resetConfig()
  const provider = vi.fn()
  vi.stubGlobal('fetch', provider)
  for (const handler of [start, finish]) {
    const result = await call(handler, 'GET', callback)
    expect(result.status).toBe(404)
    expect(result.headers.has('set-cookie')).toBe(false)
  }
  expect(provider).not.toHaveBeenCalled()
  vi.unstubAllEnvs()
  resetConfig()
})

it('uses forwarded origin only behind a trusted proxy', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const internal = 'http://internal.example'
  const headers = { 'x-forwarded-host': 'FOOD.EXAMPLE:443', 'x-forwarded-proto': 'https' }
  expect((await complete(a.path, a.cookie, internal, headers)).headers.get('location')).toBe(failed)
  vi.stubEnv('TRUST_PROXY', 'true')
  resetConfig()
  for (const bad of [
    { ...headers, 'x-forwarded-host': 'gym.example' },
    { ...headers, 'x-forwarded-host': 'food.example:443/' },
    { ...headers, 'x-forwarded-host': 'gym.example@food.example' },
    { ...headers, 'x-forwarded-proto': 'http' },
    {},
  ]) {
    expect((await complete(a.path, a.cookie, internal, bad)).headers.get('location')).toBe(failed)
  }
  expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
  expect(a.provider).toHaveBeenCalledTimes(1)
  expect(cookieFrom(await complete(a.path, a.cookie, internal, headers))).toMatch(/^__Host-on_oidc_session_/)
  vi.stubEnv('TRUST_PROXY', 'false')
  resetConfig()
})

it('limits discovery even when an untrusted caller changes forwarding headers', async () => {
  configure()
  vi.stubEnv('TRUST_PROXY', 'false')
  resetConfig()
  const cookie = cookieFrom(await call(config, 'GET', '/api/v1/auth/config'))
  const provider = vi.fn(async () => new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', provider)
  for (let i = 0; i < 11; i++) {
    const headers = { 'x-forwarded-for': String(i), 'cf-connecting-ip': String(i), 'x-real-ip': String(i) }
    const result = await call(start, 'GET', '/api/v1/auth/oidc/start', { headers, cookie })
    expect(result.status).toBe(i < 10 ? 303 : 429)
  }
  expect(provider).toHaveBeenCalledTimes(10)
})

it('consumes a browser-bound attempt even when the callback query is too long', async () => {
  const a = await authorize((await signUp()).id)
  const oversized = await complete(a.path + '&extra=' + 'x'.repeat(8192), a.cookie)
  expect(oversized.headers.get('location')).toBe(failed)
  expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
  expect(a.provider).toHaveBeenCalledTimes(1)
})

it('does not replace a session already present at start or established before the callback', async () => {
  const current = await signUp()
  const other = await signUp()
  const a = await authorize(other.id)
  const signedIn = await call(start, 'GET', '/api/v1/auth/oidc/start', { cookie: current.cookie })
  expect(signedIn.headers.get('location')).toBe(origin + '/')
  expect(signedIn.headers.has('set-cookie')).toBe(false)
  const result = await complete(a.path, a.cookie + '; ' + current.cookie)
  expect(result.headers.get('location')).toBe(origin + '/')
  expect(result.headers.has('set-cookie')).toBe(false)
  expect(a.provider).toHaveBeenCalledTimes(1)
  expect((await call(me, 'GET', '/x', { cookie: current.cookie })).json.user.id).toBe(current.id)
})

it('allows just one of two overlapping callbacks in one browser and refuses the other after logout', async () => {
  const first = await signUp()
  const second = await signUp()
  const a = await authorize(first.id, { sub: 'first' })
  const b = await authorize(second.id, {}, ['S256'], false, {}, a.cookie)
  vi.stubEnv('OIDC_USERS', JSON.stringify({ [issuer]: { first: first.id, subject: second.id } }))
  resetConfig()
  const cookie = b.cookie
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
    const code = new URLSearchParams(String(init.body)).get('code')
    return (code && a.path.endsWith(code) ? a.provider : b.provider)(input, init)
  })
  const results = await Promise.all([complete(a.path, cookie), complete(b.path, cookie)])
  const sessions = results.map(cookieFrom).filter(value => value.startsWith('__Host-on_oidc_session_'))
  expect(sessions).toHaveLength(1)
  expect(a.provider).toHaveBeenCalledTimes(1)
  expect((await call(me, 'GET', '/x', { cookie: sessions[0] })).json.user.id).toBe(second.id)
  await call(logout, 'POST', '/x', { cookie: sessions[0] + '; ' + cookie })
  expect((await complete(a.path, cookie)).headers.get('location')).toBe(failed)
  expect((await call(me, 'GET', '/x', { cookie: sessions[0] })).status).toBe(401)
})

it('allows a new sign-in after another device revokes the previous session', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const cookie = cookieFrom(await complete(a.path, a.cookie))
  const path = '/api/v1/auth/oidc/start'
  const browser = a.cookie + '; ' + cookie
  expect((await call(start, 'GET', path, { cookie: a.cookie })).headers.get('location')).toBe(origin + '/')
  expect((await call(signOutOthers, 'DELETE', '/api/v1/me/sessions', { cookie: account.cookie })).status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie })).status).toBe(401)
  const retry = await call(start, 'GET', path, { cookie: browser })
  expect(new URL(retry.headers.get('location')!).origin).toBe(issuer)
})

it('keeps the revocation record if a newer session arrives during a stale session check', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  await complete(a.path, a.cookie)
  await call(signOutOthers, 'DELETE', '/api/v1/me/sessions', { cookie: account.cookie })
  const b = cookieFrom(await call(config, 'GET', '/api/v1/auth/config'))

  const checked = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const client = (db.db as unknown as { $client: PGlite }).$client
  const query = client.query.bind(client)
  const read = vi.spyOn(client, 'query').mockImplementationOnce(async (...args) => {
    const rows = await query(...args)
    checked.resolve()
    await release.promise
    return rows
  })

  const pending = call(start, 'GET', '/api/v1/auth/oidc/start', { cookie: b + '; ' + a.cookie })
  let latest = ''
  try {
    await checked.promise
    const retry = await authorize(account.id, {}, ['S256'], false, {}, a.cookie)
    latest = cookieFrom(await complete(retry.path, retry.cookie))
    expect((await call(me, 'GET', '/x', { cookie: latest })).status).toBe(200)
  } finally {
    release.resolve()
    await pending
    read.mockRestore()
  }
  await call(logout, 'POST', '/x', { cookie: a.cookie })
  expect((await call(me, 'GET', '/x', { cookie: latest })).status).toBe(401)
})

it('revokes a delayed callback session when logout is retried after a database failure', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const response = await complete(a.path, a.cookie)
  const delayed = cookieFrom(response)
  await withFailedRevocation(delayed, async () => {
    const result = await call(logout, 'POST', '/x', { cookie: account.cookie + '; ' + a.cookie })
    expect(result.status).toBe(500)
    expect(cookieFrom(result)).toBe('on_session=')
    expect((await call(me, 'GET', '/x', { cookie: account.cookie })).status).toBe(401)
  })
  expect((await call(logout, 'POST', '/x', { cookie: a.cookie })).status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
})

async function withFailedRevocation(cookie: string, exercise: () => Promise<void>) {
  const client = (db.db as unknown as { $client: PGlite }).$client
  const id = createHash('sha256').update(cookie.slice(cookie.indexOf('=') + 1)).digest('hex')
  await client.exec(`
    CREATE FUNCTION fail_oidc_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.id = '${id}' THEN RAISE EXCEPTION 'Session deletion unavailable'; END IF;
      RETURN OLD;
    END $$;
    CREATE TRIGGER fail_oidc_revocation BEFORE DELETE ON sessions
      FOR EACH ROW EXECUTE FUNCTION fail_oidc_revocation();
  `)
  try {
    await exercise()
  } finally {
    await client.exec('DROP TRIGGER fail_oidc_revocation ON sessions; DROP FUNCTION fail_oidc_revocation()')
  }
}

it('allows retrying the same device code after an OIDC handoff failure', async () => {
  const delayedAccount = await signUp()
  const account = await signUp()
  const a = await authorize(delayedAccount.id)
  const delayed = cookieFrom(await complete(a.path, a.cookie))
  const issued = await call(createDeviceCode, 'POST', '/x', { cookie: account.cookie })
  expect(issued.status).toBe(200)
  const input = { cookie: a.cookie, body: { code: issued.json.code } }
  await withFailedRevocation(delayed, async () => {
    const attempt = await call(redeemDeviceCode, 'POST', '/x', input)
    expect(attempt.status).toBe(500)
    expect(attempt.headers.has('set-cookie')).toBe(false)
  })
  const retry = await call(redeemDeviceCode, 'POST', '/x', input)
  expect(retry.status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie: cookieFrom(retry) })).json.user.id).toBe(account.id)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
  expect((await call(redeemDeviceCode, 'POST', '/x', input)).status).toBe(401)
})

it('keeps the device-code session when an older OIDC cookie arrives last', async () => {
  const providerAccount = await signUp()
  const account = await signUp()
  const a = await authorize(providerAccount.id)
  const delayed = cookieFrom(await complete(a.path, a.cookie))
  const issued = await call(createDeviceCode, 'POST', '/x', { cookie: account.cookie })
  expect(issued.status).toBe(200)
  const response = await call(redeemDeviceCode, 'POST', '/x', { cookie: a.cookie, body: { code: issued.json.code } })
  expect(response.status).toBe(200)
  const jar = new Map<string, string>()
  for (const cookie of [a.cookie, cookieFrom(response), delayed]) {
    jar.set(cookie.slice(0, cookie.indexOf('=')), cookie)
  }
  const cookie = [...jar.values()].join('; ')
  expect((await call(me, 'GET', '/x', { cookie })).json.user?.id).toBe(account.id)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
})

it('allows a new OIDC sign-in after a session write fails', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const client = (db.db as unknown as { $client: PGlite }).$client
  await client.exec(`
    CREATE FUNCTION fail_session_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Session cleanup unavailable'; END $$;
    CREATE TRIGGER fail_session_cleanup BEFORE DELETE ON sessions
      FOR EACH STATEMENT EXECUTE FUNCTION fail_session_cleanup();
  `)
  try {
    expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
  } finally {
    await client.exec('DROP TRIGGER fail_session_cleanup ON sessions; DROP FUNCTION fail_session_cleanup()')
  }
  const retry = await authorize(account.id, {}, ['S256'], false, {}, a.cookie)
  const result = await complete(retry.path, retry.cookie)
  expect((await call(me, 'GET', '/x', { cookie: cookieFrom(result) })).json.user.id).toBe(account.id)
})

it('starts a new flow while an invalidated callback is finishing its session write', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const inserted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const client = (db.db as unknown as { $client: PGlite }).$client
  const transaction = client.transaction.bind(client)
  const held = vi.spyOn(client, 'transaction').mockImplementation(async (...args) => {
    const result = await transaction(...args)
    inserted.resolve()
    await release.promise
    return result
  })
  const stale = complete(a.path, a.cookie)
  await inserted.promise
  const retry = call(start, 'GET', '/api/v1/auth/oidc/start', { cookie: a.cookie })
  try {
    // Let start reach its next database query, if it makes one before the write settles.
    await Promise.race([retry, new Promise(resolve => setTimeout(resolve, 50))])
  } finally {
    release.resolve()
    await stale
    held.mockRestore()
  }
  expect((await stale).headers.get('location')).toBe(failed)
  expect(new URL((await retry).headers.get('location')!).origin).toBe(issuer)
})

it('allows a same-origin retry when the callback never delivered its session cookie', async () => {
  const a = await authorize((await signUp()).id)
  const delayed = cookieFrom(await complete(a.path, a.cookie))
  const retry = await call(start, 'GET', '/api/v1/auth/oidc/start?next=%2Fsettings', {
    cookie: a.cookie, headers: { 'sec-fetch-site': 'same-origin' },
  })
  expect(new URL(retry.headers.get('location')!).origin).toBe(issuer)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
})

it('keeps the newer OIDC session when a revoked callback cookie arrives last', async () => {
  const first = await authorize((await signUp()).id)
  const delayed = cookieFrom(await complete(first.path, first.cookie))
  const account = await signUp()
  const retry = await authorize(account.id, {}, ['S256'], false, {}, first.cookie, '/settings?tab=account', {
    'sec-fetch-site': 'same-origin',
  })
  expect(retry.target.origin).toBe(issuer)
  const completed = await complete(retry.path, retry.cookie)
  expect(completed.headers.get('location')).toBe(origin + '/settings?tab=account')
  const current = cookieFrom(completed)
  const jar = new Map<string, string>()
  for (const cookie of [retry.cookie, current, delayed]) {
    jar.set(cookie.slice(0, cookie.indexOf('=')), cookie)
  }
  const cookie = [...jar.values()].join('; ')
  expect((await call(me, 'GET', '/x', { cookie })).json.user?.id).toBe(account.id)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
  const stale = Array.from({ length: 20 }, (_, i) =>
    '__Host-on_oidc_session_0000000000000_' + String(i).padStart(12, '0') + '=' + 'A'.repeat(43))
  const crowded = [...stale, cookie].join('; ')
  expect((await call(me, 'GET', '/x', { cookie: crowded })).json.user?.id).toBe(account.id)
  const logoutResult = await call(logout, 'POST', '/x', { cookie: crowded })
  expect(logoutResult.status).toBe(200)
  const cleared = logoutResult.headers.getSetCookie().map(value => value.split('=')[0])
  expect(cleared.length).toBeLessThanOrEqual(18)
  expect(cleared).toContain(current.split('=')[0])
  expect(cleared).toContain(delayed.split('=')[0])
  expect((await call(me, 'GET', '/x', { cookie: current })).status).toBe(401)
})

it.each([true, false])('keeps the requested destination for an OIDC session with browser binding %j', async withBinding => {
  const a = await authorize((await signUp()).id)
  const session = cookieFrom(await complete(a.path, a.cookie))
  const cookie = withBinding ? a.cookie + '; ' + session : session
  for (const [next, expected] of [['/settings?tab=account#details', '/settings?tab=account#details'], ['//other.example/', '/']]) {
    const result = await call(start, 'GET', '/api/v1/auth/oidc/start?next=' + encodeURIComponent(next), { cookie })
    expect(result.headers.get('location')).toBe(origin + expected)
    expect(result.headers.has('set-cookie')).toBe(false)
  }
})

it('revokes an OIDC session beyond the authentication cookie limit at logout', async () => {
  const a = await authorize((await signUp()).id)
  const session = cookieFrom(await complete(a.path, a.cookie))
  const newer = Array.from({ length: 16 }, (_, i) =>
    '__Host-on_oidc_session_9999999999999_' + String(i).padStart(12, '0') + '=' + 'A'.repeat(43))
  const cookie = [...newer, session].join('; ')
  expect((await call(me, 'GET', '/x', { cookie })).status).toBe(401)
  const result = await call(logout, 'POST', '/x', { cookie })
  expect(result.status).toBe(200)
  const cleared = result.headers.getSetCookie().map(value => value.split('=')[0])
  const remaining = [...newer, session].filter(value => !cleared.includes(value.split('=')[0])).join('; ')
  expect((await call(me, 'GET', '/x', { cookie: remaining })).status).toBe(401)
  expect((await call(me, 'GET', '/x', { cookie: session })).status).toBe(401)
})

it('rejects a new provider attempt while logout revokes the browser sessions', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  const delayed = cookieFrom(await complete(a.path, a.cookie))
  const revoked = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const client = (db.db as unknown as { $client: PGlite }).$client
  const query = client.query.bind(client)
  const held = vi.spyOn(client, 'query').mockImplementationOnce(async (...args) => {
    const result = await query(...args)
    revoked.resolve()
    await release.promise
    return result
  })
  const leaving = call(logout, 'POST', '/x', { cookie: a.cookie })
  await revoked.promise
  try {
    const retry = await call(start, 'GET', '/api/v1/auth/oidc/start', {
      cookie: a.cookie, headers: { 'sec-fetch-site': 'same-origin' },
    })
    expect(retry.headers.get('location')).toBe(failed)
  } finally {
    release.resolve()
    await leaving
    held.mockRestore()
  }
  expect((await leaving).status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
})

it.each([0, 301])('revokes a delayed callback session after logout at %i seconds', async delay => {
  const a = await authorize((await signUp()).id)
  const response = await complete(a.path, a.cookie)
  expect(cookieFrom(response)).toMatch(/^__Host-on_oidc_session_/)
  const binding = a.startHeaders.get('set-cookie')!
  expect(Number(binding.match(/Max-Age=(\d+)/)?.[1])).toBeGreaterThan(delay)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.now() + delay * 1000)
    if (delay) {
      // Another browser starts sign-in and triggers cleanup of expired attempts.
      const other = await call(config, 'GET', '/api/v1/auth/config')
      await call(start, 'GET', '/api/v1/auth/oidc/start', { cookie: cookieFrom(other) })
    }
    await call(logout, 'POST', '/x', { cookie: a.cookie })
    expect((await call(me, 'GET', '/x', { cookie: cookieFrom(response) })).status).toBe(401)
  } finally {
    vi.useRealTimers()
  }
})

it('cancels a pending callback when the browser signs out', async () => {
  const account = await signUp()
  const a = await authorize(account.id)
  await call(logout, 'POST', '/x', { cookie: account.cookie + '; ' + a.cookie })
  expect((await complete(a.path, a.cookie)).headers.get('location')).toBe(failed)
  expect(a.provider).toHaveBeenCalledTimes(1)
})

it.each(['logout', 'password login', 'delayed config', 'expiry', 'replacement'])('handles %s during the token exchange', async action => {
  configure()
  const delayed = action === 'delayed config' ? await call(config, 'GET', '/api/v1/auth/config') : undefined
  if (delayed) expect(cookieFrom(delayed)).toBeTruthy()
  const a = await authorize((await signUp()).id)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (new URL(input).pathname === '/token') {
      entered.resolve()
      await release.promise
    }
    return a.provider(input, init)
  })
  const pending = complete(a.path, a.cookie)
  await entered.promise
  if (action === 'logout') await call(logout, 'POST', '/x', { cookie: a.cookie })
  if (action === 'password login' || delayed) {
    const other = await signUp()
    // Apply the second tab's Set-Cookie after the callback has started.
    const late = delayed && cookieFrom(delayed)
    const cookie = late && late.split('=')[0] !== a.cookie.split('=')[0] ? a.cookie + '; ' + late : late || a.cookie
    const result = await call(passwordLogin, 'POST', '/x', { cookie, body: { email: other.email, password: 'correct horse battery' } })
    expect(result.status).toBe(200)
    expect((await call(me, 'GET', '/x', { cookie: cookieFrom(result) })).json.user.id).toBe(other.id)
  }
  if (action === 'expiry') {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 301_000)
  }
  if (action === 'replacement') await call(start, 'GET', '/api/v1/auth/oidc/start', { cookie: a.cookie })
  release.resolve()
  const result = await pending
  vi.useRealTimers()
  if (action === 'replacement') expect(result.headers.has('set-cookie')).toBe(false)
  expect(result.headers.get('location')).toBe(failed)
  expect(result.headers.has('set-cookie')).toBe(false)
  expect((await call(me, 'GET', '/x', { cookie: cookieFrom(result) })).status).toBe(401)
})

it.each(['', '__Host-on_oidc=invalid', '__Host-on_oidc=' + 'x'.repeat(1000)])('requires a valid browser binding before starting authorization %#', async cookie => {
  configure()
  const provider = vi.fn()
  vi.stubGlobal('fetch', provider)
  const result = await call(start, 'GET', '/api/v1/auth/oidc/start', { cookie })
  expect(result.headers.get('location')).toBe(origin + '/login')
  expect(provider).not.toHaveBeenCalled()
})

it.each(['logout', 'password login', 'newer start'])('handles %s during discovery', async action => {
  const account = await signUp()
  configure()
  const cookie = cookieFrom(await call(config, 'GET', '/api/v1/auth/config'))
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  vi.stubGlobal('fetch', async () => {
    entered.resolve()
    await release.promise
    return Response.json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/keys', code_challenge_methods_supported: ['S256'],
    })
  })
  const pending = call(start, 'GET', '/api/v1/auth/oidc/start', { cookie })
  await entered.promise
  if (action === 'logout') await call(logout, 'POST', '/x', { cookie })
  if (action === 'password login') {
    await call(passwordLogin, 'POST', '/x', { cookie, body: { email: account.email, password: 'correct horse battery' } })
  }
  const newer = action === 'newer start' ? await authorize(account.id, {}, ['S256'], false, {}, cookie) : undefined
  release.resolve()
  const stale = await pending
  expect(stale.headers.get('location')).toBe(failed)
  expect(stale.headers.has('set-cookie')).toBe(false)
  if (newer) expect(cookieFrom(await complete(newer.path, cookie))).toMatch(/^__Host-on_oidc_session_/)
})

it('revokes a delayed callback session after the server process restarts', async () => {
  const a = await authorize((await signUp()).id)
  const delayed = cookieFrom(await complete(a.path, a.cookie))
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(200)
  vi.resetModules()
  const { POST: restartedLogout } = await import('@/app/api/v1/auth/logout/route')
  expect((await call(restartedLogout, 'POST', '/x', { cookie: a.cookie })).status).toBe(200)
  expect((await call(me, 'GET', '/x', { cookie: delayed })).status).toBe(401)
})
