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
  await expect(sheet.getByRole('button', { name: /Repeat yesterday|Same as yesterday/ })).toBeVisible()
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

test('repeat yesterday: a double tap, and a second try without a connection, copy it once', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `twice-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Twice' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  await page.request.post('/api/v1/diary/entries', { data: { date: day(-1), mealSlot: 'breakfast', custom: { name: 'Oats', nutrients: { energy: 300 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  const breakfast = async () => {
    const d = (await (await page.request.get(`/api/v1/diary/${day(0)}`)).json()) as { meals: { entries: { id: string }[] }[] }
    return d.meals.flatMap((m) => m.entries.map((e) => e.id))
  }
  const sheet = page.getByRole('dialog')
  const open = () => page.getByRole('button', { name: 'Track', exact: true }).click()
  const repeat = sheet.getByRole('button', { name: /Repeat yesterday|Same as yesterday/ })

  await page.goto('/')
  await open()
  await repeat.dblclick()
  await expect.poll(async () => (await breakfast()).length).toBe(1)
  await page.waitForTimeout(800)
  expect(await breakfast()).toHaveLength(1)

  for (const id of await breakfast()) await page.request.delete(`/api/v1/diary/entries/${id}`)
  await page.goto('/')
  await open()
  await expect(repeat).toBeVisible()
  await page.context().setOffline(true)
  await repeat.click()
  await expect(sheet).toHaveCount(0)
  await open()
  await expect(sheet.getByText('Drinks').first()).toBeVisible()
  await expect(repeat).toHaveCount(0)
  await page.context().setOffline(false)
  await expect.poll(async () => (await breakfast()).length, { timeout: 20_000 }).toBe(1)
})

test('one meal as it was yesterday, also when the day has food already', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `onemeal-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Meal' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const log = (date: string, mealSlot: string, name: string, energy: number) => page.request.post('/api/v1/diary/entries', { data: { date, mealSlot, custom: { name, nutrients: { energy } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  await log(day(-1), 'breakfast', 'Porridge', 300)
  await log(day(-1), 'lunch', 'Dal', 420)
  await log(day(-1), 'lunch', 'Rice', 180)
  await log(day(0), 'breakfast', 'Toast', 150)
  const names = async () => ((await (await page.request.get(`/api/v1/diary/${day(0)}`)).json()) as { meals: { id: string; entries: { name: string }[] }[] }).meals.flatMap((m) => m.entries.map((e) => `${m.id} ${e.name}`)).sort()
  await page.goto('/')
  await page.getByRole('button', { name: 'Track', exact: true }).click()
  const sheet = page.getByRole('dialog')
  const same = sheet.getByRole('button', { name: /Same as yesterday/ })
  await sheet.getByLabel('Meal').selectOption('breakfast')
  await expect(sheet.getByText('Drinks')).toBeVisible()
  await expect(same).toHaveCount(0)
  await sheet.getByLabel('Meal').selectOption('lunch')
  await expect(same).toContainText('Dal, Rice · Lunch')
  await expect(same).toContainText('600')
  await same.click()
  await expect.poll(names).toEqual(['breakfast Toast', 'lunch Dal', 'lunch Rice'])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(names).toEqual(['breakfast Toast'])
})

test('a slow copy is not offered a second time, by its meal or with the whole day', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `slowcopy-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Slow' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  for (const [mealSlot, name] of [['breakfast', 'Porridge'], ['lunch', 'Dal']]) await page.request.post('/api/v1/diary/entries', { data: { date: day(-1), mealSlot, custom: { name, nutrients: { energy: 300 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  const names = async () => ((await (await page.request.get(`/api/v1/diary/${day(0)}`)).json()) as { meals: { entries: { name: string }[] }[] }).meals.flatMap((m) => m.entries.map((e) => e.name))
  await page.goto('/')
  const open = () => page.getByRole('button', { name: 'Track', exact: true }).click()
  const sheet = page.getByRole('dialog')
  const again = sheet.getByRole('button', { name: /Repeat yesterday|Same as yesterday/ })
  await open()
  await sheet.getByLabel('Meal').selectOption('lunch')
  await expect(again).toContainText('Dal')
  // the copy takes its time, and so does the day after it
  await page.route('**/api/v1/diary/copy', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue() })
  await page.route(`**/api/v1/diary/${day(0)}`, async (r) => { await new Promise((x) => setTimeout(x, 2500)); await r.continue() })
  await again.click()
  await sheet.getByLabel('Meal').selectOption('snacks')
  // now, not some time later: the sheet closes by itself once the copy is there
  await page.waitForTimeout(400)
  expect([await sheet.count(), await again.count()]).toEqual([1, 0])
  await expect(sheet).toHaveCount(0) // copied: the sheet closes
  await open()
  await sheet.getByLabel('Meal').selectOption('lunch')
  await page.waitForTimeout(400)
  expect([await sheet.count(), await again.count()]).toEqual([1, 0])
  await sheet.getByLabel('Meal').selectOption('breakfast')
  await expect(again).toContainText('Porridge')
  await again.click()
  await expect.poll(names).toEqual(['Porridge', 'Dal'])
  await page.waitForTimeout(3000)
  expect(await names()).toEqual(['Porridge', 'Dal'])
})

test('an offer goes with the tap, comes back when refused, and an unclear answer never doubles the meal', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `offer-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Offer' } })).ok()).toBe(true)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  await page.request.post('/api/v1/diary/entries', { data: { date: day(-1), mealSlot: 'lunch', custom: { name: 'Dal', nutrients: { energy: 300 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
  const names = async () => ((await (await page.request.get(`/api/v1/diary/${day(0)}`)).json()) as { meals: { entries: { name: string }[] }[] }).meals.flatMap((m) => m.entries.map((e) => e.name))
  await page.goto('/')
  const offer = page.locator('section[aria-label="Lunch"]').getByRole('button', { name: /Same as yesterday/ })
  let answer: 'refuse' | 'break' = 'refuse'
  await page.route('**/api/v1/diary/copy', async (r) => {
    await new Promise((x) => setTimeout(x, 1500))
    if (answer === 'refuse') return r.fulfill({ status: 400, json: { error: { code: 'invalid', message: 'No' } } })
    await r.fetch() // saved, and then the answer gets lost in between
    return r.fulfill({ status: 504, body: 'Gateway Timeout' })
  })
  await offer.click()
  await page.waitForTimeout(400)
  expect(await offer.count()).toBe(0)
  await expect(offer).toBeVisible()
  expect(await names()).toEqual([])
  answer = 'break'
  await page.waitForTimeout(700) // a tap right after the last one counts as a double tap
  await offer.click()
  await expect.poll(names).toEqual(['Dal'])
  await expect(offer).toHaveCount(0)
  await page.waitForTimeout(2000)
  expect(await offer.count()).toBe(0)
  expect(await names()).toEqual(['Dal'])
})

test('a planned meal is not overrun by the whole day before, and copying to days goes on where it stopped', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `plancopy-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Plan' } })).ok()).toBe(true)
  const log = async (date: string, mealSlot: string, name: string) => (await (await page.request.post('/api/v1/diary/entries', { data: { date, mealSlot, custom: { name, nutrients: { energy: 300 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })).json()).entry.id as string
  await log(day(-1), 'breakfast', 'Porridge')
  const dal = await log(day(-1), 'lunch', 'Dal')
  const saved = (await (await page.request.post('/api/v1/saved-meals', { data: { name: 'Dal bowl', entryIds: [dal] } })).json()).meal.id
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true, mealPlan: [{ id: 'p1', mealId: saved, slot: 'lunch', days: [0, 1, 2, 3, 4, 5, 6] }] } } })
  await page.goto('/')
  await page.getByRole('button', { name: 'Track', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByLabel('Meal').selectOption('breakfast')
  const again = sheet.getByRole('button', { name: /Repeat yesterday|Same as yesterday/ })
  await expect(again).toContainText('Porridge')
  await sheet.getByLabel('Meal').selectOption('lunch')
  await expect(sheet.getByRole('button', { name: /Dal bowl/ })).toBeVisible()
  await expect(again).toHaveCount(0)
  // the whole day before would bring its lunch too, on top of the planned one
  await sheet.getByLabel('Meal').selectOption('dinner')
  await page.waitForTimeout(500)
  expect(await again.count()).toBe(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Repeat yesterday' })).toHaveCount(0)

  await log(day(0), 'breakfast', 'Toast')
  await page.goto('/')
  await page.locator('section[aria-label="Breakfast"]').getByRole('button', { name: /more|options/i }).first().click()
  const chips = sheet.locator('.chips').filter({ has: page.locator('button[aria-pressed]') }).first().locator('button')
  await chips.nth(0).click()
  await chips.nth(1).click()
  let calls = 0
  await page.route('**/api/v1/diary/copy', async (r) => {
    if (++calls !== 2) return r.continue()
    await r.fetch() // saved, but the answer gets lost
    return r.fulfill({ status: 502, body: 'Bad Gateway' })
  })
  const go = sheet.getByRole('button', { name: /^Copy to \d/ })
  await go.click()
  await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'false')
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true')
  await go.click()
  await expect(sheet).toHaveCount(0)
  const count = async (n: number) => ((await (await page.request.get(`/api/v1/diary/${day(n)}`)).json()) as { meals: { entries: unknown[] }[] }).meals.reduce((a, m) => a + m.entries.length, 0)
  expect([await count(1), await count(2)]).toEqual([1, 1])
})
