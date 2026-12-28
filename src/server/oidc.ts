import * as oidc from 'openid-client'
import { and, eq, gt, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { getDb, type Db } from '@/db'
import { sessions, users } from '@/db/schema'
import { returnPath } from '@/lib/returnPath'
import { config } from './config'
import { clientIp, limit, notFound, route } from './http'
import { LIMITS } from './ratelimit'
import { authenticate, createSession, newToken, readCookie, SESSION_COOKIE, sessionCookie, setupCookie, sha256 } from './session'

const callback = '/api/v1/auth/oidc/callback'
const ttl = 300
const https = (url: URL) => url.protocol === 'https:' && !url.username && !url.password && !url.hash

function settings() {
  const c = config()
  if (!c.LOGIN_REQUIRED || !c.OIDC_ISSUER || !c.OIDC_CLIENT_ID || !c.OIDC_CLIENT_SECRET || !c.OIDC_USERS || c.COOKIE_SECURE === 'false') return
  try {
    const issuer = new URL(c.OIDC_ISSUER)
    const app = new URL(c.APP_URL)
    if (!c.APP_URL.startsWith('https://') || !https(issuer) || issuer.search || !https(app) || app.href !== app.origin + '/') return
    const assignments = z.record(z.string(), z.record(z.string().min(1), z.uuid())).parse(JSON.parse(c.OIDC_USERS))
    const accounts = assignments[c.OIDC_ISSUER]
    if (!accounts || !Object.keys(accounts).length) return
    return { issuer, accounts, origin: app.origin, clientId: c.OIDC_CLIENT_ID, secret: c.OIDC_CLIENT_SECRET }
  } catch {
    // Invalid settings must leave the other sign-in methods available.
  }
}

export const oidcEnabled = () => !!settings()

interface Attempt {
  expires: number
  flow?: { state: string; provider: oidc.Configuration; nonce: string; verifier: string; next: string }
}

// Claim synchronously, but keep the entry cancellable through the token exchange.
// As with passkeys, a single server process owns the outstanding attempts.
const attempts = new Map<string, Attempt>()
// A callback response can still be in transit after its authorization window ends.
const issuedSessions = new Map<string, { id: string; expiresAt: Date }>()
// Two tabs can request config before either receives a cookie. Distinct names
// keep a late response from hiding the binding that login or logout must cancel.
function browserBindings(req: Request) {
  const cookies = req.headers.get('cookie') ?? ''
  return Array.from(cookies.matchAll(/(?:^|;\s*)__Host-on_oidc_([A-Za-z0-9_-]{43})=1(?=;|$)/g), match => match[1])
}
const cookie = (value: string, age: number) =>
  `__Host-on_oidc_${value}=1; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`

// Establish the browser binding on the sign-in screen before initiating a flow.
export function oidcBrowserCookie(req: Request) {
  return browserBindings(req).length ? undefined : cookie(newToken(), ttl * 2)
}

export async function createBrowserSession(db: Db, userId: string, req: Request) {
  const session = await createSession(db, userId, req.headers.get('user-agent'))
  await cancelOidc(req)
  return session
}

export async function cancelOidc(req: Request) {
  const bindings = browserBindings(req)
  const issued = new Map<string, string>()
  for (const binding of bindings) {
    const id = issuedSessions.get(binding)?.id
    if (id) issued.set(binding, id)
    attempts.delete(binding)
  }
  // Keep the IDs available for a retry if the database is temporarily unreachable.
  if (issued.size) {
    const db = await getDb()
    await db.delete(sessions).where(inArray(sessions.id, [...issued.values()]))
    for (const [binding, id] of issued) {
      if (issuedSessions.get(binding)?.id === id) issuedSessions.delete(binding)
    }
  }
  return bindings.map(binding => cookie(binding, 0))
}

function redirect(location: string, ...cookies: string[]) {
  const headers = new Headers({ location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
  for (const value of cookies) headers.append('set-cookie', value)
  return new Response(null, { status: 303, headers })
}

// A cross-site navigation or another tab must not silently switch accounts.
async function signedIn(req: Request) {
  const token = readCookie(req, SESSION_COOKIE)
  if (!token) return false
  const browser = new Request(req.url, { headers: { cookie: SESSION_COOKIE + '=' + encodeURIComponent(token) } })
  return !!(await authenticate(await getDb(), browser))
}

export const start = route(async (req) => {
  const cfg = settings()
  if (!cfg) throw notFound()
  limit('oidc-start', clientIp(req), LIMITS.login)
  const failed = cfg.origin + '/login?oidc=failed'
  const bindings = browserBindings(req)
  const [binding] = bindings
  if (!binding) return redirect(cfg.origin + (await signedIn(req) ? '/' : '/login'))
  const now = Date.now()
  for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key)
  for (const [key, session] of issuedSessions) if (session.expiresAt.getTime() <= now) issuedSessions.delete(key)
  for (const key of bindings) attempts.delete(key)
  if (attempts.size >= 1000) return redirect(failed)
  const attempt: Attempt = { expires: now + ttl * 1000 }
  attempts.set(binding, attempt)
  try {
    if (await signedIn(req)) return redirect(cfg.origin + '/')
    // A live callback response may still be in transit. Another device can
    // revoke its session without clearing this browser's binding.
    const recorded = new Map<string, string>()
    for (const key of bindings) {
      const id = issuedSessions.get(key)?.id
      if (id) recorded.set(key, id)
    }
    if (recorded.size) {
      const db = await getDb()
      const live = await db.select({ id: sessions.id }).from(sessions)
        .where(and(inArray(sessions.id, [...recorded.values()]), gt(sessions.expiresAt, new Date()))).limit(1)
      if (live.length) return redirect(cfg.origin + '/')
      if (attempts.get(binding) !== attempt) return redirect(failed)
      for (const [key, id] of recorded) {
        if (issuedSessions.get(key)?.id === id) issuedSessions.delete(key)
      }
    }
    const provider = await oidc.discovery(cfg.issuer, cfg.clientId, {
      id_token_signed_response_alg: 'RS256',
    }, oidc.ClientSecretBasic(cfg.secret), { timeout: 5, execute: [oidc.enableNonRepudiationChecks] })
    const meta = provider.serverMetadata()
    if (meta.issuer !== config().OIDC_ISSUER || !meta.supportsPKCE('S256')) return redirect(failed)
    if (![meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri].every(url => url && https(new URL(url)))) return redirect(failed)
    const state = oidc.randomState()
    const nonce = oidc.randomNonce()
    const verifier = oidc.randomPKCECodeVerifier()
    const target = oidc.buildAuthorizationUrl(provider, {
      response_type: 'code', scope: 'openid', redirect_uri: cfg.origin + callback,
      state, nonce, code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    })
    if (attempts.get(binding) !== attempt || attempt.expires <= Date.now()) return redirect(failed)
    const next = returnPath(new URL(req.url).searchParams.get('next'))
    attempt.flow = { state, provider, nonce, verifier, next }
    // Keep the binding available for logout until even a last-minute session expires.
    return redirect(target.href, cookie(binding, ttl + config().SESSION_DAYS * 86400))
  } catch {
    // Provider errors can contain credentials or response bodies.
    return redirect(failed)
  } finally {
    if (!attempt.flow && attempts.get(binding) === attempt) attempts.delete(binding)
  }
})

export const finish = route(async (req) => {
  const cfg = settings()
  if (!cfg) throw notFound()
  limit('oidc-callback', clientIp(req), LIMITS.login)
  const failed = cfg.origin + '/login?oidc=failed'
  const url = new URL(req.url)
  const query = url.searchParams
  const state = query.get('state')
  // Next can expose the internal URL behind a TLS terminator. Only use forwarded
  // headers when the operator trusts a proxy that overwrites both on every request.
  const host = req.headers.get('x-forwarded-host')
  const proto = req.headers.get('x-forwarded-proto')
  const origin = config().TRUST_PROXY ? proto + '://' + host : url.origin
  if (origin !== cfg.origin || url.pathname !== callback || !state) return redirect(failed)
  const binding = browserBindings(req).find(key => attempts.get(key)?.flow?.state === state)
  if (!binding) return redirect(failed)
  const attempt = attempts.get(binding)
  const flow = attempt?.flow
  if (!attempt || !flow) return redirect(failed)
  attempt.flow = undefined
  try {
    if (url.search.length > 8192 || attempt.expires <= Date.now() || !query.get('code') || query.has('error') ||
        [...query.keys()].some(key => query.getAll(key).length !== 1)) return redirect(failed)
    if (await signedIn(req)) return redirect(cfg.origin + '/')
    const tokens = await oidc.authorizationCodeGrant(flow.provider, new URL(callback + url.search, cfg.origin), {
      expectedState: state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier,
    })
    const claims = tokens.claims()
    // This registration trusts only its own client ID, even when azp matches.
    if (Array.isArray(claims?.aud) && claims.aud.length !== 1) return redirect(failed)
    if (!claims?.sub || claims.iss !== config().OIDC_ISSUER || (claims.azp !== undefined && claims.azp !== cfg.clientId) ||
        claims.iat < attempt.expires / 1000 - ttl - 30 || claims.iat > Date.now() / 1000 + 30 || !Object.hasOwn(cfg.accounts, claims.sub)) return redirect(failed)
    const db = await getDb()
    const [user] = await db.select().from(users).where(eq(users.id, cfg.accounts[claims.sub]))
    if (!user || attempts.get(binding) !== attempt || attempt.expires <= Date.now()) return redirect(failed)
    const session = await createSession(db, user.id, req.headers.get('user-agent'))
    // Logout or a replacement may have arrived while the insert was pending.
    if (attempts.get(binding) !== attempt || attempt.expires <= Date.now()) {
      await db.delete(sessions).where(eq(sessions.id, sha256(session.token)))
      return redirect(failed)
    }
    // Logout can arrive before the browser receives this response and its session cookie.
    issuedSessions.set(binding, { id: sha256(session.token), expiresAt: session.expiresAt })
    return redirect(cfg.origin + flow.next, sessionCookie(session.token, session.expiresAt), setupCookie(!user.settings.onboarded))
  } catch {
    return redirect(failed)
  } finally {
    if (attempts.get(binding) === attempt) attempts.delete(binding)
  }
})
