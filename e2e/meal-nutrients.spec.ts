import { expect, test } from '@playwright/test'

// What one meal brings, down to the salt, and it says so when a food does not name a value.
test('all nutrients of one meal', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `mealn-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Meal' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const date = new Date().toLocaleDateString('sv')
  for (const nutrients of [{ energy: 200, protein: 10, fibre: 6 }, { energy: 100, protein: 5 }]) {
    const food = (await (await page.request.post('/api/v1/foods', { data: { name: `Meal food ${nutrients.energy}`, basisUnit: 'g', nutrients } })).json()).food.id as string
    expect((await page.request.post('/api/v1/diary/entries', { data: { date, mealSlot: 'breakfast', foodId: food, amount: 100, unit: 'g' } })).status()).toBe(201)
  }
  await page.goto('/')
  await page.locator('section[aria-label="Breakfast"]').getByRole('button', { name: 'More' }).click()
  const menu = page.getByRole('dialog', { name: 'Breakfast' })
  await menu.getByText('All nutrients').click()
  await expect(menu.locator('dl > div').filter({ hasText: 'Protein' })).toContainText('15')
  // only one of the two foods names its fibre
  await expect(menu.locator('dl > div').filter({ hasText: 'Fibre' })).toContainText(/6.*(incomplete|partial|partly)/i)
  await menu.screenshot({ path: test.info().outputPath('meal.png') })
})
