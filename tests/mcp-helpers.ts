// Test helpers for the MCP endpoint: a real grant through the OAuth functions (no shortcuts into
// the token table), and the official SDK client talking to the route handler in-process.
import { createHash, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import { drizzle as drizzlePostgres } from 'drizzle-orm/postgres-js'
import { PGlite } from '@electric-sql/pglite'
import type { Sql } from 'postgres'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Db } from '@/db'
import * as schema from '@/db/schema'
import { users } from '@/db/schema'
import { approve, startAuthorize, type GrantDays } from '@/modules/mcp/oauth/authorize'
import { registerClient } from '@/modules/mcp/oauth/clients'
import { tokenRequest } from '@/modules/mcp/oauth/tokens'
import type { McpScope } from '@/modules/mcp/scopes'
import { resetConfig } from '@/server/config'

export const APP = 'https://food.example.com'

export function enableMcp() {
  process.env.APP_URL = APP
  process.env.MCP_ENABLED = 'true'
  process.env.LOGIN_REQUIRED = 'true' // MCP needs sign-in; a shell's LOGIN_REQUIRED=false must not switch it off
  resetConfig()
}

/** A grant for this person with these scopes, as an assistant would get it. */
export async function mcpToken(db: Db, userId: string, scopes: McpScope[], days: GrantDays = 90) {
  const reg = await registerClient(db, { client_name: 'Test assistant', redirect_uris: ['https://assistant.example.com/cb'] })
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const start = await startAuthorize(db, new URLSearchParams({ response_type: 'code', client_id: reg.body.client_id, code_challenge: challenge, code_challenge_method: 'S256', scope: scopes.join(' ') }))
  if (start.kind !== 'consent') throw new Error('authorize failed: ' + JSON.stringify(start))
  const [user] = await db.select().from(users).where(eq(users.id, userId))
  const { redirect } = await approve(db, user, start.id, { scopes, days })
  const code = new URL(redirect).searchParams.get('code')!
  return { ...(await tokenRequest(db, { grant_type: 'authorization_code', client_id: reg.body.client_id, code, code_verifier: verifier })), client_id: reg.body.client_id }
}

type Handler = (req: Request) => Promise<Response>

/** The SDK client against the /mcp route handler, without a network. era: 'legacy' (2025) or 'modern' (2026-07-28). */
export async function mcpClient(handler: Handler, token: string | null, era: 'legacy' | 'modern' = 'modern') {
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init)
    const headers = new Headers(req.headers)
    if (token) headers.set('authorization', `Bearer ${token}`)
    return handler(new Request(req, { headers }))
  }
  const client = new Client({ name: 'test-client', version: '1' }, { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } })
  await client.connect(new StreamableHTTPClientTransport(new URL(APP + '/mcp'), { fetch: fetchImpl as typeof fetch }))
  return client
}

/** A tool call's structured answer (or its error text). */
export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args })
  const text = (r.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text ?? ''
  return { isError: !!r.isError, data: r.structuredContent as Record<string, any>, text } // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * The test database seen through a second drizzle instance that records every query it sends: for
 * tests that check a lock is taken before a read, where PGlite (one transaction at a time) cannot
 * show the race itself. Works on PGlite and on a postgres.js client alike.
 */
export function loggedDb(db: Db): { db: Db; seen: string[] } {
  const seen: string[] = []
  const logger = { logQuery: (q: string) => void seen.push(q) }
  const client = (db as unknown as { $client: unknown }).$client
  const logged = client instanceof PGlite
    ? drizzlePglite(client, { schema, logger })
    : drizzlePostgres(client as Sql, { schema, logger })
  return { db: logged as unknown as Db, seen }
}
