// 0.4.1: a copied day can be taken back, and an odd answer never takes the whole screen down.
import { expect, test, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const day = (n: number) => iso(new Date(Date.now() + n * 86400_000))
let page: Page

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `odd-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Odd' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  for (const name of ['Porridge', 'Soup']) await page.request.post('/api/v1/diary/entries', { data: { date: day(-1), mealSlot: 'lunch', custom: { name, nutrients: { energy: 400 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await page.request.post('/api/v1/diary/entries', { data: { date: day(0), mealSlot: 'drinks', custom: { name: 'Drunk today', nutrients: { energy: 300 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
})
test.afterAll(async () => page.close())

const names = async () => {
  const d = (await (await page.request.get(`/api/v1/diary/${day(0)}`)).json()) as { meals: { entries: { name: string }[] }[]; drinks: { entries: { name: string }[] } }
  return [...d.meals, d.drinks].flatMap((m) => m.entries.map((e) => e.name)).sort()
}

test('repeat yesterday from the + menu, then undo: only the copies go', async () => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Track', exact: true }).click()
  // a meal with nothing the day before, whatever the clock says: lunch would offer its own copy
  await page.getByRole('dialog').getByLabel('Meal').selectOption('dinner')
  await page.getByRole('dialog').getByRole('button', { name: /Repeat yesterday/ }).click()
  await expect.poll(names).toEqual(['Drunk today', 'Porridge', 'Soup'])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(names).toEqual(['Drunk today'])
})

for (const [what, status, body] of [
  ['an OK without results', 200, '{}'],
  ['an OK that is a page', 200, '<html>Sign in</html>'],
  ['an error with a number as its status', 403, '{"status":403,"error":"Forbidden"}'],
] as const)
  test(`Open Food Facts search survives ${what}`, async () => {
    await page.route('**/api/v1/foods/external-search', (r) => r.fulfill({ status, contentType: 'application/json', body }))
    await page.goto(`/add?date=${day(0)}&meal=lunch`)
    await page.getByRole('searchbox').first().fill('zzpizza')
    await page.getByRole('button', { name: /Search Open Food Facts|Search everywhere/ }).click()
    await expect(page.locator('.banner[role=alert]')).toBeVisible()
    await expect(page.getByText('This screen did not load')).toHaveCount(0)
    await page.unroute('**/api/v1/foods/external-search')
  })
