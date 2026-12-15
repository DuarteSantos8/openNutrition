// AI assistants (MCP) in a real browser and with the official SDK client, against the production build.
import { createHash, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/client'

// An AI assistant connecting through MCP (docs/MCP.md), in a real browser: the assistant's sign-in
// sends a signed-out person to the consent screen through the login, Allow returns a code to the
// assistant, Deny returns access_denied. Screenshots of the screen in both themes.
test.describe('consent screen and Settings', () => {
  test.skip(process.env.E2E_MCP === 'false', 'MCP is off in this run')

  const CALLBACK = 'http://localhost:3299/callback' // a loopback address, like Claude Code's

  async function startSignIn(page: Page, scope = 'nutrition:read nutrition:write') {
    const reg = await page.request.post('/api/oauth/register', { data: { client_name: 'Test assistant', redirect_uris: [CALLBACK] } })
    expect(reg.status()).toBe(201)
    const clientId = (await reg.json()).client_id
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'e2e-state', scope })
    return { url: '/api/oauth/authorize?' + q, clientId, verifier }
  }

  async function account(page: Page, name: string) {
    const email = `${name}-${Date.now()}@example.test`
    const password = 'correct horse battery staple'
    const r = await page.request.post('/api/v1/auth/register', { data: { email, password, displayName: name } })
    expect(r.status()).toBe(201)
    await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
    return { email, password }
  }

  test('signed out: login, then the consent screen, Allow gives the assistant a code it can exchange', async ({ browser, page }) => {
    const { email, password } = await account(page, 'consent')
    const fresh = await browser.newContext()
    const p = await fresh.newPage()
    const { url, clientId, verifier } = await startSignIn(p)
    await p.goto(url)
    await expect(p).toHaveURL(/\/login\?next=%2Fconnect%2F/)
    await p.getByRole('button', { name: 'Sign in with email and password' }).click()
    await p.getByLabel('Email').fill(email)
    await p.getByLabel('Password').fill(password)
    await p.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(p.getByRole('heading', { name: 'Connect an assistant' })).toBeVisible()
    await expect(p.getByText('Test assistant wants to use your openNutrition')).toBeVisible()
    await expect(p.getByText(/It answers to a program on this computer/)).toBeVisible()
    // asked for read and write: only read is on; write is marked as asked for and switched on by hand
    await expect(p.getByRole('switch', { name: 'Log and edit meals' })).toHaveAttribute('aria-checked', 'false')
    await expect(p.locator('.lrow', { hasText: 'Log and edit meals' })).toContainText('Asked for')
    await p.getByRole('switch', { name: 'Log and edit meals' }).click()
    await expect(p.getByRole('switch', { name: 'Log and edit meals' })).toHaveAttribute('aria-checked', 'true')
    await expect(p.getByRole('switch', { name: 'Delete entries' })).toHaveAttribute('aria-checked', 'false')
    await expect(p.getByRole('switch', { name: 'See your diary and progress' })).toBeDisabled()
    await p.screenshot({ path: 'e2e/.tmp/screens/consent-light-top.png' })
    await p.getByRole('button', { name: 'Allow' }).scrollIntoViewIfNeeded()
    await p.screenshot({ path: 'e2e/.tmp/screens/consent-light-buttons.png' })

    const back = p.waitForRequest((r) => r.url().startsWith(CALLBACK))
    await p.getByRole('button', { name: 'Allow' }).click()
    const cb = new URL((await back).url())
    expect(cb.searchParams.get('state')).toBe('e2e-state')
    expect(cb.searchParams.get('iss')).toMatch(/^http:\/\/localhost:\d+$/)
    const tok = await p.request.post('/api/oauth/token', { form: { grant_type: 'authorization_code', code: cb.searchParams.get('code')!, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK } })
    expect(tok.status()).toBe(200)
    expect((await tok.json()).scope).toBe('nutrition:read nutrition:write')
    await fresh.close()
  })

  test('Deny sends access_denied back; the screen in the dark theme', async ({ page }) => {
    await account(page, 'deny')
    await page.request.patch('/api/v1/me', { data: { theme: 'dark' } })
    const { url } = await startSignIn(page, 'nutrition:read')
    await page.goto(url)
    await expect(page.getByRole('heading', { name: 'Connect an assistant' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Log and edit meals' })).toHaveAttribute('aria-checked', 'false')
    await page.screenshot({ path: 'e2e/.tmp/screens/consent-dark-top.png' })
    await page.getByRole('button', { name: 'Deny' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'e2e/.tmp/screens/consent-dark-buttons.png' })
    const back = page.waitForRequest((r) => r.url().startsWith(CALLBACK))
    await page.getByRole('button', { name: 'Deny' }).click()
    const cb = new URL((await back).url())
    expect(cb.searchParams.get('error')).toBe('access_denied')
    expect(cb.searchParams.get('state')).toBe('e2e-state')
  })

  test('an answered or unknown sign-in says so instead of offering Allow', async ({ page }) => {
    await account(page, 'gone')
    await page.goto('/connect/00000000-0000-0000-0000-000000000000')
    await expect(page.getByText(/This sign-in has expired or was already answered/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
  })

  test('a failed Allow can be tried again', async ({ page }) => {
    await account(page, 'retry')
    const { url } = await startSignIn(page)
    await page.goto(url)
    await page.route('**/approve', (r) => r.abort(), { times: 1 })
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect(page.getByRole('button', { name: 'Allow' })).toBeEnabled()
    await expect(page.getByText(/This sign-in has expired or was already answered/)).toHaveCount(0)
    const back = page.waitForRequest((r) => r.url().startsWith(CALLBACK))
    await page.getByRole('button', { name: 'Allow' }).click()
    expect(new URL((await back).url()).searchParams.get('code')).toBeTruthy()
  })

  test('an Allow whose answer got lost shows the sign-in as answered', async ({ page }) => {
    await account(page, 'lost')
    const { url } = await startSignIn(page)
    await page.goto(url)
    await page.route('**/approve', async (r) => {
      await r.fetch()
      await r.abort()
    }, { times: 1 })
    await page.getByRole('button', { name: 'Allow' }).click()
    await expect(page.getByText(/This sign-in has expired or was already answered/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0)
  })

  test('the token sheet stays on a pending request', async ({ page }) => {
    await account(page, 'pending')
    await page.goto('/settings/data')
    let release!: () => void
    const gate = new Promise<void>((res) => { release = res })
    await page.route('**/api/v1/me/assistants', async (r) => {
      if (r.request().method() !== 'POST') return r.continue()
      await gate
      await r.continue()
    })
    await page.getByRole('button', { name: 'Token for a local tool' }).click()
    const dialog = page.getByRole('dialog')
    const submit = dialog.getByRole('button', { name: /Token for a local tool|Loading/ })
    await submit.click()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(submit).toBeDisabled()
    release()
    await expect(page.getByText(/claude mcp add --transport http opennutrition/)).toBeVisible()
  })

  test('a swipe while a token is being made leaves the sheet in view', async ({ page }) => {
    await account(page, 'swipe')
    await page.goto('/settings/data')
    let release!: () => void
    const gate = new Promise<void>((res) => { release = res })
    await page.route('**/api/v1/me/assistants', async (r) => {
      if (r.request().method() !== 'POST') return r.continue()
      await gate
      await r.continue()
    })
    await page.getByRole('button', { name: 'Token for a local tool' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /Token for a local tool|Loading/ }).click()
    await expect(dialog.getByRole('button', { name: 'Loading…' })).toBeVisible()
    // a real finger swipe down from the sheet's title (CDP touch events, as the sheet listens to touch)
    const box = (await dialog.locator('.sheet-hd').boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', yy: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy, id: 1 }] })
    await touch('touchStart', y)
    for (const d of [20, 60, 120, 200]) await touch('touchMove', y + d)
    await touch('touchEnd', y + 200)
    await page.waitForTimeout(600) // the sheet's own close delay has passed and the close was refused
    await expect(dialog).toBeVisible()
    const after = (await dialog.boundingBox())!
    expect(after.y + 40).toBeLessThan(page.viewportSize()!.height)
    release()
    await expect(page.getByText(/claude mcp add --transport http opennutrition/)).toBeInViewport()
  })

  test('a double tap makes one token', async ({ page }) => {
    await account(page, 'double')
    await page.goto('/settings/data')
    await page.route('**/api/v1/me/assistants', async (r) => {
      if (r.request().method() === 'POST') await new Promise((res) => setTimeout(res, 500))
      await r.continue()
    })
    await page.getByRole('button', { name: 'Token for a local tool' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Token for a local tool' }).dblclick()
    await expect(page.getByText(/claude mcp add --transport http opennutrition/)).toBeVisible()
    const list = await (await page.request.get('/api/v1/me/assistants')).json()
    expect(list.items.filter((i: { kind: string }) => i.kind === 'token')).toHaveLength(1)
  })

  test('Settings lists the connected assistant with what it may do, and Revoke ends it', async ({ page }) => {
    await account(page, 'settings')
    const { url, clientId, verifier } = await startSignIn(page)
    await page.goto(url)
    await page.getByRole('switch', { name: 'Log and edit meals' }).click()
    const back = page.waitForRequest((r) => r.url().startsWith(CALLBACK))
    await page.getByRole('button', { name: 'Allow' }).click()
    const code = new URL((await back).url()).searchParams.get('code')!
    const tok = await (await page.request.post('/api/oauth/token', { form: { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: CALLBACK } })).json()

    await page.goto('/settings/data')
    await expect(page.getByText('AI assistants')).toBeVisible()
    await expect(page.getByText(/\/mcp$/)).toBeVisible()
    const row = page.locator('.lrow', { hasText: 'Test assistant' })
    await expect(row).toContainText('See your diary and progress, Log and edit meals')
    await row.scrollIntoViewIfNeeded()
    await page.screenshot({ path: 'e2e/.tmp/screens/assistants-light.png' })

    const mcp = () => page.request.post('/mcp', { headers: { authorization: `Bearer ${tok.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, data: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } } })
    expect((await mcp()).status()).toBe(200)
    page.once('dialog', (d) => d.accept())
    await row.getByRole('button', { name: 'Revoke' }).click()
    await expect(row).toHaveCount(0)
    expect((await mcp()).status()).toBe(401)
  })

  test('a token for a local tool is shown once with a Claude Code example; the dark theme', async ({ page }) => {
    await account(page, 'localtool')
    await page.request.patch('/api/v1/me', { data: { theme: 'dark' } })
    await page.goto('/settings/data')
    await page.getByRole('button', { name: 'Token for a local tool' }).click()
    await page.getByRole('switch', { name: 'Log and edit meals' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Token for a local tool' }).click()
    await expect(page.getByText(/claude mcp add --transport http opennutrition .*\/mcp --header "Authorization: Bearer on_/)).toBeVisible()
    await page.screenshot({ path: 'e2e/.tmp/screens/assistants-token-dark.png' })
  })

  test('the time zone has its own setting', async ({ page }) => {
    await account(page, 'tz')
    await page.goto('/settings/general')
    await page.getByRole('button', { name: /Time zone/ }).click()
    await page.getByPlaceholder('Search a city or region').fill('Zurich')
    await page.getByRole('button', { name: 'Europe/Zurich' }).click()
    await expect(page.getByRole('button', { name: /Time zone.*Europe\/Zurich/ })).toBeVisible()
    const me = await (await page.request.get('/api/v1/me')).json()
    expect(me.user.settings.timezone).toBe('Europe/Zurich')
    // and back to not set
    await page.getByRole('button', { name: /Time zone/ }).click()
    await page.getByRole('button', { name: 'Not set' }).click()
    await expect(page.getByRole('button', { name: /Time zone.*Not set/ })).toBeVisible()
    const after = await (await page.request.get('/api/v1/me')).json()
    expect(after.user.settings).not.toHaveProperty('timezone')
  })

  test('the time zone labels follow a language change', async ({ page }) => {
    await account(page, 'tzlang')
    await page.goto('/settings/general')
    await expect(page.getByRole('button', { name: /Time zone.*Not set/ })).toBeVisible()
    await page.getByRole('button', { name: 'Deutsch' }).click()
    await expect(page.getByRole('button', { name: /Zeitzone.*Nicht festgelegt/ })).toBeVisible()
  })
})

// The whole assistant sign-in against the production server, done by the official MCP SDK client
// itself: 401 challenge, discovery through /.well-known, client registration, PKCE, consent (as a
// signed-in person), code exchange with iss checked, tool calls in both protocol eras, and a refresh
// the SDK does by itself when its access token stops working.
test.describe('the official SDK client', () => {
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
})
