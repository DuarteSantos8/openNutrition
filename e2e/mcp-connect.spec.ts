// An AI assistant connecting through MCP (docs/MCP.md), in a real browser: the assistant's sign-in
// sends a signed-out person to the consent screen through the login, Allow returns a code to the
// assistant, Deny returns access_denied. Screenshots of the screen in both themes.
import { createHash, randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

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
