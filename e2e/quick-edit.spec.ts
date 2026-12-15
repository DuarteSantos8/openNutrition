// A quick entry opened from the diary: its name and numbers can be corrected.
import { expect, test } from '@playwright/test'

test('a quick entry can be corrected after it is logged', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `quick-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Quick' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const date = await page.evaluate(() => new Date().toLocaleDateString('sv'))
  const added = await page.request.post('/api/v1/diary/entries', { data: { date, mealSlot: 'lunch', amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, custom: { name: 'Menu of the day', nutrients: { energy: 600, protein: 30, fibre: 4 } } } })
  expect(added.status()).toBe(201)
  await page.goto('/')
  const lunch = page.getByRole('region', { name: 'Lunch' })
  await lunch.getByRole('button', { name: /^Menu of the day/ }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.locator('#qe-energy')).toHaveValue('600')
  await expect(sheet.locator('#qe-protein')).toHaveValue('30')
  await page.screenshot({ path: process.env.SHOT || 'test-results/quick-edit.png' })
  await sheet.getByRole('textbox', { name: 'Name' }).fill('Set lunch')
  await sheet.locator('#qe-energy').fill('750')
  await sheet.locator('#qe-fat').fill('20')
  const saved = page.waitForResponse((res) => res.request().method() === 'PATCH')
  await sheet.getByRole('button', { name: /^Update entry/ }).click()
  const { entry } = await (await saved).json()
  // what was not touched stays, the values the form does not show too
  expect(entry.nutrients).toMatchObject({ energy: 750, protein: 30, fat: 20, fibre: 4 })
  await expect(lunch.getByText('Set lunch')).toBeVisible()

  // an energy left empty is the one the macros add up to: on the button, and saved
  await lunch.getByRole('button', { name: /^Set lunch/ }).click()
  await sheet.locator('#qe-energy').fill('')
  await expect(sheet.getByRole('button', { name: /^Update entry/ })).toContainText('308')
  const again = page.waitForResponse((res) => res.request().method() === 'PATCH')
  await sheet.getByRole('button', { name: /^Update entry/ }).click()
  expect((await (await again).json()).entry.nutrients.energy).toBe(308)
})
