// The authorization endpoint and the consent screen's three calls. The request is parked in
// Postgres for ten minutes (a restart in between does not lose it); the signed-in person sees who
// asks and for what, picks permissions and a lifetime, and the client gets a one-time code back.
import { createHash, randomBytes } from 'node:crypto'
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { oauthRequests, users } from '@/db/schema'
import { isTimeZone } from '@/lib/userToday'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { issuer, resourceUrl } from '../config'
import { logSafe } from '../log'
import { MCP_SCOPES, parseScopes, type McpScope } from '../scopes'
import { resolveClient } from './clients'
import { sameResource } from './metadata'
import { pruneOAuthState } from './prune'
import { isLoopback, redirectMatches } from './redirects'

const REQUEST_TTL_MS = 10 * 60_000
export const CODE_TTL_MS = 5 * 60_000
/** offered on the consent screen in this order; 0 = no limit (until revoked) */
export const GRANT_DAYS = [30, 90, 365, 0] as const
export type GrantDays = (typeof GRANT_DAYS)[number]

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/

export type AuthorizeResult = { kind: 'consent'; id: string } | { kind: 'redirect'; url: string } | { kind: 'page'; status: 400; message: string }

/** The client's redirect address with our answer; always with iss (RFC 9207) and the client's state. */
export function answer(redirectUri: string, params: Record<string, string>, state: string | null): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  if (state !== null) u.searchParams.set('state', state)
  u.searchParams.set('iss', issuer())
  return u.toString()
}

/** `address`: the caller's address; a client document seen for the first time counts as its registration. */
export async function startAuthorize(db: Db, p: URLSearchParams, address?: string): Promise<AuthorizeResult> {
  const page = (message: string): AuthorizeResult => ({ kind: 'page', status: 400, message })
  const clientId = p.get('client_id')
  if (!clientId) return page('The app that sent you here did not say who it is (client_id).')
  const client = await resolveClient(db, clientId, address)
  if (!client) return page('openNutrition does not know the app that sent you here.')
  const given = p.get('redirect_uri')
  let redirectUri: string
  if (given !== null) {
    if (!redirectMatches(client.redirectUris, given)) return page('The app asked to send the answer to an address it did not register.')
    redirectUri = given
  } else if (client.redirectUris.length === 1) redirectUri = client.redirectUris[0]
  else return page('The app did not say where to send the answer (redirect_uri).')

  // From here on, problems go back to the app, but only to an address on the client's own site (a
  // metadata document served from the same origin) or on this computer. Anyone can register a client,
  // or publish a document, naming any address: redirecting there automatically would make this an
  // open redirector (RFC 9700 4.11.2), so those get a page instead.
  const state = p.get('state')
  const trusted = isLoopback(new URL(redirectUri)) || (client.kind === 'cimd' && new URL(redirectUri).origin === new URL(client.id).origin)
  const fail = (error: string, description: string): AuthorizeResult =>
    trusted ? { kind: 'redirect', url: answer(redirectUri, { error, error_description: description }, state && state.length <= 1000 ? state : null) } : page(`The app's request was not valid: ${description}.`)
  if (state !== null && state.length > 1000) return fail('invalid_request', 'state is too long')
  if (p.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code')
  if (p.get('code_challenge_method') !== 'S256') return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required')
  const challenge = p.get('code_challenge') ?? ''
  if (!PKCE_CHALLENGE.test(challenge)) return fail('invalid_request', 'code_challenge must be a base64url SHA-256 (43 characters)')
  const resource = p.get('resource')
  if (resource !== null && !sameResource(resource)) return fail('invalid_target', 'This server issues tokens for its MCP endpoint only')

  if (Math.random() < 0.05) await pruneOAuthState(db)
  const [row] = await db
    .insert(oauthRequests)
    .values({
      clientId: client.id,
      redirectUri,
      redirectGiven: given !== null,
      state,
      codeChallenge: challenge,
      scopes: parseScopes(p.get('scope')),
      resource: resourceUrl(),
      expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
    })
    .returning({ id: oauthRequests.id })
  return { kind: 'consent', id: row.id }
}

/** A pending request this person may answer: not expired, not answered, not someone else's. */
async function pending(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('sign-in request')
  const [row] = await db
    .select()
    .from(oauthRequests)
    .where(and(eq(oauthRequests.id, id), isNull(oauthRequests.usedAt), isNull(oauthRequests.codeHash), or(isNull(oauthRequests.userId), eq(oauthRequests.userId, userId))))
    .limit(1)
  if (!row || row.expiresAt <= new Date()) throw notFound('sign-in request')
  return row
}

export async function consentView(db: Db, userId: string, id: string) {
  const req = await pending(db, userId, id)
  const client = await resolveClient(db, req.clientId)
  if (!client) throw notFound('sign-in request')
  const redirect = new URL(req.redirectUri)
  return {
    id: req.id,
    client: {
      name: client.name,
      kind: client.kind,
      // a metadata document lives on the client's own domain: that host is worth showing
      host: client.kind === 'cimd' ? new URL(client.id).hostname : null,
      redirectHost: redirect.hostname,
      loopback: isLoopback(redirect),
    },
    requested: req.scopes as McpScope[],
    available: [...MCP_SCOPES],
    grantDays: [...GRANT_DAYS],
    expiresAt: req.expiresAt.toISOString(),
  }
}

export interface ApproveInput {
  scopes: McpScope[]
  days: GrantDays
  /** the browser's time zone, stored when the account has none yet */
  timezone?: string
}

/**
 * The person said yes. What they ticked is granted (read is always part of it), the request is
 * bound to them and answered once; the code is valid five minutes.
 */
export async function approve(db: Db, user: User, id: string, input: ApproveInput): Promise<{ redirect: string }> {
  const req = await pending(db, user.id, id)
  const scopes = MCP_SCOPES.filter((s) => s === 'nutrition:read' || input.scopes.includes(s))
  if (!GRANT_DAYS.includes(input.days)) throw new HttpError(400, 'invalid_days', 'Pick one of the offered lifetimes')
  const code = 'onac_' + randomBytes(32).toString('base64url')
  const [claimed] = await db
    .update(oauthRequests)
    .set({ userId: user.id, grantedScopes: scopes, grantDays: input.days, codeHash: sha256(code), expiresAt: new Date(Date.now() + CODE_TTL_MS) })
    .where(and(eq(oauthRequests.id, req.id), isNull(oauthRequests.codeHash), isNull(oauthRequests.usedAt)))
    .returning({ id: oauthRequests.id })
  if (!claimed) throw notFound('sign-in request')
  if (input.timezone && !user.settings.timezone && isTimeZone(input.timezone)) {
    // Best effort, after the code is stored: a failure here must not cost the person their consent.
    // Only the timezone key is written, and only while the stored settings still have none, so a
    // Settings save that happened since this request loaded the person is kept.
    try {
      await db
        .update(users)
        .set({ settings: sql`jsonb_set(${users.settings}, '{timezone}', to_jsonb(${input.timezone}::text))` })
        .where(and(eq(users.id, user.id), sql`${users.settings}->>'timezone' is null`))
    } catch (e) {
      console.error('oauth:', logSafe(e))
    }
  }
  return { redirect: answer(req.redirectUri, { code }, req.state) }
}

export async function deny(db: Db, user: User, id: string): Promise<{ redirect: string }> {
  const req = await pending(db, user.id, id)
  // answered once: an Allow that got there first wins
  const [claimed] = await db
    .update(oauthRequests)
    .set({ userId: user.id, usedAt: new Date() })
    .where(and(eq(oauthRequests.id, req.id), isNull(oauthRequests.codeHash), isNull(oauthRequests.usedAt)))
    .returning({ id: oauthRequests.id })
  if (!claimed) throw notFound('sign-in request')
  return { redirect: answer(req.redirectUri, { error: 'access_denied', error_description: 'The person did not allow it' }, req.state) }
}

export { sha256 as hashSecret }
