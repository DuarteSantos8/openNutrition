// Three wishes from 24 December: supplements without a time on Today (#178), an ingredient found
// online or among the recent foods while writing a recipe (#179).
import { expect, test, type Page } from '@playwright/test'

const today = () => new Date().toLocaleDateString('sv')

async function start(page: Page, name: string) {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: name } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
}

test('a supplement without a time stands on Today and is taken with one tap', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await start(page, 'anytime')
  const made = await page.request.post('/api/v1/supplements', { data: { name: 'Creatine', category: 'other', form: 'powder', servingQuantity: 5, servingUnit: 'g', ingredients: [] } })
  expect(made.ok()).toBe(true)
  const supplementId = (await made.json()).supplement.id
  expect((await page.request.post('/api/v1/stack', { data: { supplementId } })).ok()).toBe(true)
  await page.goto('/')
  const card = page.locator('[data-tour="today-supps-b"]')
  await expect(card.getByText('Creatine')).toBeVisible()
  const intakes = async () => (await (await page.request.get(`/api/v1/intakes?from=${today()}&to=${today()}`)).json()).items.length
  await card.getByRole('button', { name: 'Take', exact: true }).click()
  await expect(card.getByText('Taken')).toBeVisible()
  expect(await intakes()).toBe(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card.getByRole('button', { name: 'Take', exact: true })).toBeVisible()
  expect(await intakes()).toBe(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test('an ingredient comes from the recent foods or from an online search', async ({ page }) => {
  await start(page, 'cook')
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Zebra lentils', basisUnit: 'g', nutrients: { energy: 120 } } })).json()).food.id as string
  await page.request.post('/api/v1/diary/entries', { data: { date: today(), mealSlot: 'lunch', foodId: food, amount: 100, unit: 'g' } })
  await page.goto('/recipes/new')
  const open = page.getByRole('button', { name: /Add ingredient/ })
  await open.click()
  const sheet = page.getByRole('dialog', { name: 'Search' })
  await sheet.getByRole('button', { name: /Zebra lentils/ }).first().click()
  await expect(sheet).toHaveCount(0)
  await open.click()
  await sheet.getByRole('searchbox').fill('mock bar')
  await sheet.getByRole('button', { name: /Search Open Food Facts/ }).click()
  // it comes into view by itself, also under a long list
  await expect(sheet.getByText('Online results')).toBeInViewport()
  await page.screenshot({ path: 'e2e/.tmp/shots/picker-online.png' })
  await sheet.locator('section.sect-b').last().getByRole('button').first().click()
  await expect(sheet).toHaveCount(0)
  await expect(page.getByText('Zebra lentils').first()).toBeVisible()
})
