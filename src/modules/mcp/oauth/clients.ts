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
import { apiTokens, oauthClients, oauthRequests } from '@/db/schema'
import { fetchPublicText } from '@/server/publicFetch'
import { hit, LIMITS } from '@/server/ratelimit'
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
/** taken by every admission of a new client: two of them cannot both count the last free slot */
const ADMISSION_LOCK = sql`select pg_advisory_xact_lock(hashtext('oauth_clients'))`

/** A new client that was not let in: said once in the log, naming no more of the client than its host. */
function refused(reason: string): null {
  console.warn('oauth: ' + reason)
  return null
}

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
  const applicationType = typeof b.application_type === 'string' ? b.application_type.slice(0, 20) : null

  const id = 'onc_' + randomBytes(24).toString('base64url')
  const now = new Date()
  const admitted = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await tx.execute(ADMISSION_LOCK)
    if (!(await pruneClients(tx))) return false
    await tx.insert(oauthClients).values({ id, kind: 'dcr', name, redirectUris, metadata: { application_type: applicationType }, createdAt: now })
    return true
  })
  if (!admitted) {
    refused('client registry full, a registration was refused')
    throw new OAuthError('temporarily_unavailable', 'Too many apps are registered; try again later', 503)
  }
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
      ...(applicationType !== null && { application_type: applicationType }),
    },
  }
}

/**
 * Old clients nobody uses, and room under the cap (least recently used go first). A client with
 * a live assistant connection is never removed: that would break the connection's next refresh.
 * True when there is room for one more client. Run it under ADMISSION_LOCK, in the transaction
 * that inserts the new client.
 */
async function pruneClients(db: Db): Promise<boolean> {
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  const cutoff = new Date(now - UNUSED_DAYS * 86_400_000)
  // never: a client with a live connection, one registered minutes ago (it may be mid sign-in), or
  // one with an open sign-in (its approved code must still work)
  // (a raw sql fragment takes the time as text: postgres.js does not serialise a Date there)
  const young = new Date(now - 15 * 60_000)
  const unused = sql`${oauthClients.createdAt} < ${young.toISOString()}::timestamptz
    and not exists (select 1 from ${apiTokens} where ${apiTokens.clientId} = ${oauthClients.id} and ${apiTokens.revokedAt} is null and (${apiTokens.grantExpiresAt} is null or ${apiTokens.grantExpiresAt} > ${nowIso}::timestamptz))
    and not exists (select 1 from ${oauthRequests} where ${oauthRequests.clientId} = ${oauthClients.id} and ${oauthRequests.usedAt} is null and ${oauthRequests.expiresAt} > ${nowIso}::timestamptz)`
  await db.delete(oauthClients).where(and(unused, or(lt(oauthClients.lastUsedAt, cutoff), and(isNull(oauthClients.lastUsedAt), lt(oauthClients.createdAt, cutoff)))))
  const clients = async () => (await db.select({ n: count() }).from(oauthClients))[0].n
  const n = await clients()
  if (n < MAX_CLIENTS) return true
  await db.execute(sql`delete from ${oauthClients} where ${oauthClients.id} in (
    select ${oauthClients.id} from ${oauthClients} where ${unused}
    order by coalesce(${oauthClients.lastUsedAt}, ${oauthClients.createdAt}) asc limit ${n - MAX_CLIENTS + 1})`)
  // every client may be protected: then there is no room, and the new one is refused
  return (await clients()) < MAX_CLIENTS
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

/**
 * The client's document, 'unreachable' when it could not be read (the host is down, or answered
 * something that is not JSON: maybe an error page) or 'invalid' when it was read and does not hold up.
 */
async function fetchDocument(id: string): Promise<{ name: string; redirectUris: string[]; metadata: Record<string, unknown> } | 'unreachable' | 'invalid'> {
  let text: string
  try {
    ;({ text } = await fetchPublicText(id, { maxBytes: 5000, timeoutMs: 5000, maxRedirects: 0, strictSize: true, accept: 'application/json', userAgent: 'openNutrition OAuth (self-hosted)' }))
  } catch {
    return 'unreachable'
  }
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(text)
  } catch {
    return 'unreachable'
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.client_id !== id) return 'invalid'
  const redirectUris = redirectList(doc.redirect_uris)
  if (!redirectUris) return 'invalid'
  // public clients; ChatGPT declares private_key_jwt but also works as a public client, which
  // is all this server offers (its metadata says "none"). A client that expects a secret cannot.
  const method = doc.token_endpoint_auth_method
  if (method !== undefined && method !== 'none' && method !== 'private_key_jwt') return 'invalid'
  return { name: cleanName(doc.client_name, new URL(id).hostname), redirectUris, metadata: { client_uri: typeof doc.client_uri === 'string' ? doc.client_uri.slice(0, 200) : null } }
}

/**
 * The client behind a client_id, or null when there is none (or its document does not hold up).
 * `address`: who asks (the authorization request's address). Admitting a new metadata-document
 * client counts as a registration from it; without one it counts against the document's host.
 */
export async function resolveClient(db: Db, clientId: string, address?: string): Promise<OAuthClient | null> {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 500) return null
  const [row] = await db.select().from(oauthClients).where(eq(oauthClients.id, clientId)).limit(1)
  if (row?.kind === 'dcr') return row
  if (!isCimdId(clientId)) return null
  const age = row?.fetchedAt ? Date.now() - row.fetchedAt.getTime() : Infinity
  if (row && age < CIMD_FRESH_MS) return row
  const failedUntil = failedDocs.get(clientId)
  if (failedUntil && failedUntil > Date.now()) return row && age < CIMD_STALE_MS ? row : null
  const doc = await fetchDocument(clientId)
  if (typeof doc === 'string') {
    // not fetched again for a while: a stream of made-up client ids cannot make the server fetch
    if (failedDocs.size > 500) failedDocs.clear()
    failedDocs.set(clientId, Date.now() + 5 * 60_000)
    // a host that is down keeps its stored document for a while; one that now serves a document
    // that does not hold up ends it (the row stays: deleting it would end its open sign-ins too)
    if (doc === 'unreachable') return row && age < CIMD_STALE_MS ? row : null
    if (row) await db.update(oauthClients).set({ fetchedAt: null }).where(eq(oauthClients.id, clientId))
    return null
  }
  failedDocs.delete(clientId)
  const fields = { name: doc.name, redirectUris: doc.redirectUris, metadata: doc.metadata, fetchedAt: new Date() }
  // (on conflict: two first lookups of the same client at the same moment)
  const save = async (tx: Db) => (await tx.insert(oauthClients).values({ id: clientId, kind: 'cimd', ...fields }).onConflictDoUpdate({ target: oauthClients.id, set: fields }).returning())[0]
  if (row) {
    // an existing client is only updated: a row another admission removed meanwhile is not put back
    // here (that would pass the cap), it goes through admission like a new client
    const [updated] = await db.update(oauthClients).set(fields).where(eq(oauthClients.id, clientId)).returning()
    if (updated) return updated
  }
  // a new client: admitted under the cap like a registration, or not at all while the server is full
  // or its address (else its host) has brought in its share of new clients this hour
  const host = new URL(clientId).hostname
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await tx.execute(ADMISSION_LOCK)
    // a lookup of the same client that held the lock first has admitted it already
    const [admitted] = await tx.select().from(oauthClients).where(eq(oauthClients.id, clientId)).limit(1)
    if (admitted) return admitted
    if (hit('oauthRegister', address ?? `cimd:${host}`, LIMITS.oauthRegister) > 0) return refused(`too many new clients from one address, a client document from ${host} was not accepted`)
    if (!(await pruneClients(tx))) return refused(`client registry full, a client document from ${host} was not accepted`)
    return save(tx)
  })
}

export async function touchClient(db: Db, clientId: string) {
  await db.update(oauthClients).set({ lastUsedAt: new Date() }).where(eq(oauthClients.id, clientId))
}
