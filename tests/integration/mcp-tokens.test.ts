// MCP groundwork: the switch, the addresses derived from APP_URL, the scopes, and how the existing
// token check treats tokens that belong to the MCP endpoint (audience) or have expired.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { call, freshDb, runMigration, signUp } from '../helpers'
import { GET as summary } from '@/app/api/v1/integration/summary/route'
import { apiTokens } from '@/db/schema'
import { createToken } from '@/modules/integration/service'
import { issuer, mcpEnabled, resourceUrl } from '@/modules/mcp/config'
import { MCP_SCOPES, parseScopes } from '@/modules/mcp/scopes'
import { resetConfig } from '@/server/config'

let h: Awaited<ReturnType<typeof freshDb>>
let u: Awaited<ReturnType<typeof signUp>>
const env = { ...process.env }

beforeAll(async () => {
  h = await freshDb()
  u = await signUp('tok')
})
afterAll(() => h.close())
afterEach(() => {
  process.env = { ...env }
  resetConfig()
})

const read = (token: string) => call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${token}` } })

describe('switch and addresses', () => {
  it('is off unless MCP_ENABLED is set', () => {
    delete process.env.MCP_ENABLED
    resetConfig()
    expect(mcpEnabled()).toBe(false)
    process.env.MCP_ENABLED = 'true'
    resetConfig()
    expect(mcpEnabled()).toBe(true)
  })

  it('stays off on a server without sign-in', () => {
    process.env.MCP_ENABLED = 'true'
    process.env.LOGIN_REQUIRED = 'false'
    resetConfig()
    expect(mcpEnabled()).toBe(false)
  })

  it('derives the issuer and the MCP address from APP_URL', () => {
    process.env.APP_URL = 'https://food.example.com/'
    resetConfig()
    expect(issuer()).toBe('https://food.example.com')
    expect(resourceUrl()).toBe('https://food.example.com/mcp')
    process.env.APP_URL = 'https://example.com/nutrition'
    resetConfig()
    expect(resourceUrl()).toBe('https://example.com/nutrition/mcp')
  })
})

describe('scopes', () => {
  it('are the five agreed ones, in order', () => {
    expect(MCP_SCOPES).toEqual(['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'])
  })
  it('parse a space separated list, keep only known ones, no duplicates', () => {
    expect(parseScopes('nutrition:write  nutrition:read offline_access admin nutrition:read')).toEqual(['nutrition:read', 'nutrition:write'])
    expect(parseScopes(undefined)).toEqual([])
  })
})

describe('the existing token check', () => {
  it('still accepts a personal token', async () => {
    const { token } = await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
    expect((await read(token)).status).toBe(200)
  })

  it('refuses a token that belongs to the MCP endpoint, whatever its scopes', async () => {
    const { token, record } = await createToken(h.db, u.id, { name: 'assistant', scopes: ['summary:read'] })
    await h.db.update(apiTokens).set({ audience: 'https://food.example.com/mcp' }).where(eq(apiTokens.id, record.id))
    expect((await read(token)).status).toBe(401)
  })

  it('refuses an expired token', async () => {
    const { token, record } = await createToken(h.db, u.id, { name: 'old', scopes: ['summary:read'] })
    await h.db.update(apiTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, record.id))
    expect((await read(token)).status).toBe(401)
  })
})

describe('migration', () => {
  it('applies again on a database that already has tokens, after the documented rollback', async () => {
    const { record } = await createToken(h.db, u.id, { name: 'kept', scopes: ['summary:read'] })
    // the rollback from docs/MCP.md
    for (const stmt of [
      'DROP TABLE IF EXISTS "oauth_refresh_tokens"',
      'DROP TABLE IF EXISTS "oauth_requests"',
      'DROP TABLE IF EXISTS "oauth_clients"',
      'ALTER TABLE "api_tokens" DROP COLUMN IF EXISTS "audience", DROP COLUMN IF EXISTS "client_id", DROP COLUMN IF EXISTS "expires_at", DROP COLUMN IF EXISTS "grant_expires_at"',
    ])
      await h.db.execute(sql.raw(stmt))
    await runMigration(h.db, '0022_mcp_oauth.sql')
    const [row] = await h.db.select().from(apiTokens).where(eq(apiTokens.id, record.id))
    expect(row).toMatchObject({ name: 'kept', audience: null, clientId: null, expiresAt: null, grantExpiresAt: null })
  })
})
