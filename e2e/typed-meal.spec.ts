// "2 eggs and toast" typed into the search: logged as what it is, with its amounts.
import { expect, test, type Page } from '@playwright/test'

async function account(page: Page) {
  await page.request.post('/api/v1/auth/register', { data: { email: `typed-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Typed' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true, seenNews: '2026-12-22' } } })
  await page.addInitScript(() => localStorage.setItem('on-tour', JSON.stringify({ done: true })))
  for (const [name, label, quantity] of [['Typed zegg', '1 zegg', 50], ['Typed zbread', '1 slice', 40]] as const)
    await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy: 200 }, servings: [{ label, quantity, unit: 'g' }] } })
}
const offer = (page: Page) => page.getByRole('button', { name: 'Log it with the amounts' })

test.use({ viewport: { width: 360, height: 740 } })

test('a whole meal typed into the search is one tap from the list to check', async ({ page }) => {
  await account(page)
  // the test server's AI always answers the same: this is the plain search
  await page.route('**/api/v1/ai/status', (r) => r.fulfill({ json: { enabled: false, available: false, consentRequired: false } }))
  await page.goto('/add?meal=breakfast')
  const search = page.getByRole('searchbox')
  await search.fill('zegg')
  await expect(page.getByText('Typed zegg')).toBeVisible()
  await expect(offer(page)).toHaveCount(0)

  await search.fill('2 zegg and 3 slices zbread')
  await expect(offer(page)).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/typed-row.png' })
  await offer(page).click()
  const sheet = page.getByRole('dialog', { name: 'Describe your meal' })
  // looked up at once, nothing to press first
  await expect(sheet.getByText('Typed zegg')).toBeVisible()
  await expect(sheet.getByText('Typed zbread')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/typed-meal.png' })
  await sheet.getByRole('button', { name: /^Log 2/ }).click()
  await expect(page).toHaveURL(/\/$/)
  const day = await (await page.request.get(`/api/v1/diary/${new Date().toLocaleDateString('sv')}`)).json()
  const logged = day.meals.find((m: { id: string }) => m.id === 'breakfast').entries.map((e: { name: string; nutrients: { energy: number } }) => [e.name, Math.round(e.nutrients.energy)])
  expect(logged.sort()).toEqual([['Typed zbread', 240], ['Typed zegg', 200]])
})

test('an amount before the food does not get in the way of finding it', async ({ page }) => {
  await account(page)
  await page.goto('/add?meal=lunch')
  await page.getByRole('searchbox').fill('200 g zbread')
  await expect(page.locator('.swrow, .lrow', { hasText: 'Typed zbread' }).first()).toBeVisible()
})
