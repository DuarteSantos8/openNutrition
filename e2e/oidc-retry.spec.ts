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

test('can retry a provider sign-in after the browser stops navigation', async ({ page, context }) => {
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
  await provider.click({ noWaitAfter: true })
  await start
  const browser = await context.newCDPSession(page)
  await browser.send('Page.stopLoading')
  await expect(provider).toBeEnabled()
  await expect(page.getByRole('alert').getByText(failed)).toHaveCount(0)
  await page.route('**/api/v1/auth/oidc/start?**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Identity provider</h1>' }))
  await provider.click()
  await expect(page.getByRole('heading', { name: 'Identity provider' })).toBeVisible()
})

test('settings reports a failed logout and can retry it', async ({ page }) => {
  const account = await page.request.post('/api/v1/auth/register', {
    data: { email: `logout-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Logout test' },
  })
  expect(account.ok()).toBe(true)
  expect((await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })).ok()).toBe(true)
  await page.route('**/api/v1/auth/logout', route => route.fulfill({ status: 500 }), { times: 1 })
  await page.goto('/settings')
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
  await signOut.click()
  await expect(page.getByRole('status').getByText('Something went wrong', { exact: false })).toBeVisible()
  await expect(page).toHaveURL(/\/settings$/)
  await signOut.click()
  await expect(page).toHaveURL(/\/login/)
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
})
