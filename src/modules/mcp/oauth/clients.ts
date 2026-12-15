// OAuth clients of the MCP endpoint. Two ways to be one, as the MCP authorization spec describes:
//  - Client ID Metadata Documents (CIMD): the client_id is an https URL whose JSON names the client
//    and its redirect addresses. Fetched without redirects, at most 5 KB, through the private-network
//    guard, kept for an hour (ChatGPT, Claude and Claude Code use this when it is offered).
//  - Dynamic Client Registration (RFC 7591): the client registers itself and gets an onc_ id.
// Every client is public: no secrets exist, the code is bound by PKCE and the redirect address.
import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { and, count, eq, isNull, lt, or, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { apiTokens, oauthClients } from '@/db/schema'
import { fetchPublicText } from '@/server/publicFetch'
import { OAuthError } from './errors'
import { redirectAllowed } from './redirects'

export type OAuthClient = typeof oauthClients.$inferSelect

const MAX_REDIRECTS = 10
const MAX_CLIENTS = 500
const UNUSED_DAYS = 90
const CIMD_FRESH_MS = 60 * 60_000
/** a stored document is still used this long when the client's server cannot be reached */
const CIMD_STALE_MS = 24 * 60 * 60_000
/** client documents that could not be read, until when they are not tried again */
const failedDocs = new Map<string, number>()

/** what the consent screen shows: no control or direction-changing characters, at most 60 */
export function cleanName(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, '').replace(/\s+/g, ' ').trim() : ''
  return (s || fallback).slice(0, 60)
}

function redirectList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_REDIRECTS) return null
  if (!raw.every((r) => typeof r === 'string' && redirectAllowed(r))) return null
  return [...new Set(raw as string[])]
}

/** RFC 7591 registration. Always a public client (token_endpoint_auth_method "none"). */
export async function registerClient(db: Db, body: unknown): Promise<{ status: 201; body: Record<string, unknown> & { client_id: string; client_name: string } }> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new OAuthError('invalid_client_metadata', 'The registration must be a JSON object')
  const b = body as Record<string, unknown>
  const redirectUris = redirectList(b.redirect_uris)
  if (!redirectUris) throw new OAuthError('invalid_redirect_uri', `redirect_uris: 1 to ${MAX_REDIRECTS} https addresses (or http on localhost)`)
  const name = cleanName(b.client_name, 'MCP client')
  const grantTypes = Array.isArray(b.grant_types) ? (b.grant_types as unknown[]).filter((g): g is string => g === 'authorization_code' || g === 'refresh_token') : []

  await pruneClients(db)
  const id = 'onc_' + randomBytes(24).toString('base64url')
  const now = new Date()
  await db.insert(oauthClients).values({ id, kind: 'dcr', name, redirectUris, metadata: { application_type: typeof b.application_type === 'string' ? b.application_type.slice(0, 20) : null }, createdAt: now })
  return {
    status: 201,
    body: {
      client_id: id,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: name,
      redirect_uris: redirectUris,
      grant_types: grantTypes.length ? grantTypes : ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  }
}

/**
 * Old clients nobody uses, and room under the cap (least recently used go first). A client with
 * a live assistant connection is never removed: that would break the connection's next refresh.
 */
async function pruneClients(db: Db) {
  const cutoff = new Date(Date.now() - UNUSED_DAYS * 86_400_000)
  // never: a client with a live connection, or one registered minutes ago (it may be mid sign-in)
  // (a raw sql fragment takes the time as text: postgres.js does not serialise a Date there)
  const young = new Date(Date.now() - 15 * 60_000)
  const unused = sql`${oauthClients.createdAt} < ${young.toISOString()}::timestamptz and not exists (select 1 from ${apiTokens} where ${apiTokens.clientId} = ${oauthClients.id} and ${apiTokens.revokedAt} is null and (${apiTokens.grantExpiresAt} is null or ${apiTokens.grantExpiresAt} > now()))`
  await db.delete(oauthClients).where(and(unused, or(lt(oauthClients.lastUsedAt, cutoff), and(isNull(oauthClients.lastUsedAt), lt(oauthClients.createdAt, cutoff)))))
  const [{ n }] = await db.select({ n: count() }).from(oauthClients)
  if (n >= MAX_CLIENTS) {
    await db.execute(sql`delete from ${oauthClients} where ${oauthClients.id} in (
      select ${oauthClients.id} from ${oauthClients} where ${unused}
      order by coalesce(${oauthClients.lastUsedAt}, ${oauthClients.createdAt}) asc limit ${n - MAX_CLIENTS + 1})`)
  }
}

/** A client_id that can be a metadata document: https, a path, a host name (not an address). */
export function isCimdId(id: string): boolean {
  let u: URL
  try {
    u = new URL(id)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.pathname === '/' || u.hash || u.username || u.password) return false
  const host = u.hostname.replace(/^\[|\]$/g, '')
  return !isIP(host) && host !== 'localhost' && host.includes('.')
}

async function fetchDocument(id: string): Promise<{ name: string; redirectUris: string[]; metadata: Record<string, unknown> } | null> {
  let text: string
  try {
    ;({ text } = await fetchPublicText(id, { maxBytes: 5000, timeoutMs: 5000, maxRedirects: 0, strictSize: true, accept: 'application/json', userAgent: 'openNutrition OAuth (self-hosted)' }))
  } catch {
    return null
  }
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(text)
  } catch {
    return null
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.client_id !== id) return null
  const redirectUris = redirectList(doc.redirect_uris)
  if (!redirectUris) return null
  // public clients; ChatGPT declares private_key_jwt but also works as a public client, which
  // is all this server offers (its metadata says "none"). A client that expects a secret cannot.
  const method = doc.token_endpoint_auth_method
  if (method !== undefined && method !== 'none' && method !== 'private_key_jwt') return null
  return { name: cleanName(doc.client_name, new URL(id).hostname), redirectUris, metadata: { client_uri: typeof doc.client_uri === 'string' ? doc.client_uri.slice(0, 200) : null } }
}

/** The client behind a client_id, or null when there is none (or its document does not hold up). */
export async function resolveClient(db: Db, clientId: string): Promise<OAuthClient | null> {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 500) return null
  const [row] = await db.select().from(oauthClients).where(eq(oauthClients.id, clientId)).limit(1)
  if (row?.kind === 'dcr') return row
  if (!isCimdId(clientId)) return null
  const age = row?.fetchedAt ? Date.now() - row.fetchedAt.getTime() : Infinity
  if (row && age < CIMD_FRESH_MS) return row
  const failedUntil = failedDocs.get(clientId)
  if (failedUntil && failedUntil > Date.now()) return row && age < CIMD_STALE_MS ? row : null
  const doc = await fetchDocument(clientId)
  if (!doc) {
    // not fetched again for a while: a stream of made-up client ids cannot make the server fetch
    if (failedDocs.size > 500) failedDocs.clear()
    failedDocs.set(clientId, Date.now() + 5 * 60_000)
    return row && age < CIMD_STALE_MS ? row : null
  }
  failedDocs.delete(clientId)
  if (!row) await pruneClients(db)
  const now = new Date()
  const [saved] = await db
    .insert(oauthClients)
    .values({ id: clientId, kind: 'cimd', name: doc.name, redirectUris: doc.redirectUris, metadata: doc.metadata, fetchedAt: now })
    .onConflictDoUpdate({ target: oauthClients.id, set: { name: doc.name, redirectUris: doc.redirectUris, metadata: doc.metadata, fetchedAt: now } })
    .returning()
  return saved
}

export async function touchClient(db: Db, clientId: string) {
  await db.update(oauthClients).set({ lastUsedAt: new Date() }).where(eq(oauthClients.id, clientId))
}
