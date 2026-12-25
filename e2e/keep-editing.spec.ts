// "Not saved yet · Keep editing": belongs to the very form it came from, waits while something else is open,
// and is there again when a save fails.
import { expect, test, type Page } from '@playwright/test'

const day = (n = 0) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv')
async function start(page: Page, name: string) {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: name } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true, seenNews: '2026-12-22' } } })
}
const eat = (page: Page, name: string, amount: number) =>
  page.request.post('/api/v1/diary/entries', { data: { date: day(), mealSlot: 'lunch', amount, unit: 'g', sourceKind: 'custom', snapshot: { name, source: 'custom', basisUnit: 'g', nutrients: { energy: 130 }, servings: [] } } })
type E = { name: string; amount: number; nutrients: { energy: number } }
const entries = async (page: Page): Promise<E[]> => (await (await page.request.get(`/api/v1/diary/${day()}`)).json()).meals.flatMap((m: { entries: E[] }) => m.entries)
const amounts = async (page: Page, name: string) => (await entries(page)).filter((e) => e.name === name).map((e) => e.amount).sort((a, b) => a - b)
const slow = (page: Page, url: string, method: string, status?: number, ms = 1500) =>
  page.route(url, async (r) => {
    if (r.request().method() !== method) return r.fallback()
    await new Promise((ok) => setTimeout(ok, ms))
    if (status) return r.fulfill({ status, json: { error: { code: 'x', message: 'x' } } })
    await r.continue()
  })
const keepOf = (page: Page) => page.getByRole('button', { name: 'Keep editing' })
const row = (page: Page, name: string) => page.locator('button.lrow', { hasText: name }).first()
const dialog = (page: Page) => page.getByRole('dialog')
const amountOf = (page: Page) => dialog(page).getByRole('textbox', { name: 'Amount' })
const esc = async (page: Page) => {
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
}

test('a slow save leaves the next, newer input alone', async ({ page }) => {
  await start(page, 'newer')
  await page.goto(`/add?date=${day()}&meal=lunch`)
  const quick = page.locator('.fb-actions').getByRole('button', { name: 'Quick' })
  const energy = dialog(page).getByRole('textbox', { name: 'Energy' })
  for (const status of [undefined, 500]) {
    await slow(page, '**/api/v1/diary/entries**', 'POST', status, 2500)
    await quick.click()
    await energy.fill('111')
    await dialog(page).getByRole('button', { name: 'Log', exact: true }).click()
    await esc(page)
    await quick.click()
    await dialog(page).getByRole('textbox', { name: 'Name' }).fill('Soup')
    await energy.fill('999')
    await esc(page)
    const done = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/diary/entries'))
    await done
    await page.waitForTimeout(400)
    if (status) {
      // both are there, one after the other, and the newest message says which
      await expect(page.locator('.toast', { hasText: 'Keep editing' })).toBeVisible({ timeout: 8000 })
      await keepOf(page).click()
      await expect(energy).toHaveValue('111')
      await esc(page)
      await page.locator('.toast-x').click()
    }
    await expect(page.locator('.toast', { hasText: 'Soup · Not saved yet' })).toBeVisible({ timeout: 8000 })
    await keepOf(page).click()
    await expect(energy).toHaveValue('999')
    await energy.fill('')
    await dialog(page).getByRole('textbox', { name: 'Name' }).fill('')
    await esc(page)
    await expect(keepOf(page)).toHaveCount(0)
    await page.unroute('**/api/v1/diary/entries**')
  }
  expect((await entries(page)).map((e) => e.nutrients.energy)).toEqual([111])
})

test('an offer never lies over another sheet, and is still there after it', async ({ page }) => {
  await start(page, 'over')
  await eat(page, 'Rice cooked', 1000)
  await eat(page, 'Beans', 500)
  await page.goto('/')
  await row(page, 'Rice cooked').click()
  await amountOf(page).fill('100')
  await esc(page)
  await expect(page.locator('.toast', { hasText: 'Rice cooked · Not saved yet' })).toBeVisible()
  await row(page, 'Beans').click()
  await expect(keepOf(page)).toHaveCount(0)
  await amountOf(page).fill('44')
  // longer than an offer lasts: its time runs only while it can be seen
  await page.waitForTimeout(10_500)
  await esc(page)
  await expect(page.locator('.toast', { hasText: 'Beans · Not saved yet' })).toBeVisible()
  await keepOf(page).click()
  await expect(amountOf(page)).toHaveValue('44')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.locator('.toast', { hasText: 'Rice cooked · Not saved yet' })).toBeVisible({ timeout: 8000 })
  // held by the keyboard it stays
  await keepOf(page).focus()
  await page.waitForTimeout(11_000)
  await expect(keepOf(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(amountOf(page)).toHaveValue('100')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(() => amounts(page, 'Rice cooked')).toEqual([100])
  expect(await amounts(page, 'Beans')).toEqual([44])
})

test('duplicate keeps the change that was typed, delete takes the offer along, an error is seen first', async ({ page }) => {
  await start(page, 'dupdel')
  await eat(page, 'Rice cooked', 1000)
  await page.goto('/')
  await row(page, 'Rice cooked').click()
  await amountOf(page).fill('100')
  await dialog(page).getByRole('button', { name: 'Duplicate' }).click()
  await expect.poll(() => amounts(page, 'Rice cooked')).toEqual([1000, 1000])
  await keepOf(page).click({ timeout: 9000 })
  await expect(amountOf(page)).toHaveValue('100')
  await slow(page, '**/api/v1/diary/entries/**', 'PATCH', 500, 800)
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await esc(page)
  await expect(page.locator('.toast.bad')).toBeVisible()
  await expect(keepOf(page)).toBeVisible({ timeout: 6000 })
  await page.unroute('**/api/v1/diary/entries/**')
  await keepOf(page).click()
  await dialog(page).getByRole('button', { name: 'Delete' }).click()
  await expect.poll(() => amounts(page, 'Rice cooked')).toEqual([1000])
  await page.waitForTimeout(6000)
  await expect(keepOf(page)).toHaveCount(0)
})

test('a supplement plan: a slow save leaves the next product open, a failed one offers itself again', async ({ page }) => {
  await start(page, 'plan')
  const ids: string[] = []
  for (const name of ['Alpha', 'Beta']) {
    const { supplement } = await (await page.request.post('/api/v1/supplements', { data: { name, category: 'mineral', form: 'capsule', servingQuantity: 1, servingUnit: 'capsule', ingredients: [{ name: 'Zinc', amount: 5, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'zinc' }] } })).json()
    await page.request.post('/api/v1/stack', { data: { supplementId: supplement.id } })
    ids.push(supplement.id)
  }
  const planned = async () => (await (await page.request.get(`/api/v1/stack?date=${day()}`)).json()).items.map((i: { supplement: { name: string }; schedule: { servings: number } | null }) => `${i.supplement.name} ${i.schedule?.servings ?? 1}`).sort()
  const open = async (i: number) => {
    await page.locator('.lrow.tap').filter({ hasText: ['Alpha', 'Beta'][i] }).first().click()
    await expect(dialog(page)).toBeVisible()
  }
  const servings = dialog(page).getByRole('textbox', { name: 'Servings per dose' })
  const save = dialog(page).getByRole('button', { name: /^Save/ })
  await page.goto('/supplements')
  await slow(page, '**/api/v1/stack/**', 'PATCH', undefined, 2000)
  await open(0)
  await servings.fill('2')
  await save.click()
  await esc(page)
  await open(1)
  await servings.fill('5')
  await expect.poll(planned, { timeout: 8000 }).toContain('Alpha 2')
  await page.waitForTimeout(500)
  await expect(servings).toHaveValue('5')
  await page.unroute('**/api/v1/stack/**')
  await slow(page, '**/api/v1/stack/**', 'PATCH', 500, 800)
  await save.click()
  await esc(page)
  const offer = page.locator('.toast', { hasText: 'Beta · Not saved yet' })
  await expect(offer).toBeVisible({ timeout: 8000 })
  // the save on the message fails as well: offered once more
  await offer.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast.bad')).toBeVisible()
  await expect(offer).toBeVisible({ timeout: 8000 })
  await page.unroute('**/api/v1/stack/**')
  // a look at the other one does not take it away
  await open(0)
  await esc(page)
  await offer.getByRole('button', { name: 'Save' }).click()
  await expect.poll(planned).toEqual(['Alpha 2', 'Beta 5'])
})
