// Lunch at half past three, three days in a row: the + sheet then starts with lunch at that hour, not with dinner.
import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

test('the + sheet learns when lunch is', async ({ page, baseURL }) => {
  const headers = { origin: baseURL! }
  const email = `late-${Date.now()}@example.test`
  expect((await page.request.post('/api/v1/auth/register', { headers, data: { email, password: 'correct horse battery staple', displayName: 'Late' } })).ok()).toBe(true)
  expect((await page.request.patch('/api/v1/me', { headers, data: { settings: { onboarded: true } } })).ok()).toBe(true)
  const at = (daysAgo: number) => new Date(new Date(Date.now() - daysAgo * 864e5).setHours(15, 30, 0, 0))
  const food = (await (await page.request.get('/api/v1/foods?q=banana')).json()).items[0]
  await page.request.post('/api/v1/diary/entries', { headers, data: { date: at(9).toLocaleDateString('sv'), mealSlot: 'snacks', foodId: food.id, amount: 100, unit: 'g' } })

  const where = page.locator('.sheet .fs-where select')
  for (const [i, days] of [4, 3, 2, 1].entries()) {
    await page.clock.setFixedTime(at(days))
    await page.goto('/')
    await expect(page.locator('section[aria-label="Lunch"]')).toBeVisible()
    await page.getByRole('button', { name: 'Track', exact: true }).click()
    await expect(where).toHaveValue(i < 3 ? 'dinner' : 'lunch')
    if (i === 3) break
    await where.selectOption('lunch')
    const sent = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/diary/entries'))
    await page.locator('.sheet .quick-add').first().click()
    expect((await sent).ok()).toBe(true)
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
  }
})
