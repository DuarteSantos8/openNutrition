import { expect, test } from '@playwright/test'

// The very first "Add food": nothing to sort or to pick from yet, so the foods to start with are on the
// screen of a small phone. With one entry in the diary the list and its buttons are there.
test('a newcomer sees foods to start with, not buttons for an empty list', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 700 })
  const headers = { origin: baseURL! }
  await page.request.post('/api/v1/auth/register', { headers, data: { email: `first-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'First' } })
  await page.request.patch('/api/v1/me', { headers, data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=breakfast')
  const banana = page.getByRole('button', { name: 'Banana', exact: true })
  await expect(banana).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Most often' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Pick several' })).toHaveCount(0)
  // one tap searches for it
  await banana.click()
  await expect(page.getByRole('searchbox')).toHaveValue('Banana')

  const found = await (await page.request.get('/api/v1/foods?q=banana')).json()
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv'))
  const made = await page.request.post('/api/v1/diary/entries', { headers, data: { date: today, mealSlot: 'breakfast', foodId: found.items[0].id, amount: 100, unit: 'g' } })
  expect(made.ok()).toBe(true)
  await page.goto('/add?meal=breakfast')
  await expect(page.getByRole('button', { name: 'Most often' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pick several' })).toBeVisible()
})
