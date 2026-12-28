import * as oidc from 'openid-client'
import { and, eq, gt, inArray, isNotNull, or } from 'drizzle-orm'
import { z } from 'zod'
import { getDb, type Db } from '@/db'
import { sessions, users } from '@/db/schema'
import { returnPath } from '@/lib/returnPath'
import { OIDC_SESSION_COOKIE_LOOKUP_LIMIT, OIDC_SESSION_COOKIE_PREFIX, SESSION_COOKIE, oidcSessionCookies } from '@/lib/sessionCookies'
import { config, cookieSecure } from './config'
import { HttpError, clientIp, limit, notFound, route } from './http'
import { LIMITS } from './ratelimit'
import { authenticateBrowser, clearSessionCookie, createSession, newToken, readCookie, sessionCookie, sha256, type User } from './session'

const callback = '/api/v1/auth/oidc/callback'
const ttl = 300
const revocationCookieLimit = 200
const https = (url: URL) => url.protocol === 'https:' && !url.username && !url.password && !url.hash

function settings() {
  const c = config()
  if (!c.LOGIN_REQUIRED || !c.OIDC_ISSUER || !c.OIDC_CLIENT_ID || !c.OIDC_CLIENT_SECRET || !c.OIDC_USERS || !cookieSecure()) return
  try {
    const issuer = new URL(c.OIDC_ISSUER)
    const publicUrl = c.OIDC_ORIGIN || c.APP_URL
    const app = new URL(publicUrl)
    if (!publicUrl.startsWith('https://') || !https(issuer) || issuer.search || !https(app) || app.href !== app.origin + '/') return
    const assignments = z.record(z.string(), z.record(z.string().min(1), z.uuid())).parse(JSON.parse(c.OIDC_USERS))
    const accounts = assignments[c.OIDC_ISSUER]
    if (!accounts || !Object.keys(accounts).length) return
    return { issuer, accounts, origin: app.origin, clientId: c.OIDC_CLIENT_ID, secret: c.OIDC_CLIENT_SECRET }
  } catch {
    // Invalid settings must leave the other sign-in methods available.
  }
}

function requestOrigin(req: Request) {
  // Next can expose the internal URL behind a TLS terminator. Only use forwarded
  // headers when the operator trusts a proxy that overwrites both on every request.
  if (!config().TRUST_PROXY) return new URL(req.url).origin
  const proto = req.headers.get('x-forwarded-proto')
  const host = req.headers.get('x-forwarded-host')
  if (proto !== 'https' || !host || /[\s,/@\\?#%]/.test(host)) return
  try {
    return new URL('https://' + host).origin
  } catch {
    // A malformed forwarded host cannot match the configured origin.
  }
}

export function oidcEnabled(req: Request) {
  const cfg = settings()
  return !!cfg && requestOrigin(req) === cfg.origin
}

interface Attempt {
  expires: number
  flow?: { state: string; provider: oidc.Configuration; nonce: string; verifier: string; next: string }
}

// Claim synchronously, but keep the entry cancellable through the token exchange.
// As with passkeys, a single server process owns the outstanding attempts.
const attempts = new Map<string, Attempt>()
const pendingSessions = new Map<string, Promise<Response>>()
const cancelling = new Map<string, number>()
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

export async function createBrowserSession(db: Db, req: Request, identify: (db: Db) => Promise<User>) {
  // An unsuccessful handoff must leave one-time codes and new accounts retryable.
  return withOidcCancellation(req, async bindings => {
    await waitForSessionWrites(bindings)
    return db.transaction(async tx => {
      const connection = tx as unknown as Db
      const user = await identify(connection)
      const oidc = oidcCookiesForRevocation(req)
      if (bindings.length || oidc.length) await revokeOidcSessions(connection, bindings, oidc.map(cookie => cookie.token))
      const session = await createSession(connection, user.id, req.headers.get('user-agent'))
      return { user, ...session }
    })
  })
}

function waitForSessionWrites(bindings: string[]) {
  return Promise.allSettled(bindings.map(key => pendingSessions.get(key)))
}

function oidcCookiesForRevocation(req: Request) {
  // Examine all credentials in a standard-sized HTTP header before reporting a successful logout.
  const cookies = oidcSessionCookies(req, revocationCookieLimit + 1)
  if (cookies.length > revocationCookieLimit) throw new HttpError(431, 'too_many_cookies', 'Too many session cookies')
  return cookies
}

async function revokeOidcSessions(db: Db, bindings: string[], tokens: string[]) {
  await db.delete(sessions).where(or(
    bindings.length ? inArray(sessions.oidcBinding, bindings.map(sha256)) : undefined,
    tokens.length ? and(isNotNull(sessions.oidcBinding), inArray(sessions.id, tokens.map(sha256))) : undefined,
  ))
}

export async function withOidcCancellation<T>(req: Request, action: (bindings: string[]) => Promise<T>): Promise<T> {
  const bindings = browserBindings(req)
  for (const binding of bindings) {
    cancelling.set(binding, (cancelling.get(binding) ?? 0) + 1)
    attempts.delete(binding)
  }
  try {
    return await action(bindings)
  } finally {
    for (const binding of bindings) {
      const remaining = (cancelling.get(binding) ?? 1) - 1
      if (remaining) cancelling.set(binding, remaining)
      else cancelling.delete(binding)
    }
  }
}

export async function cancelOidc(req: Request, bindings: string[]) {
  const oidc = oidcCookiesForRevocation(req)
  if (!bindings.length && !oidc.length) return []
  await waitForSessionWrites(bindings)
  await revokeOidcSessions(await getDb(), bindings, oidc.map(cookie => cookie.token))
  return [
    ...oidc.slice(0, OIDC_SESSION_COOKIE_LOOKUP_LIMIT).map(({ name }) => clearSessionCookie(name)),
    ...bindings.map(binding => cookie(binding, 0)),
  ]
}

function redirect(location: string, ...cookies: string[]) {
  const headers = new Headers({ location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
  for (const value of cookies) headers.append('set-cookie', value)
  return new Response(null, { status: 303, headers })
}

// A cross-site navigation or another tab must not silently switch accounts.
async function signedIn(req: Request) {
  if (!readCookie(req, SESSION_COOKIE) && !oidcSessionCookies(req).length) return false
  return !!(await authenticateBrowser(await getDb(), req))
}

export const start = route(async (req) => {
  const cfg = settings()
  if (!cfg || requestOrigin(req) !== cfg.origin) throw notFound()
  limit('oidc-start', clientIp(req), LIMITS.login)
  const next = returnPath(new URL(req.url).searchParams.get('next'))
  const failed = cfg.origin + '/login?oidc=failed'
  const bindings = browserBindings(req)
  const [binding] = bindings
  if (!binding) return redirect(cfg.origin + (await signedIn(req) ? next : '/login'))
  if (bindings.some(key => cancelling.has(key))) return redirect(failed)
  const now = Date.now()
  for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key)
  for (const key of bindings) attempts.delete(key)
  if (attempts.size >= 1000) return redirect(failed)
  const attempt: Attempt = { expires: now + ttl * 1000 }
  attempts.set(binding, attempt)
  try {
    if (await signedIn(req)) return redirect(cfg.origin + next)
    // Let an invalidated callback finish deleting its session before we look it up.
    await waitForSessionWrites(bindings)
    if (attempts.get(binding) !== attempt) return redirect(failed)
    // A live callback response may still be in transit. Another device can
    // revoke its session without clearing this browser's binding.
    const db = await getDb()
    const live = await db.select({ id: sessions.id }).from(sessions)
      .where(and(inArray(sessions.oidcBinding, bindings.map(sha256)), gt(sessions.expiresAt, new Date())))
    if (attempts.get(binding) !== attempt) return redirect(failed)
    if (live.length) {
      // A stopped navigation can leave a session whose cookie never reached the browser.
      // Only a new same-origin start may replace it.
      if (req.headers.get('sec-fetch-site') !== 'same-origin') return redirect(cfg.origin + '/')
      await db.delete(sessions).where(inArray(sessions.id, live.map(session => session.id)))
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
  if (requestOrigin(req) !== cfg.origin || url.pathname !== callback || !state) return redirect(failed)
  const binding = browserBindings(req).find(key => attempts.get(key)?.flow?.state === state)
  if (!binding) return redirect(failed)
  const attempt = attempts.get(binding)
  const flow = attempt?.flow
  if (!attempt || !flow) return redirect(failed)
  attempt.flow = undefined
  try {
    if (url.search.length > 8192 || attempt.expires <= Date.now() || !query.get('code') || query.has('error') ||
        [...query.keys()].some(key => query.getAll(key).length !== 1)) return redirect(failed)
    if (await signedIn(req)) return redirect(cfg.origin + flow.next)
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
    const pending = (async () => {
      // The binding lets logout revoke the session before the response reaches the browser.
      const session = await db.transaction(async tx => {
        const session = await createSession(tx as unknown as Db, user.id, req.headers.get('user-agent'), sha256(binding))
        if (attempts.get(binding) !== attempt || attempt.expires <= Date.now()) tx.rollback()
        return session
      })
      if (attempts.get(binding) !== attempt || attempt.expires <= Date.now()) {
        await db.delete(sessions).where(eq(sessions.id, sha256(session.token)))
        return redirect(failed)
      }
      // Each response owns its cookie name, even if a newer sign-in reaches the browser first.
      const issuedAt = String(Date.now()).padStart(13, '0')
      const name = OIDC_SESSION_COOKIE_PREFIX + issuedAt + '_' + newToken().slice(0, 12)
      const stale = oidcSessionCookies(req).map(({ name }) => clearSessionCookie(name))
      return redirect(cfg.origin + flow.next, sessionCookie(session.token, session.expiresAt, name), ...stale)
    })()
    pendingSessions.set(binding, pending)
    try {
      return await pending
    } finally {
      pendingSessions.delete(binding)
    }
  } catch {
    return redirect(failed)
  } finally {
    if (attempts.get(binding) === attempt) attempts.delete(binding)
  }
})
