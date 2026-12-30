import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

const failed = 'Could not sign in. Try again or use your password.'

test('shows a provider failure even when sign-in settings cannot load', async ({ page }) => {
  await page.route('**/api/v1/auth/config', route => route.fulfill({ status: 503 }))
  await page.goto('/login?oidc=failed')
  await expect(page.getByRole('alert').getByText(failed)).toBeVisible()
})

test('dismisses the provider failure when choosing a device code', async ({ page }) => {
  await page.route('**/api/v1/auth/config', route => route.fulfill({
    json: { login: true, registration: 'open', first: false, oidc: true },
  }))
  await page.goto('/login?oidc=failed')
  await expect(page.getByRole('alert').getByText(failed)).toBeVisible()
  await page.getByRole('button', { name: 'Sign in with a code' }).click()
  await expect(page.getByRole('alert').getByText(failed)).toHaveCount(0)
})

for (const fallback of [false, true]) {
  test(`can retry a provider sign-in after the browser stops navigation (fallback: ${fallback})`, async ({ page, context }) => {
    if (fallback) await page.addInitScript(() => Object.defineProperty(window, 'navigation', { value: undefined }))
    await page.route('**/api/v1/auth/config', route => route.fulfill({
      json: { login: true, registration: 'open', first: false, oidc: true },
    }))
    await page.route('**/api/v1/auth/oidc/start?**', () => {
      // Leave the first document request pending until Chromium stops the load.
    }, { times: 1 })
    await page.goto('/login?oidc=failed')
    await expect(page.getByRole('alert').getByText(failed)).toBeVisible()
    const provider = page.getByRole('button', { name: 'Sign in with your identity provider' })
    const start = page.waitForRequest(request => new URL(request.url()).pathname === '/api/v1/auth/oidc/start')
    const browser = await context.newCDPSession(page)
    await provider.click({ noWaitAfter: true })
    await start
    await browser.send('Page.stopLoading')
    // Without a cancellation signal the initial click stays guarded briefly.
    if (fallback) await expect(provider).toBeDisabled()
    await expect(provider).toBeEnabled()
    await expect(page.getByRole('alert').getByText(failed)).toHaveCount(0)
    await page.route('**/api/v1/auth/oidc/start?**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Identity provider</h1>' }))
    await provider.click()
    await expect(page.getByRole('heading', { name: 'Identity provider' })).toBeVisible()
  })
}

test('settings clears cached account data and can retry a partial logout', async ({ page }) => {
  const account = await page.request.post('/api/v1/auth/register', {
    data: { email: `logout-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Logout test' },
  })
  expect(account.ok()).toBe(true)
  expect((await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })).ok()).toBe(true)
  await page.route('**/api/v1/auth/logout', async route => {
    const response = await route.fetch()
    // Apply the server's standard-session revocation and cookie clear, but report a failure.
    await route.fulfill({ response, status: 500, json: { error: { code: 'internal' } } })
  }, { times: 1 })
  await page.goto('/settings')
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
  await signOut.waitFor()
  await page.evaluate(async () => {
    const cache = await caches.open('test-signout-api')
    await cache.put('/api/v1/diary/2026-03-05', new Response('private diary'))
  })
  await signOut.click()
  await expect(page.getByRole('status').getByText('Something went wrong', { exact: false })).toBeVisible()
  await expect(page).toHaveURL(/\/settings$/)
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
  await expect.poll(() => page.evaluate(() => caches.has('test-signout-api'))).toBe(false)
  await signOut.click()
  await expect(page).toHaveURL(/\/login/)
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
})

test('mixed session cookies let the signed-in account determine setup', async ({ page, context }) => {
  const account = await page.request.post('/api/v1/auth/register', {
    data: { email: `setup-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Setup test' },
  })
  expect(account.ok()).toBe(true)
  expect((await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })).ok()).toBe(true)
  await page.goto('/settings')
  const origin = new URL(page.url()).origin
  await context.addCookies([
    { name: 'on_setup', value: '1', url: origin },
    {
      name: '__Host-on_oidc_session_1700000000000_stalesession',
      value: 'A'.repeat(43),
      url: origin.replace(/^http:/, 'https:'),
      secure: true,
    },
  ])
  await expect.poll(async () => (await context.cookies(origin)).some(cookie => cookie.name.startsWith('__Host-on_oidc_session_'))).toBe(true)
  await page.goto('/settings?tab=account')
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page).toHaveURL(/\/settings\?tab=account$/)
})
