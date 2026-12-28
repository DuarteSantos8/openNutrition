// Server-side sessions. The browser holds a random 256-bit token in an HttpOnly cookie; the
// database holds only its SHA-256, so a leaked database cannot be replayed as cookies.
import { createHash, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt } from 'drizzle-orm'
import type { Db } from '@/db'
import { apiTokens, sessions, users } from '@/db/schema'
import { OIDC_SESSION_COOKIE_PREFIX, SESSION_COOKIE, oidcSessionCookies } from '@/lib/sessionCookies'
import { config, cookieSecure } from './config'
import { HttpError } from './http'

const DAY = 86_400_000

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')

export type User = typeof users.$inferSelect
export type PublicUser = Omit<User, 'passwordHash'>

export function publicUser(u: User): PublicUser {
  const { passwordHash: _ignored, ...rest } = u
  return rest
}

export async function createSession(db: Db, userId: string, userAgent: string | null, oidcBinding?: string): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken()
  const expiresAt = new Date(Date.now() + config().SESSION_DAYS * DAY)
  // opportunistic cleanup of expired sessions
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  await db.insert(sessions).values({ id: sha256(token), userId, expiresAt, userAgent: userAgent?.slice(0, 300) ?? null, oidcBinding })
  return { token, expiresAt }
}

export function sessionCookie(token: string, expiresAt: Date, name = SESSION_COOKIE): string {
  const parts = [`${name}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Expires=${expiresAt.toUTCString()}`]
  if (name.startsWith(OIDC_SESSION_COOKIE_PREFIX) || cookieSecure()) parts.push('Secure')
  return parts.join('; ')
}

/**
 * Set on a new account until the setup survey is finished or skipped, so the proxy can send it
 * straight to /welcome instead of flashing Today first. Not a secret: it only picks a screen.
 */
export const SETUP_COOKIE = 'on_setup'
export function setupCookie(pending: boolean): string {
  const parts = [`${SETUP_COOKIE}=${pending ? '1' : ''}`, 'Path=/', 'SameSite=Lax', pending ? 'Max-Age=2592000' : 'Max-Age=0']
  if (cookieSecure()) parts.push('Secure')
  return parts.join('; ')
}

export function clearSessionCookie(name = SESSION_COOKIE): string {
  const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0']
  if (name.startsWith(OIDC_SESSION_COOKIE_PREFIX) || cookieSecure()) parts.push('Secure')
  return parts.join('; ')
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

export interface AuthContext {
  user: User
  via: 'session' | 'token'
  scopes: string[] | null
  sessionId?: string
}

/** Resolve the caller from the session cookie (or an API token). Returns null when anonymous. */
export async function authenticate(db: Db, req: Request): Promise<AuthContext | null> {
  const authz = req.headers.get('authorization')
  if (authz?.startsWith('Bearer ')) {
    const hash = sha256(authz.slice(7).trim())
    const rows = await db
      .select({ user: users, token: apiTokens })
      .from(apiTokens)
      .innerJoin(users, eq(users.id, apiTokens.userId))
      .where(and(eq(apiTokens.tokenHash, hash), isNull(apiTokens.revokedAt)))
      .limit(1)
    if (!rows[0]) return null
    await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, rows[0].token.id))
    return { user: rows[0].user, via: 'token', scopes: rows[0].token.scopes }
  }

  const viaCookie = await authenticateBrowser(db, req)
  if (viaCookie) return viaCookie
  // LOGIN_REQUIRED=false: nobody signs in, so whoever reaches the server is its one local user
  if (!config().LOGIN_REQUIRED) {
    const { localUser } = await import('@/modules/account/local')
    return { user: await localUser(db), via: 'session', scopes: null }
  }
  return null
}

export async function authenticateBrowser(db: Db, req: Request): Promise<AuthContext | null> {
  const token = readCookie(req, SESSION_COOKIE)
  const current = token ? await sessionUser(db, [sha256(token)]) : null
  if (current) return current
  const oidc = oidcSessionCookies(req)
  return oidc.length ? sessionUser(db, oidc.map(cookie => sha256(cookie.token)), true) : null
}

async function sessionUser(db: Db, ids: string[], oidcOnly = false): Promise<AuthContext | null> {
  const rows = await db
    .select({ user: users, session: sessions })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(inArray(sessions.id, ids), gt(sessions.expiresAt, new Date()), oidcOnly ? isNotNull(sessions.oidcBinding) : undefined))
    .orderBy(desc(sessions.createdAt))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  const id = row.session.id
  // sliding expiry, written at most once an hour
  if (Date.now() - row.session.lastSeenAt.getTime() > 3_600_000) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + config().SESSION_DAYS * DAY) })
      .where(eq(sessions.id, id))
  }
  return { user: row.user, via: 'session', scopes: null, sessionId: id }
}

/** Session-only access to the full app. API tokens are limited to the scopes they were granted. */
export async function requireUser(db: Db, req: Request, scope?: string): Promise<AuthContext> {
  const ctx = await authenticate(db, req)
  if (!ctx) throw new HttpError(401, 'unauthenticated', 'Sign in required')
  if (ctx.via === 'token' && (!scope || !ctx.scopes?.includes(scope))) throw new HttpError(403, 'insufficient_scope', 'This token cannot access this resource')
  return ctx
}

export async function requireAdmin(db: Db, req: Request): Promise<AuthContext> {
  const ctx = await requireUser(db, req)
  if (ctx.user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Admins only')
  return ctx
}
