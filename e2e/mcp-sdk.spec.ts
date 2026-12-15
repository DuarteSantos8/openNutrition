// The whole assistant sign-in against the production server, done by the official MCP SDK client
// itself: 401 challenge, discovery through /.well-known, client registration, PKCE, consent (as a
// signed-in person), code exchange with iss checked, tool calls in both protocol eras, and a refresh
// the SDK does by itself when its access token stops working.
import { expect, test } from '@playwright/test'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client'

test.skip(process.env.E2E_MCP === 'false', 'MCP is off in this run')

const CALLBACK = 'http://localhost:3299/callback'

class Provider implements OAuthClientProvider {
  info: unknown
  saved: { access_token: string; refresh_token?: string; token_type: string } | undefined
  verifier = ''
  authUrl: URL | null = null
  get redirectUrl() {
    return CALLBACK
  }
  get clientMetadata() {
    return { client_name: 'SDK e2e', redirect_uris: [CALLBACK], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
  }
  clientInformation() {
    return this.info as never
  }
  saveClientInformation(i: unknown) {
    this.info = i
  }
  tokens() {
    return this.saved as never
  }
  saveTokens(t: never) {
    this.saved = t
  }
  redirectToAuthorization(url: URL) {
    this.authUrl = url
  }
  saveCodeVerifier(v: string) {
    this.verifier = v
  }
  codeVerifier() {
    return this.verifier
  }
}

async function connect(base: string, provider: Provider, era: 'modern' | 'legacy') {
  const client = new Client({ name: 'sdk-e2e', version: '1' }, { versionNegotiation: { mode: era === 'modern' ? { pin: '2026-07-28' } : 'legacy' } })
  const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'), { authProvider: provider })
  return { client, transport, connected: client.connect(transport) }
}

test('the official SDK client signs in, calls tools in both eras, and refreshes by itself', async ({ page, baseURL }) => {
  const base = baseURL!
  // discovery documents are served at the well-known addresses (rewrites)
  for (const p of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
    const r = await page.request.get(p)
    expect(r.status(), p).toBe(200)
  }

  const email = `sdk-${Date.now()}@example.test`
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password: 'correct horse battery staple', displayName: 'Sam' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, timezone: 'Europe/Zurich' } } })

  const provider = new Provider()
  const first = await connect(base, provider, 'modern')
  await expect(first.connected).rejects.toBeInstanceOf(UnauthorizedError)
  expect(provider.authUrl).not.toBeNull()
  expect(provider.authUrl!.searchParams.get('code_challenge_method')).toBe('S256')
  expect(provider.authUrl!.searchParams.get('resource')).toBe(base + '/mcp')

  // the person, signed in, sees the consent screen's request and allows read and write
  const auth = await page.request.get(provider.authUrl!.toString(), { maxRedirects: 0 })
  expect(auth.status()).toBe(302)
  const id = new URL(auth.headers()['location']).pathname.split('/').pop()!
  const ok = await page.request.post(`/api/v1/connect/${id}/approve`, { data: { scopes: ['nutrition:read', 'nutrition:write'], days: 30 } })
  expect(ok.status()).toBe(200)
  const back = new URL((await ok.json()).redirect)
  expect(back.origin + back.pathname).toBe(CALLBACK)
  await first.transport.finishAuth(back.searchParams)
  expect(provider.saved?.access_token).toMatch(/^on_/)
  expect(provider.saved?.refresh_token).toMatch(/^onr_/)

  for (const era of ['modern', 'legacy'] as const) {
    const c = await connect(base, provider, era)
    await c.connected
    const names = (await c.client.listTools()).tools.map((t) => t.name)
    expect(names).toContain('log_quick_entry')
    expect(names).not.toContain('delete_diary_entries')
    const logged = await c.client.callTool({ name: 'log_quick_entry', arguments: { date: '2026-12-15', meal: 'lunch', name: `Bento (${era})`, energy_kcal: 600, protein_g: 45 } })
    expect(logged.isError).toBeFalsy()
    await c.client.close()
  }

  // the app shows both entries
  const day = await (await page.request.get('/api/v1/diary/2026-12-15')).json()
  const lunch = day.meals.find((m: { id: string }) => m.id === 'lunch')
  expect(lunch.entries.map((e: { name: string }) => e.name).sort()).toEqual(['Bento (legacy)', 'Bento (modern)'])

  // the access token stops working: the SDK refreshes with its refresh token, unasked
  const oldRefresh = provider.saved!.refresh_token
  provider.saved = { ...provider.saved!, access_token: 'on_expired-or-revoked' }
  const again = await connect(base, provider, 'modern')
  await again.connected
  const r = await again.client.callTool({ name: 'get_day', arguments: { date: '2026-12-15' } })
  expect((r.structuredContent as { totals: { energy_kcal: number } }).totals.energy_kcal).toBe(1200)
  expect(provider.saved!.refresh_token).not.toBe(oldRefresh)
  await again.client.close()
})
