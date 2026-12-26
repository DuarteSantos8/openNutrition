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

// no service worker: it would answer before the test can hold something back
test.use({ viewport: { width: 360, height: 740 }, serviceWorkers: 'block' })

test('a whole meal typed into the search is one tap from the list to check', async ({ page }) => {
  await account(page)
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
  // looked up at once, nothing to press first; the AI is there, but nobody asked it
  await expect(sheet.getByRole('button', { name: 'Work it out' })).toBeVisible()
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

test('looking at the list and closing it again loses nothing, so nothing is offered back', async ({ page }) => {
  await account(page)
  await page.goto('/add?meal=lunch')
  await page.getByRole('searchbox').fill('200 g zbread')
  await offer(page).click()
  const sheet = page.getByRole('dialog', { name: 'Describe your meal' })
  await expect(sheet.getByText('Typed zbread')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Keep editing' })).toHaveCount(0)
  // changed, it is
  await offer(page).click()
  await sheet.getByLabel('Amount').fill('150')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByLabel('Amount')).toHaveValue('150')
})

test('an answer that comes after the words were changed is left out', async ({ page }) => {
  await account(page)
  let first = true
  await page.route('**/api/v1/foods/describe', async (r) => {
    if (first) {
      first = false
      await new Promise((ok) => setTimeout(ok, 3000))
    }
    await r.continue()
  })
  await page.route('**/api/v1/ai/status', (r) => r.fulfill({ json: { enabled: false, available: false, consentRequired: false } }))
  await page.goto('/add?meal=lunch')
  await page.getByRole('searchbox').fill('200 g zbread')
  await offer(page).click()
  const sheet = page.getByRole('dialog', { name: 'Describe your meal' })
  await sheet.getByRole('textbox').fill('3 zegg')
  await sheet.getByRole('button', { name: 'Find the foods' }).click()
  await expect(sheet.getByText('Typed zegg')).toBeVisible()
  await page.waitForTimeout(3500)
  await expect(sheet.getByText('Typed zegg')).toBeVisible()
  await expect(sheet.getByText('Typed zbread')).toHaveCount(0)
})

test('closed while it is still being logged, what did not get saved is offered back', async ({ page }) => {
  await account(page)
  let n = 0
  await page.route('**/api/v1/diary/entries', async (r) => {
    if (r.request().method() !== 'POST') return r.continue()
    await new Promise((ok) => setTimeout(ok, 1000))
    return ++n === 2 ? r.fulfill({ status: 500, json: { error: { code: 'internal', message: 'no' } } }) : r.continue()
  })
  await page.goto('/add?meal=lunch')
  await page.getByRole('searchbox').fill('2 zegg and 200 g zbread')
  await offer(page).click()
  const sheet = page.getByRole('dialog', { name: 'Describe your meal' })
  await sheet.getByRole('button', { name: /^Log 2/ }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(sheet.getByText('Typed zbread')).toBeVisible()
  await expect(sheet.getByText('Typed zegg')).toHaveCount(0)
})

test('a plate without a weight begins with a cup of it for each, and a handful says it is assumed', async ({ page }) => {
  await account(page)
  await page.request.post('/api/v1/foods', { data: { name: 'Typed zpasta', basisUnit: 'g', nutrients: { energy: 150 }, servings: [{ label: '1 cup, cooked', quantity: 140, unit: 'g' }] } })
  await page.goto('/add?meal=dinner')
  await page.getByRole('searchbox').fill('2 plates of zpasta and a handful of zbread')
  await offer(page).click()
  const sheet = page.getByRole('dialog', { name: 'Describe your meal' })
  await expect(sheet.getByText('Typed zpasta')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/typed-plate.png' })
  // the food the person made says itself what one is, the handful is a guess
  await expect(sheet.getByText('Amount assumed, please check')).toHaveCount(1)
  await sheet.getByRole('button', { name: /^Log 2/ }).click()
  await expect(page).toHaveURL(/\/$/)
  const day = await (await page.request.get(`/api/v1/diary/${new Date().toLocaleDateString('sv')}`)).json()
  const logged = day.meals.find((m: { id: string }) => m.id === 'dinner').entries.map((e: { name: string; nutrients: { energy: number } }) => [e.name, Math.round(e.nutrients.energy)])
  expect(logged.sort()).toEqual([['Typed zbread', 60], ['Typed zpasta', 420]])
})
