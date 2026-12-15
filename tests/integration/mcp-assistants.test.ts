// Settings, Connected apps, AI assistants: the person sees each assistant connection with what it
// may do and when it was last used, revokes it, and can make a token for local tools.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { APP, enableMcp, mcpToken } from '../mcp-helpers'
import { GET as list, POST as create } from '@/app/api/v1/me/assistants/route'
import { GET as tokens } from '@/app/api/v1/me/tokens/route'
import { DELETE as revoke } from '@/app/api/v1/me/tokens/[id]/route'
import { GET as summary } from '@/app/api/v1/integration/summary/route'
import { GET as exportRoute } from '@/app/api/v1/me/export/route'
import { POST as changePassword } from '@/app/api/v1/me/password/route'
import { apiTokens } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { createToken } from '@/modules/integration/service'
import { verifyAccessToken } from '@/modules/mcp/oauth/tokens'
import { resetConfig } from '@/server/config'

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
})
afterAll(async () => {
  process.env = { ...env }
  resetConfig()
  await h.close()
})

describe('with MCP off', () => {
  it('there is nothing to list or create', async () => {
    process.env.MCP_ENABLED = 'false'
    resetConfig()
    expect((await call(list, 'GET', '/x', { cookie: alice.cookie })).status).toBe(404)
    expect((await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'x', scopes: ['nutrition:read'] } })).status).toBe(404)
  })
})

describe('with MCP on', () => {
  beforeAll(() => enableMcp())

  it('lists the address and each assistant connection with its permissions, not other tokens', async () => {
    await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write'], 30)
    await createToken(h.db, alice.id, { name: 'openGym', scopes: ['summary:read'] })
    await mcpToken(h.db, bob.id, ['nutrition:read'])
    const r = await call(list, 'GET', '/x', { cookie: alice.cookie })
    expect(r.status).toBe(200)
    expect(r.json.endpoint).toBe(APP + '/mcp')
    expect(r.json.items).toHaveLength(1)
    expect(r.json.items[0]).toMatchObject({ name: 'Test assistant', kind: 'oauth', scopes: ['nutrition:read', 'nutrition:write'] })
    expect(r.json.items[0].expiresAt).toBeTruthy()
    expect(JSON.stringify(r.json)).not.toMatch(/tokenHash|refreshHash|token_hash/)
  })

  it('the personal token list no longer shows assistant connections twice', async () => {
    const r = await call(tokens, 'GET', '/x', { cookie: alice.cookie })
    expect(r.json.items.map((t: { name: string }) => t.name)).toEqual(['openGym'])
  })

  it('a token for local tools works at /mcp only, with read always included', async () => {
    const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Claude Code', scopes: ['nutrition:write'] } })
    expect(r.status).toBe(201)
    expect(r.json.token).toMatch(/^on_/)
    expect(r.json.record.scopes).toEqual(['nutrition:read', 'nutrition:write'])
    expect(await verifyAccessToken(h.db, r.json.token)).toMatchObject({ scopes: ['nutrition:read', 'nutrition:write'] })
    const s = await call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${r.json.token}` } })
    expect(s.status).toBe(401)
  })

  it('only assistant permissions can be put on such a token', async () => {
    const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'x', scopes: ['summary:read'] } })
    expect(r.status).toBe(400)
  })

  it('revoking from Settings ends the connection at once', async () => {
    const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Codex', scopes: ['nutrition:read'] } })
    const d = await call(revoke, 'DELETE', '/x', { cookie: alice.cookie, params: { id: r.json.record.id } })
    expect(d.status).toBe(200)
    expect(await verifyAccessToken(h.db, r.json.token)).toBeNull()
  })

  it('someone else cannot revoke it', async () => {
    const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Mine', scopes: ['nutrition:read'] } })
    expect((await call(revoke, 'DELETE', '/x', { cookie: bob.cookie, params: { id: r.json.record.id } })).status).toBe(404)
    expect(await verifyAccessToken(h.db, r.json.token)).not.toBeNull()
  })

  it('is managed with a session only, never with a token', async () => {
    const r = await call(create, 'POST', '/x', { cookie: alice.cookie, body: { name: 'T', scopes: ['nutrition:read'] } })
    expect((await call(list, 'GET', '/x', { headers: { authorization: `Bearer ${r.json.token}` } })).status).toBe(401)
  })
  it('the personal data export lists assistant connections without any token or refresh-token hash', async () => {
    const r = await call(exportRoute, 'GET', '/api/v1/me/export', { cookie: alice.cookie })
    expect(r.status).toBe(200)
    const tokens = (typeof r.json === 'string' ? JSON.parse(r.json) : r.json).apiTokens as Record<string, unknown>[]
    expect(tokens.some((t) => t.audience)).toBe(true)
    for (const t of tokens) for (const k of ['tokenHash', 'refreshHash', 'prevRefreshHash', 'prevRefreshUntil']) expect(t, k).not.toHaveProperty(k)
  })
  it('a token for a local tool has a lifetime (default 90 days) and at most ten can exist', async () => {
    const u = await signUp('lifetimes')
    const r = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Thirty', scopes: ['nutrition:read'], days: 30 } })
    expect(r.status).toBe(201)
    const l = await call(list, 'GET', '/x', { cookie: u.cookie })
    const exp = Date.parse(l.json.items.find((i: { name: string }) => i.name === 'Thirty').expiresAt)
    expect(Math.round((exp - Date.now()) / 86_400_000)).toBe(30)
    const d = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Default', scopes: ['nutrition:read'] } })
    const [row] = await h.db.select().from(apiTokens).where(eq(apiTokens.id, d.json.record.id))
    expect(Math.round((row.grantExpiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(90)
    for (let i = 0; i < 8; i++) expect((await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: `T${i}`, scopes: ['nutrition:read'] } })).status).toBe(201)
    expect((await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Eleventh', scopes: ['nutrition:read'] } })).status).toBe(409)
  })

  it('an expired connection is no longer listed', async () => {
    const u = await signUp('expired')
    const r = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'Old', scopes: ['nutrition:read'], days: 30 } })
    await h.db.update(apiTokens).set({ grantExpiresAt: new Date(Date.now() - 1000) }).where(eq(apiTokens.id, r.json.record.id))
    expect((await call(list, 'GET', '/x', { cookie: u.cookie })).json.items).toHaveLength(0)
  })

  it('changing the password ends every assistant connection, not the openGym token', async () => {
    const u = await signUp('pwchange')
    const t = await mcpToken(h.db, u.id, ['nutrition:read'])
    const local = await call(create, 'POST', '/x', { cookie: u.cookie, body: { name: 'CLI', scopes: ['nutrition:read'] } })
    const { token: gym } = await createToken(h.db, u.id, { name: 'openGym', scopes: ['summary:read'] })
    const r = await call(changePassword, 'POST', '/x', { cookie: u.cookie, body: { current: 'correct horse battery', next: 'a new long passphrase' } })
    expect(r.status).toBe(200)
    expect(await verifyAccessToken(h.db, t.access_token)).toBeNull()
    expect(await verifyAccessToken(h.db, local.json.token)).toBeNull()
    expect((await call(summary, 'GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { authorization: `Bearer ${gym}` } })).status).toBe(200)
  })
})
