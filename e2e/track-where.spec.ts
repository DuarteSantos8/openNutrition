// The + sheet says which meal and day it logs to, and repeats yesterday only onto a day without food
import { expect, test } from '@playwright/test'

const day = (n: number) => new Date(Date.now() + n * 86400_000).toLocaleDateString('sv')

test('the + sheet: another meal, another day, no second breakfast', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `where-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Where' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const food = (await (await page.request.get('/api/v1/foods?q=banana')).json()).items[0]
  await page.request.post('/api/v1/diary/entries', { data: { date: day(-1), mealSlot: 'breakfast', foodId: food.id, amount: 120, unit: 'g' } })
  await page.request.post('/api/v1/body-weights', { data: { date: day(-1), weightKg: 72.4 } })
  const meals = async (n: number) => {
    const d = (await (await page.request.get(`/api/v1/diary/${day(n)}`)).json()) as { meals: { id: string; entries: unknown[] }[] }
    return Object.fromEntries(d.meals.filter((m) => m.entries.length).map((m) => [m.id, m.entries.length]))
  }
  const sheet = page.getByRole('dialog')
  const open = () => page.getByRole('button', { name: 'Track', exact: true }).click()

  await page.goto('/')
  await open()
  await expect(sheet.getByRole('button', { name: /Repeat yesterday/ })).toBeVisible()
  await expect(sheet.getByText('Yesterday: 72.4 kg')).toBeVisible()
  await sheet.getByLabel('Meal').selectOption('snacks')
  await sheet.locator('.quick-add').first().click()
  await expect.poll(() => meals(0)).toEqual({ snacks: 1 })
  // the day has food now
  await expect(sheet.getByRole('button', { name: /Repeat yesterday/ })).toHaveCount(0)
  await sheet.getByLabel('Day', { exact: true }).fill(day(-1))
  await expect(sheet.locator('.pill-date')).toContainText('Yesterday')
  // the same food again within half a second counts as a double tap and is not logged twice
  await page.waitForTimeout(700)
  await sheet.locator('.quick-add').first().click()
  await expect.poll(() => meals(-1)).toEqual({ breakfast: 1, snacks: 1 })
  // opened again it is about today and the meal of the hour, not about what was picked last time
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await open()
  await expect(sheet.getByLabel('Day', { exact: true })).toHaveValue(day(0))
})
