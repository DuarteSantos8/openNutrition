// A supplement can belong to a meal: planned there, taken there, counted in it.
import { expect, test } from '@playwright/test'

test('a supplement planned for lunch is taken and counted there', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `smeal-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Meal' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const made = await page.request.post('/api/v1/supplements', { data: { name: 'Whey', category: 'protein', form: 'powder', servingQuantity: 1, servingUnit: 'g', ingredients: [{ name: 'Protein', amount: 0.73, unit: 'g', amountBasis: 'nutrient', nutrientCode: 'protein' }] } })
  const { supplement } = await made.json()
  expect((await page.request.post('/api/v1/stack', { data: { supplementId: supplement.id, schedule: { times: [], days: [], servings: 30, mealSlot: 'lunch' } } })).ok()).toBeTruthy()

  await page.goto('/')
  const lunch = page.getByRole('region', { name: 'Lunch' })
  await lunch.getByRole('button', { name: /Whey/ }).click()
  // taken: the row stays as a record, the meal and the day count its protein, a day without food included
  await expect(lunch).toContainText('Protein 22 g')
  await expect(lunch.getByRole('button', { name: /Take/ })).toHaveCount(0)
  await page.screenshot({ path: process.env.SHOT || 'test-results/supplement-meal.png', fullPage: true })
  const day = await (await page.request.get(`/api/v1/diary/${await page.evaluate(() => new Date().toLocaleDateString('sv'))}`)).json()
  const slot = day.meals.find((m: { id: string }) => m.id === 'lunch')
  expect(slot.total.totals.protein).toBeCloseTo(21.9)
  expect(slot.subtotal.totals.protein).toBeUndefined()
  expect(day.totals.combined.totals.protein).toBeCloseTo(21.9)
})
