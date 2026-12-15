// A bottle states % vol: it is saved as grams of alcohol, and explains the energy the macros do not.
import { expect, test } from '@playwright/test'

test('a wine typed from its label keeps its alcohol and is not flagged', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `wine-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Wine' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/contribute')
  await page.getByLabel('Name', { exact: true }).fill('House red')
  await page.getByRole('group', { name: 'Unit' }).or(page.getByRole('radiogroup', { name: 'Unit' })).getByText('ml', { exact: true }).click()
  await page.locator('#c-fat').fill('0')
  await page.locator('#c-carbohydrate').fill('2.6')
  await page.locator('#c-protein').fill('0')
  await page.getByLabel('Alcohol (% vol)').fill('13')
  // what has been typed adds up under the energy field, and a tap takes it
  await page.getByRole('button', { name: 'Suggested from the macros: 82 kcal' }).click()
  await expect(page.locator('#c-energy')).toHaveValue('82')
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/v1/foods') && res.request().method() === 'POST')
  await page.getByRole('button', { name: 'Save product' }).click()
  const { food } = await (await saved).json()
  expect(food.nutrients.alcohol).toBeCloseTo(10.26, 2)
  expect(food.qualityFlags).not.toContain('energy_inconsistent')

  // editing shows the grams, and saving again does not lose them
  await page.goto(`/contribute?edit=${food.id}`)
  await expect(page.getByLabel('Alcohol (g)')).toHaveValue('10.26')
  const put = page.waitForResponse((res) => res.request().method() === 'PUT')
  await page.getByRole('button', { name: 'Save product' }).click()
  expect((await (await put).json()).food.nutrients.alcohol).toBeCloseTo(10.26, 2)
})

test('a quick entry takes a drink as % vol and ml, and counts it in the energy', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `beer-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Beer' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=dinner')
  await page.getByRole('button', { name: 'Quick', exact: true }).click()
  const sheet = page.getByRole('dialog')
  for (const id of ['protein', 'carbohydrate', 'fat']) await sheet.locator('#q-' + id).fill('0')
  await sheet.locator('#q-vol').fill('5')
  await expect(sheet.getByRole('button', { name: /^Log/ })).toBeDisabled()
  await sheet.locator('#q-ml').fill('330')
  await expect(sheet.getByRole('button', { name: /^Log/ })).toContainText('91')
  const saved = page.waitForResponse((res) => res.url().endsWith('/api/v1/diary/entries') && res.request().method() === 'POST')
  await sheet.getByRole('button', { name: /^Log/ }).click()
  const { entry } = await (await saved).json()
  expect(entry.nutrients.alcohol).toBeCloseTo(13.02, 2)
  expect(entry.nutrients.energy).toBeCloseTo(91, 0)
})
