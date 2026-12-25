// Small things from a day of real use, 25 December: nothing typed is lost, a tap by accident goes away again,
// yesterday stays yesterday, and Foods, the calendar and the shopping list are where one looks for them.
import { expect, test, type Page } from '@playwright/test'

const day = (n = 0) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv')

async function start(page: Page, name: string) {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: name } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
}
const intakes = async (page: Page, d: string) => (await (await page.request.get(`/api/v1/intakes?from=${d}&to=${d}`)).json()).items as { scheduledTime: string | null }[]

test('a new supplement keeps its amount, and the time that was typed', async ({ page }) => {
  await start(page, 'supp')
  await page.goto('/supplements/new')
  await page.getByLabel('Name', { exact: true }).fill('Mag Night')
  await page.getByRole('textbox', { name: 'Amount' }).fill('200')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('One amount has no ingredient yet')).toBeVisible()
  await page.getByLabel('Nutrient', { exact: true }).selectOption('magnesium')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Mag Night' })
  // how to put it into the stack is open; the time counts without a tap on the small +
  await sheet.getByLabel('Times').fill('07:30')
  await sheet.getByRole('button', { name: 'Add to stack' }).click()
  await expect(page.getByText('Due today')).toBeVisible()
  const item = (await (await page.request.get(`/api/v1/stack?date=${day()}`)).json()).items[0]
  expect(item.schedule.times).toEqual(['07:30'])
  expect(item.supplement.ingredients).toMatchObject([{ name: 'Magnesium', amount: 200, nutrientCode: 'magnesium' }])

  // taken by accident: one tap back
  await page.getByRole('button', { name: 'Take', exact: true }).first().click()
  await expect.poll(async () => (await intakes(page, day())).length).toBe(1)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => (await intakes(page, day())).length).toBe(0)

  // caught up on yesterday: from Yesterday's card, for yesterday, with the planned time
  await page.goto(`/?date=${day(-1)}`)
  await page.locator('[data-tour="today-supps"]').getByRole('link', { name: 'More' }).click()
  await expect(page).toHaveURL(new RegExp(`/supplements\\?date=${day(-1)}`))
  await expect(page.getByText('Due', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Take', exact: true }).first().click()
  await expect(page.locator('.lrow', { hasText: 'Mag Night' }).filter({ hasText: /07:30 · 1 capsule/ }).first()).toBeVisible()
  expect(await intakes(page, day())).toHaveLength(0)
  expect(await intakes(page, day(-1))).toMatchObject([{ scheduledTime: '07:30' }])
})

test('a recipe left without saving comes back with one tap, and Foods keeps its tab', async ({ page }) => {
  await start(page, 'draft')
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Zebra lentils', basisUnit: 'g', nutrients: { energy: 120 } } })).json()).food.id as string
  await page.request.post('/api/v1/recipes', { data: { name: 'Stew', servings: 2, ingredients: [{ foodId: food, amount: 200, unit: 'g' }] } })
  await page.goto('/foods')
  await page.getByRole('radio', { name: 'Recipes' }).click()
  await page.getByRole('link', { name: 'Edit' }).click()
  await page.locator('#r-name').fill('Stew for two days')
  await page.locator('.sect-b').getByLabel('Amount').fill('350')
  await page.locator('[data-back]').click()
  await expect(page.getByText('Stew', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page.locator('#r-name')).toHaveValue('Stew for two days')
  await expect(page.locator('.sect-b').getByLabel('Amount')).toHaveValue('350')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Stew for two days')).toBeVisible()
  await expect(page.getByText('Not saved yet')).toHaveCount(0)
  // unchanged: nothing is asked, and it starts from what is saved
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.locator('#r-name')).toHaveValue('Stew for two days')
  await page.locator('[data-back]').click()
  await expect(page.getByText('Stew for two days')).toBeVisible()
  await expect(page.getByText('Not saved yet')).toHaveCount(0)
})

test('days that are planned: the calendar goes there, Today leads to the shopping list, Copy leaves out what is ticked', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page, 'plan')
  const make = async (name: string) => (await (await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy: 120 } } })).json()).food.id as string
  for (const name of ['Zebra lentils', 'Yak cheese']) await page.request.post('/api/v1/diary/entries', { data: { date: day(1), mealSlot: 'lunch', foodId: await make(name), amount: 100, unit: 'g' } })
  await page.goto('/')
  await expect(page.locator('section[aria-label="Lunch"]')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Shopping list' })).toHaveCount(0)
  await page.goto(`/?date=${day(1)}`)
  await expect(page.getByText('Zebra lentils')).toBeVisible()
  await page.goto('/')
  await page.getByRole('link', { name: 'Shopping list' }).click()
  await page.getByRole('button', { name: /Yak cheese/ }).click()
  await page.getByRole('button', { name: 'Copy' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('- Zebra lentils: 100 g')
  // a week further than today, not two
  await page.goto('/calendar?view=week')
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  await expect(next).toBeDisabled()
})

test('an unsaved recipe: back on the same page, and left while it is being saved', async ({ page }) => {
  await start(page, 'draft2')
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Zebra lentils', basisUnit: 'g', nutrients: { energy: 120 } } })).json()).food.id as string
  const id = (await (await page.request.post('/api/v1/recipes', { data: { name: 'Stew', servings: 2, ingredients: [{ foodId: food, amount: 200, unit: 'g' }] } })).json()).recipe.id as string
  await page.goto('/foods')
  await page.getByRole('radio', { name: 'Recipes' }).click()
  const edit = page.getByRole('link', { name: 'Edit' })
  const name = page.locator('#r-name')
  await edit.click()
  await name.fill('Edit one')
  await page.locator('[data-back]').click()
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeVisible()
  // the same recipe opened by hand, with the message still there
  await edit.click()
  await expect(name).toHaveValue('Stew')
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(name).toHaveValue('Edit one')
  // Save, and gone before the answer: it is saved, and nothing says otherwise
  await page.route(`**/api/v1/recipes/${id}`, async (r) => { if (r.request().method() === 'PUT') await new Promise((f) => setTimeout(f, 1500)); await r.continue() })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.locator('[data-back]').click()
  await expect(page.getByText('Edit one')).toBeVisible()
  await expect(page.getByText('Not saved yet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/foods/)
  await edit.click()
  await expect(name).toHaveValue('Edit one')
})

test('a supplement of the stack opened by its address keeps its plan', async ({ page }) => {
  await start(page, 'stacked')
  const supplementId = (await (await page.request.post('/api/v1/supplements', { data: { name: 'Mag Night', category: 'other', form: 'capsule', servingQuantity: 1, servingUnit: 'capsule', ingredients: [] } })).json()).supplement.id as string
  await page.request.post('/api/v1/stack', { data: { supplementId, schedule: { times: ['07:30', '21:00'], days: [], servings: 2 }, favourite: true } })
  await page.goto(`/supplements?product=${supplementId}`)
  const sheet = page.getByRole('dialog', { name: 'Mag Night' })
  await expect(sheet.getByRole('button', { name: '07:30 ×' })).toBeVisible()
  await expect(sheet.getByText('Add to stack')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(sheet).toHaveCount(0)
  const item = (await (await page.request.get(`/api/v1/stack?date=${day()}`)).json()).items[0]
  expect(item).toMatchObject({ favourite: true, schedule: { times: ['07:30', '21:00'], servings: 2 } })
})

test('a weigh-in is corrected by a tap: the number, or the day', async ({ page }) => {
  await start(page, 'scale')
  for (const [n, kg] of [[-3, 80], [-1, 97]] as const) expect((await page.request.post('/api/v1/body-weights', { data: { date: day(n), weightKg: kg } })).ok()).toBe(true)
  const list = async () => ((await (await page.request.get(`/api/v1/body-weights?from=${day(-9)}&to=${day()}`)).json()).items as { date: string; weightKg: number }[]).map((x) => [x.date, x.weightKg])
  await page.goto('/stats')
  await page.getByRole('button', { name: 'All weigh-ins' }).click()
  await page.getByRole('button', { name: /^97/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Log weight' })
  await sheet.getByRole('textbox', { name: 'Body weight' }).fill('79')
  await sheet.locator('input[type=date]').fill(day(-2))
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toHaveCount(0)
  expect(await list()).toEqual([[day(-3), 80], [day(-2), 79]])
})
