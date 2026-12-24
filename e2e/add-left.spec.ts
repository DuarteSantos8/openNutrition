// Add food shows what is left of the day's targets, so logging needs no trip back to Today.
import { expect, test } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

test('add food: what is left of the day, and over in orange', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `left-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Left' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const today = iso(new Date())
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: today, targets: { energy: 2000, protein: 120, carbohydrate: 200, fat: 60 } } })
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'breakfast', custom: { name: 'Big brunch', nutrients: { energy: 1500, protein: 30, carbohydrate: 150, fat: 70 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.goto(`/add?date=${today}&meal=lunch`)
  const left = page.locator('.add-left')
  await expect(left).toContainText('Left')
  await expect(left).toContainText('500 kcal')
  await expect(left).toContainText('P 90 g')
  await expect(left).toContainText('C 50 g')
  await expect(left.locator('.over')).toHaveText('OverF 10 g')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/add-left.png` })
})

test('a supplement on a day without food counts: on Today and in what is left (#174)', async ({ page }) => {
  await page.request.post('/api/v1/auth/register', { data: { email: `left-s-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Left' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const today = iso(new Date())
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: today, targets: { energy: 2000, protein: 120 } } })
  const made = await page.request.post('/api/v1/supplements', {
    data: { brand: 'Acme', name: 'Shake', category: 'other', form: 'powder', servingQuantity: 1, servingUnit: 'scoop', ingredients: [{ name: 'Energy', amount: 130, unit: 'kcal', amountBasis: 'nutrient', nutrientCode: 'energy' }, { name: 'Protein', amount: 24, unit: 'g', amountBasis: 'nutrient', nutrientCode: 'protein' }] },
  })
  expect(made.status()).toBeLessThan(300)
  const taken = await page.request.post('/api/v1/intakes', { data: { supplementId: (await made.json()).supplement.id, date: today, servings: 1 } })
  expect(taken.status(), await taken.text()).toBe(201)
  await page.goto('/')
  await expect(page.locator('.ov-big').first()).toHaveText('1,870')
  await page.goto(`/add?date=${today}&meal=lunch`)
  await expect(page.locator('.add-left')).toContainText('1,870 kcal')
  await expect(page.locator('.add-left')).toContainText('P 96 g')
})
