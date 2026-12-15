// Token endpoint, revocation and the check the MCP endpoint runs on every request.
//
// A grant is one api_tokens row (so it is listed under Connected apps and revoked like any token):
// token_hash is the current access token (one hour). Refresh tokens live in oauth_refresh_tokens:
// each is live until it is used once, and using it gives a new access token and a new refresh
// token. A used one still works for 60 seconds (an answer lost on the way, or two sessions of one
// assistant refreshing at the same moment: each gets its own live refresh token, nobody is cut
// off); presented after that, it is a replay and ends the whole grant.
// Only SHA-256 hashes are stored; tokens are 256 random bits.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, asc, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { apiTokens, oauthRefreshTokens, oauthRequests, users } from '@/db/schema'
import type { User } from '@/server/session'
import { logSafe } from '../log'
import { isMcpScope, type McpScope } from '../scopes'
import { resolveClient, touchClient } from './clients'
import { OAuthError } from './errors'
import { sameResource } from './metadata'
import { pruneOAuthState } from './prune'

export const ACCESS_TTL_S = 3600
const REFRESH_GRACE_MS = 60_000
/** assistant connections one person can have; the least recently used one goes beyond that */
export const MAX_GRANTS = 20
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const newSecret = (prefix: string) => prefix + randomBytes(32).toString('base64url')

export interface TokenResponse {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

type Form = Record<string, string | undefined>

export async function tokenRequest(db: Db, form: Form): Promise<TokenResponse> {
  if (Math.random() < 0.02) await pruneOAuthState(db)
  if (form.grant_type === 'authorization_code') return exchangeCode(db, form)
  if (form.grant_type === 'refresh_token') return refreshGrant(db, form)
  throw new OAuthError('unsupported_grant_type', 'Only authorization_code and refresh_token')
}

function pkceOk(verifier: string, challenge: string): boolean {
  const a = Buffer.from(createHash('sha256').update(verifier).digest('base64url'))
  const b = Buffer.from(challenge)
  return a.length === b.length && timingSafeEqual(a, b)
}

function accessExpiry(grantExpiresAt: Date | null, now = Date.now()): Date {
  const t = now + ACCESS_TTL_S * 1000
  return new Date(grantExpiresAt ? Math.min(t, grantExpiresAt.getTime()) : t)
}

function respond(access: string, refresh: string, expiresAt: Date, scopes: string[]): TokenResponse {
  return { access_token: access, token_type: 'Bearer', expires_in: Math.max(1, Math.round((expiresAt.getTime() - Date.now()) / 1000)), refresh_token: refresh, scope: scopes.join(' ') }
}

async function revokeGrant(db: Db, tokenId: string) {
  await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, tokenId), isNull(apiTokens.revokedAt)))
}

async function exchangeCode(db: Db, f: Form): Promise<TokenResponse> {
  const bad = (d: string) => new OAuthError('invalid_grant', d)
  if (!f.code || !f.client_id) throw new OAuthError('invalid_request', 'code and client_id are required')
  if (!f.code_verifier || !VERIFIER.test(f.code_verifier)) throw new OAuthError('invalid_request', 'code_verifier must be 43 to 128 unreserved characters')
  if (f.resource !== undefined && !sameResource(f.resource)) throw new OAuthError('invalid_target', 'This server issues tokens for its MCP endpoint only')
  const [req] = await db.select().from(oauthRequests).where(eq(oauthRequests.codeHash, sha256(f.code))).limit(1)
  if (!req || !req.userId || !req.grantedScopes) throw bad('Unknown code')
  if (req.usedAt) {
    // a code used twice: whoever holds it now may not be the client; end what it gave (RFC 6749 4.1.2)
    if (req.tokenId) await revokeGrant(db, req.tokenId)
    throw bad('This code was already used')
  }
  if (req.expiresAt <= new Date()) throw bad('This code has expired')
  if (req.clientId !== f.client_id) throw bad('This code belongs to another client')
  if ((req.redirectGiven || f.redirect_uri !== undefined) && f.redirect_uri !== req.redirectUri) throw bad('redirect_uri differs from the authorization request')
  if (!pkceOk(f.code_verifier, req.codeChallenge)) throw bad('code_verifier does not match')

  // a client whose document stopped holding up since the approval (or that is gone) gets no tokens
  const client = await resolveClient(db, req.clientId)
  if (!client) throw new OAuthError('invalid_client', 'This client is not known (any more)')
  const access = newSecret('on_')
  const refresh = newSecret('onr_')
  const grantExpiresAt = req.grantDays ? new Date(Date.now() + req.grantDays * 86_400_000) : null
  const expiresAt = accessExpiry(grantExpiresAt)
  const scopes = req.grantedScopes.filter(isMcpScope)
  const userId = req.userId
  // claim the code, create the grant, link it and keep the cap in one go: a second use of the code,
  // even at the same moment, then finds the grant and ends it. The claim checks the expiry again:
  // fetching the client document may have taken the code past it. The person's row is locked
  // first: two exchanges for one person at once would otherwise both count their grants before
  // either is made and keep one too many.
  const issued = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update')
    const now = new Date()
    const [claimed] = await tx
      .update(oauthRequests)
      .set({ usedAt: now })
      .where(and(eq(oauthRequests.id, req.id), isNull(oauthRequests.usedAt), gt(oauthRequests.expiresAt, now)))
      .returning({ id: oauthRequests.id })
    if (!claimed) return false
    const [row] = await tx
      .insert(apiTokens)
      .values({
        userId,
        name: client.name,
        tokenHash: sha256(access),
        hint: access.slice(-4),
        scopes,
        audience: req.resource,
        clientId: req.clientId,
        expiresAt,
        grantExpiresAt,
      })
      .returning({ id: apiTokens.id })
    await tx.insert(oauthRefreshTokens).values({ hash: sha256(refresh), tokenId: row.id })
    await tx.update(oauthRequests).set({ tokenId: row.id }).where(eq(oauthRequests.id, req.id))
    await evictOldGrants(tx, userId)
    return true
  })
  if (!issued) {
    const [again] = await db.select({ tokenId: oauthRequests.tokenId, usedAt: oauthRequests.usedAt }).from(oauthRequests).where(eq(oauthRequests.id, req.id)).limit(1)
    // not claimed and still unused: it ran out, which is no replay
    if (!again?.usedAt) throw bad('This code has expired')
    if (again.tokenId) await revokeGrant(db, again.tokenId)
    throw bad('This code was already used')
  }
  // housekeeping: the tokens are issued, a failure here must not keep them from the client
  try {
    await touchClient(db, req.clientId)
  } catch (e) {
    console.error('oauth:', logSafe(e))
  }
  return respond(access, refresh, expiresAt, scopes)
}

/**
 * Beyond MAX_GRANTS live assistant connections, the least recently used ones are revoked. A
 * connection whose grant has run out is not live (one whose access token has run out still is).
 */
async function evictOldGrants(db: Db, userId: string) {
  const live = await db
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt), isNotNull(apiTokens.clientId), or(isNull(apiTokens.grantExpiresAt), gt(apiTokens.grantExpiresAt, new Date()))))
    .orderBy(asc(sql`coalesce(${apiTokens.lastUsedAt}, ${apiTokens.createdAt})`), asc(apiTokens.createdAt))
  for (const r of live.slice(0, Math.max(0, live.length - MAX_GRANTS))) await revokeGrant(db, r.id)
}

async function refreshGrant(db: Db, f: Form): Promise<TokenResponse> {
  const bad = (d: string) => new OAuthError('invalid_grant', d)
  if (!f.refresh_token || !f.client_id) throw new OAuthError('invalid_request', 'refresh_token and client_id are required')
  if (f.resource !== undefined && !sameResource(f.resource)) throw new OAuthError('invalid_target', 'This server issues tokens for its MCP endpoint only')
  const h = sha256(f.refresh_token)
  const [found] = await db
    .select({ rt: oauthRefreshTokens, grant: apiTokens })
    .from(oauthRefreshTokens)
    .innerJoin(apiTokens, eq(apiTokens.id, oauthRefreshTokens.tokenId))
    .where(eq(oauthRefreshTokens.hash, h))
    .limit(1)
  if (!found || found.grant.revokedAt) throw bad('Unknown or ended refresh token')
  const grant = found.grant
  if (grant.clientId !== f.client_id) throw bad('This refresh token belongs to another client')
  const now = new Date()
  if (grant.grantExpiresAt && grant.grantExpiresAt <= now) throw bad('This connection has expired; connect again')
  // every term as sent, before anything is dropped: an unknown one is not part of the grant either
  if (f.scope !== undefined) {
    const asked = f.scope.split(/\s+/).filter(Boolean)
    if (asked.length === 0 || asked.some((s) => !grant.scopes.includes(s))) throw new OAuthError('invalid_scope', 'A refresh cannot add permissions')
  }

  const access = newSecret('on_')
  const refresh = newSecret('onr_')
  const expiresAt = accessExpiry(grant.grantExpiresAt)
  // use the refresh token up and issue its successor in one go: a refresh that fails leaves it unused
  const outcome = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    // if it was already used, only a fresh use (within the grace) still counts
    const [claimed] = await tx.update(oauthRefreshTokens).set({ usedAt: now }).where(and(eq(oauthRefreshTokens.hash, h), isNull(oauthRefreshTokens.usedAt))).returning({ usedAt: oauthRefreshTokens.usedAt })
    if (!claimed) {
      const [again] = await tx.select({ usedAt: oauthRefreshTokens.usedAt }).from(oauthRefreshTokens).where(eq(oauthRefreshTokens.hash, h)).limit(1)
      if (!again?.usedAt || now.getTime() - again.usedAt.getTime() > REFRESH_GRACE_MS) return 'replay'
    }
    const [done] = await tx
      .update(apiTokens)
      .set({ tokenHash: sha256(access), hint: access.slice(-4), expiresAt })
      .where(and(eq(apiTokens.id, grant.id), isNull(apiTokens.revokedAt), or(isNull(apiTokens.grantExpiresAt), gt(apiTokens.grantExpiresAt, new Date()))))
      .returning({ id: apiTokens.id })
    if (!done) return 'ended'
    await tx.insert(oauthRefreshTokens).values({ hash: sha256(refresh), tokenId: grant.id })
    return 'issued'
  })
  // after the commit: ending the grant inside the transaction would be undone with the throw
  if (outcome === 'replay') {
    await revokeGrant(db, grant.id)
    throw bad('This refresh token was already used')
  }
  if (outcome === 'ended') throw bad('Unknown or ended refresh token')
  return respond(access, refresh, expiresAt, grant.scopes)
}

/**
 * RFC 7009: an access or refresh token ends the whole grant. Always "fine" to the caller; a
 * client may only revoke its own grants.
 */
export async function revoke(db: Db, f: Form): Promise<void> {
  if (!f.token) return
  const h = sha256(f.token)
  const [byAccess] = await db
    .select({ id: apiTokens.id, clientId: apiTokens.clientId })
    .from(apiTokens)
    .where(and(isNull(apiTokens.revokedAt), isNotNull(apiTokens.audience), eq(apiTokens.tokenHash, h)))
    .limit(1)
  const [byRefresh] = byAccess
    ? []
    : await db
        .select({ id: apiTokens.id, clientId: apiTokens.clientId })
        .from(oauthRefreshTokens)
        .innerJoin(apiTokens, eq(apiTokens.id, oauthRefreshTokens.tokenId))
        .where(and(eq(oauthRefreshTokens.hash, h), isNull(apiTokens.revokedAt)))
        .limit(1)
  const row = byAccess ?? byRefresh
  if (!row) return
  if (f.client_id && row.clientId && f.client_id !== row.clientId) return
  await revokeGrant(db, row.id)
}

export interface McpCaller {
  user: User
  tokenId: string
  scopes: McpScope[]
}

/** The MCP endpoint's check: a live token issued for this endpoint, and whose it is. */
export async function verifyAccessToken(db: Db, token: string): Promise<McpCaller | null> {
  if (!token || token.length > 200) return null
  const rows = await db
    .select({ user: users, token: apiTokens })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(and(eq(apiTokens.tokenHash, sha256(token)), isNull(apiTokens.revokedAt)))
    .limit(1)
  const r = rows[0]
  if (!r || !r.token.audience || !sameResource(r.token.audience)) return null
  const now = new Date()
  if (r.token.expiresAt && r.token.expiresAt <= now) return null
  if (r.token.grantExpiresAt && r.token.grantExpiresAt <= now) return null
  if (!r.token.lastUsedAt || now.getTime() - r.token.lastUsedAt.getTime() > 60_000) await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, r.token.id))
  return { user: r.user, tokenId: r.token.id, scopes: r.token.scopes.filter(isMcpScope) }
}
