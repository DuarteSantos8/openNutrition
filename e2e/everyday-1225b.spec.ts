// The second look at a day of real use, 25 December: quick taps, a form left by accident, no connection,
// and numbers that say the same everywhere.
import { expect, test, type Page } from '@playwright/test'

const day = (n = 0) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv')

async function start(page: Page, name: string) {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: name } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
}
const settings = async (page: Page) => (await (await page.request.get('/api/v1/me')).json()).user.settings
const eat = async (page: Page, d: string, name: string, energy: number, mealSlot = 'breakfast') =>
  expect((await page.request.post('/api/v1/diary/entries', { data: { date: d, mealSlot, custom: { name, nutrients: { energy } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })).status()).toBe(201)

test('quick taps in Daily targets all count on a slow connection, and typing 250 raises no error', async ({ page }) => {
  await start(page, 'taps')
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: day(-9), targets: { energy: 2200 } } })
  await page.request.patch('/api/v1/me', { data: { settings: { dayTargets: { enabled: true, source: 'weekdays', weekdays: [1, 2, 3, 4, 5], extraKcal: 300 } } } })
  await page.route('**/api/v1/me', async (r) => {
    if (r.request().method() === 'PATCH') await new Promise((ok) => setTimeout(ok, 500))
    await r.continue()
  })
  await page.goto('/settings/targets')
  // the week really is higher: a rest day gives back a quarter at most
  await expect(page.getByText('−550 kcal on rest days')).toBeVisible()
  await expect(page.getByText('400 kcal higher')).toBeVisible()
  // and nobody has to add it up
  const row = (name: string) => page.locator('.lrow').filter({ has: page.getByText(name, { exact: true }) })
  await expect(row('Training day')).toContainText('2,500 kcal')
  await expect(row('Rest day')).toContainText('1,650 kcal')
  const plus = page.getByRole('button', { name: '+ Extra on training days' })
  const field = page.getByRole('textbox', { name: 'Extra on training days' })
  for (let i = 0; i < 4; i++) await plus.click()
  await expect(field).toHaveValue('500')
  await page.getByRole('button', { name: 'Sat', exact: true }).click()
  await page.getByRole('button', { name: 'Mon', exact: true }).click()
  await expect.poll(async () => (await settings(page)).dayTargets).toMatchObject({ extraKcal: 500, weekdays: [2, 3, 4, 5, 6] })
  await field.click()
  await field.pressSequentially('250', { delay: 60 })
  await expect.poll(async () => (await settings(page)).dayTargets.extraKcal).toBe(250)
  await expect(page.getByText('Something in the input is not right.')).toHaveCount(0)
  await expect(field).toHaveValue('250')
  // emptied and left: the saved number is back, nothing is stored
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
  await expect(field).toHaveValue('')
  await field.blur()
  await expect(field).toHaveValue('250')
  // typed past the limit: the limit
  await field.fill('1600')
  await field.blur()
  await expect.poll(async () => (await settings(page)).dayTargets.extraKcal).toBe(1000)
})

test('a product typed from a label comes back after Back, and a portion needs its size', async ({ page }) => {
  await start(page, 'label')
  await page.goto('/foods')
  await page.goto('/contribute')
  await page.getByLabel('Name', { exact: true }).fill('Corner Muesli')
  await page.locator('#c-energy').fill('380')
  await page.locator('#c-sl').fill('1 bowl')
  await page.getByRole('link', { name: 'Back' }).or(page.getByRole('button', { name: 'Back' })).first().click()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.locator('#c-energy')).toHaveValue('380')
  await expect(page.locator('#c-sl')).toHaveValue('1 bowl')
  await page.locator('form button.btn.primary').click()
  await expect(page.getByText('How much is "1 bowl"?')).toBeVisible()
  await page.locator('#c-ss').fill('60')
  await page.locator('form button.btn.primary').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  const { items } = await (await page.request.get('/api/v1/foods?q=corner%20muesli')).json()
  expect(items[0]).toMatchObject({ name: 'Corner Muesli', servings: [{ label: '1 bowl', quantity: 60 }] })
})

test('without a connection a goal is not called saved', async ({ page, context }) => {
  await start(page, 'offline')
  await page.goto('/settings/targets')
  await page.getByRole('button', { name: 'Add a goal' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Iron' }).click()
  const sheet = page.getByRole('dialog', { name: 'Iron' })
  await sheet.getByRole('textbox').first().fill('14')
  await context.setOffline(true)
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.toast').filter({ hasNotText: 'Saved' })).toBeVisible()
  await expect(sheet).toBeVisible()
  await context.setOffline(false)
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toHaveCount(0)
  expect(JSON.stringify(await settings(page))).toContain('iron')
})

test('a meal menu starts fresh for each meal, and saving and planning a meal keeps one copy', async ({ page }) => {
  await start(page, 'menu')
  await eat(page, day(), 'Porridge', 400)
  await eat(page, day(), 'Soup', 300, 'lunch')
  await page.goto('/')
  const menu = (meal: string) => page.locator('[data-tour="meal-more"]').nth(meal === 'Lunch' ? 1 : 0)
  await menu('Breakfast').click()
  await page.locator('#meal-name').fill('My porridge')
  await page.keyboard.press('Escape')
  await menu('Lunch').click()
  await expect(page.locator('#meal-name')).toHaveValue('')
  await page.getByRole('button', { name: 'Copy from yesterday' }).click()
  await expect(page.getByText('Nothing was logged there to copy')).toBeVisible()
  await menu('Breakfast').click()
  await page.locator('#meal-name').fill('My porridge')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await menu('Breakfast').click()
  await page.getByRole('dialog').getByRole('button', { name: /^Plan it/ }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const { items } = await (await page.request.get('/api/v1/saved-meals')).json()
  expect(items.map((m: { name: string }) => m.name)).toEqual(['My porridge'])
  await expect.poll(async () => (await settings(page)).mealPlan?.[0]?.mealId).toBe(items[0].id)
})

test('an import says which rows it could not read', async ({ page }) => {
  await start(page, 'rows')
  await page.goto('/settings/import')
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'food.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date,Meal,Food,Calories\n2026-10-01,Breakfast,Toast,200\n2026-10-01,Lunch,Rice,300\nsoon,Lunch,Pasta,300\n2026-10-02,Lunch,Stew,abc\n'),
  })
  await expect(page.getByText('2 rows could not be read and stay out')).toBeVisible()
  await expect(page.getByText(/· Breakfast$/)).toBeVisible()
})

test('a check-in is decided once, and Undo brings the targets back', async ({ page }) => {
  await start(page, 'check')
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: day(-60), targets: { energy: 2000, protein: 150, carbohydrate: 180, fat: 70 } } })
  for (let n = 35; n >= 1; n--) {
    await eat(page, day(-n), 'Food', 2000)
    if (n % 2) await page.request.post('/api/v1/body-weights', { data: { date: day(-n), weightKg: 90 - (35 - n) * 0.1 } })
  }
  const energy = async () => (await (await page.request.get(`/api/v1/me/targets?date=${day()}`)).json()).current.energy
  await page.goto('/checkin')
  await page.getByRole('button', { name: 'Use these targets' }).click()
  await expect(page.getByText(/^Checked in for this week/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Skip this week' })).toHaveCount(0)
  expect(await energy()).toBeGreaterThan(2000)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Use these targets' })).toBeVisible()
  expect(await energy()).toBe(2000)
})

test('a dose that was logged is corrected by a tap, and a changed plan is not lost on closing', async ({ page }) => {
  await start(page, 'dose')
  const { supplement } = await (await page.request.post('/api/v1/supplements', { data: { name: 'Mag Fix', category: 'mineral', form: 'capsule', servingQuantity: 1, servingUnit: 'capsule', ingredients: [{ name: 'Magnesium', amount: 100, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'magnesium' }] } })).json()
  await page.request.post('/api/v1/stack', { data: { supplementId: supplement.id } })
  await page.request.post('/api/v1/intakes', { data: { supplementId: supplement.id, servings: 1, date: day() } })
  const taken = async () => (await (await page.request.get(`/api/v1/intakes?from=${day(-3)}&to=${day()}`)).json()).items as { date: string; servings: number; takenAt: string; nutrients: Record<string, number> }[]
  await page.goto('/supplements')
  await page.locator('.lrow.tap').filter({ hasText: 'Mag Fix' }).last().click()
  const sheet = page.getByRole('dialog', { name: 'Mag Fix' })
  await sheet.getByRole('textbox', { name: 'Amount' }).fill('2')
  await sheet.locator('input[type=date]').fill(day(-1))
  await sheet.getByLabel('Taken at').fill('07:15')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toHaveCount(0)
  const [d, ...more] = await taken()
  expect(more).toEqual([])
  expect(d).toMatchObject({ date: day(-1), servings: 2, nutrients: { magnesium: 200 } })
  expect(new Date(d.takenAt).toTimeString().slice(0, 5)).toBe('07:15')

  // two per dose, closed without Save: one tap on the message still saves it
  await page.locator('.lrow.tap').filter({ hasText: 'Mag Fix' }).first().click()
  await sheet.getByRole('button', { name: '+ Servings per dose' }).click()
  await page.keyboard.press('Escape')
  await page.locator('.toast').getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await (await page.request.get(`/api/v1/stack?date=${day()}`)).json()).items[0].schedule?.servings).toBe(2)
})

test('seven training days: the settings say that every day is the same', async ({ page }) => {
  await start(page, 'seven')
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: day(-9), targets: { energy: 2000 } } })
  await page.request.patch('/api/v1/me', { data: { settings: { dayTargets: { enabled: true, source: 'weekdays', weekdays: [0, 1, 2, 3, 4, 5, 6], extraKcal: 300 } } } })
  await page.goto('/settings/targets')
  await expect(page.getByText('With 7 training days a week, every day has the same targets.')).toBeVisible()
  await expect(page.getByText('The week adds up to the same')).toHaveCount(0)
})
