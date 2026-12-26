// Small things of every day: saved meals show their foods, "Eat again" knows the meal, what was just
// deleted is not offered again, moving an entry can be undone, own foods say so.
import { expect, test, type Page } from '@playwright/test'

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString('sv')
const post = async (page: Page, path: string, data: unknown) => (await page.request.post(path, { data })).json()
async function account(page: Page, name: string) {
  await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Daily' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true, seenNews: '2026-12-22' } } })
  await page.addInitScript(() => localStorage.setItem('on-tour', JSON.stringify({ done: true })))
}
const food = async (page: Page, name: string, servings: unknown[] = []) =>
  (await post(page, '/api/v1/foods', { name, basisUnit: 'g', nutrients: { energy: 200, protein: 10, carbohydrate: 20, fat: 5 }, servings })).food as { id: string; servings: { id: string }[] }
const log = async (page: Page, foodId: string, mealSlot: string, date: string, amount = 100, unit = 'g') =>
  (await post(page, '/api/v1/diary/entries', { date, mealSlot, foodId, amount, unit, sourceKind: 'search' })).entry as { id: string }

test('a saved meal shows its foods and logs from there', async ({ page }) => {
  await account(page, 'daily-meal')
  const egg = await food(page, 'Daily egg', [{ label: '1 egg', quantity: 50.3, unit: 'g' }])
  const e = await log(page, egg.id, 'breakfast', iso(3), 2, `serving:${egg.servings[0].id}`)
  await post(page, '/api/v1/saved-meals', { name: 'Daily breakfast', entryIds: [e.id] })
  await page.goto('/add?meal=breakfast')
  await page.getByRole('radio', { name: 'Meals' }).click()
  await page.locator('.lrow-quick button.lrow', { hasText: 'Daily breakfast' }).click()
  const sheet = page.getByRole('dialog', { name: 'Daily breakfast' })
  await expect(sheet.getByText('2 × egg (101 g)')).toBeVisible()
  await sheet.getByRole('button', { name: 'Edit meal' }).click()
  await expect(page.getByRole('dialog').locator('#sm-name')).toHaveValue('Daily breakfast')
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await page.locator('.lrow-quick button.lrow', { hasText: 'Daily breakfast' }).click()
  await sheet.getByRole('button', { name: 'Log to Breakfast' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.swrow', { hasText: 'Daily egg' })).toBeVisible()
})

test('"Eat again" starts with this meal, and today comes last', async ({ page }) => {
  await account(page, 'daily-again')
  const [toast, stew] = [await food(page, 'Daily toast'), await food(page, 'Daily stew')]
  await log(page, toast.id, 'breakfast', iso(2))
  await log(page, stew.id, 'dinner', iso(1))
  await page.clock.install({ time: new Date(Date.now() + 86_400_000) })
  await page.goto('/')
  await page.locator('.tab-add').click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('breakfast')
  await expect(sheet.locator('.lrow-quick').first()).toContainText('Daily toast')
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('dinner')
  await expect(sheet.locator('.lrow-quick').first()).toContainText('Daily stew')
})

test('a food of one\'s own says so', async ({ page }) => {
  await account(page, 'daily-own')
  await food(page, 'Daily granola')
  await page.goto('/add')
  await page.getByPlaceholder('Search foods and brands').fill('Daily granola')
  await page.locator('button.lrow', { hasText: 'Daily granola' }).first().click()
  await expect(page.getByRole('dialog').getByText(/^Your own food/)).toBeVisible()
})

test('moving an entry says where it went and can be undone; a deleted food is not offered again', async ({ page }) => {
  await account(page, 'daily-move')
  const [bread, jam] = [await food(page, 'Daily bread'), await food(page, 'Daily jam')]
  for (const d of [4, 3, 2]) for (const f of [bread, jam]) await log(page, f.id, 'breakfast', iso(d))
  await log(page, bread.id, 'breakfast', iso(0))
  await log(page, jam.id, 'breakfast', iso(0))
  await page.goto('/')
  const at = (meal: string) => page.locator(`section[aria-label="${meal}"]`)
  await at('Breakfast').locator('.swrow button.lrow', { hasText: 'Daily bread' }).click()
  const sheet = page.getByRole('dialog')
  // an entry does not know who made its food, so it does not claim it is the community's
  await expect(sheet.getByText('Community')).toHaveCount(0)
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('dinner')
  await sheet.getByRole('button', { name: /^Save ·/ }).click()
  const toast = page.locator('.toast')
  await expect(toast).toContainText('Daily bread is in Dinner now')
  await expect(at('Dinner').locator('.swrow', { hasText: 'Daily bread' })).toBeVisible()
  await toast.getByRole('button', { name: 'Undo' }).click()
  await expect(at('Breakfast').locator('.swrow', { hasText: 'Daily bread' })).toBeVisible()
  await at('Breakfast').locator('.swrow button.lrow', { hasText: 'Daily jam' }).click()
  const answer = page.waitForResponse((r) => r.url().includes('/companions') && r.ok())
  await sheet.getByRole('button', { name: 'Delete' }).click()
  await expect(toast).toContainText('Daily jam deleted')
  // the server does suggest it; the page knows better
  expect(await (await answer).text()).toContain('Daily jam')
  await expect(page.locator('.meal-again', { hasText: 'Daily jam' })).toHaveCount(0)
})

test('undo of a move takes back all of it: the day, the meal and the amount', async ({ page }) => {
  await account(page, 'daily-undo')
  const bread = await food(page, 'Daily bread')
  await log(page, bread.id, 'breakfast', iso(0), 100)
  await page.goto('/')
  await page.locator('.swrow button.lrow', { hasText: 'Daily bread' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('dinner')
  await sheet.getByRole('textbox', { name: 'Amount' }).fill('250')
  await sheet.locator('input[type=date]').fill(iso(1))
  await sheet.getByRole('button', { name: /^Save ·/ }).click()
  await expect(page.locator('.toast')).toContainText('Daily bread is in Dinner now · Yesterday')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('section[aria-label="Breakfast"] .swrow', { hasText: 'Daily bread' })).toContainText('100 g')
  // the screen is ahead of the server
  await expect.poll(async () => (await (await page.request.get(`/api/v1/diary/${iso(1)}`)).json()).meals.flatMap((m: { entries: unknown[] }) => m.entries)).toEqual([])
})

test('a recipe comes first at its meal too, and an empty day is one quiet list', async ({ page }) => {
  await account(page, 'daily-recipe')
  const oats = await food(page, 'Daily oats')
  await page.goto('/')
  await expect(page.locator('.meal-bare')).toHaveCount(4)
  const { recipe } = await post(page, '/api/v1/recipes', { name: 'Daily porridge', servings: 2, ingredients: [{ foodId: oats.id, amount: 100, unit: 'g' }] })
  await post(page, '/api/v1/diary/entries', { date: iso(2), mealSlot: 'breakfast', recipeId: recipe.id, amount: 1, unit: 'serving:portion', sourceKind: 'recipe' })
  await log(page, oats.id, 'dinner', iso(1))
  await page.clock.install({ time: new Date(Date.now() + 86_400_000) })
  await page.goto('/')
  await page.locator('.tab-add').click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('breakfast')
  await expect(sheet.locator('.lrow-quick').first()).toContainText('Daily porridge')
  // and + logs it to the meal chosen now
  await sheet.getByRole('combobox', { name: 'Meal' }).selectOption('lunch')
  await sheet.locator('.lrow-quick', { hasText: 'Daily porridge' }).locator('.quick-add').click()
  await expect(page.locator('.toast')).toContainText('Daily porridge')
  const days = await Promise.all([iso(0), iso(-1)].map(async (d) => (await page.request.get(`/api/v1/diary/${d}`)).json()))
  expect(days.flatMap((d) => d.meals.filter((m: { entries: unknown[] }) => m.entries.length).map((m: { id: string }) => m.id))).toEqual(['lunch'])
})

test('light: the chosen tab is white, also when the phone decides', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await account(page, 'daily-light')
  await page.goto('/add')
  await expect(page.locator('.seg > button.on').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('.seg > button.on').first()).toHaveCSS('background-color', 'rgb(99, 99, 102)')
})

test('the tip about swiping never pushes the day down while it loads', async ({ page }) => {
  await account(page, 'daily-tip')
  const f = await food(page, 'Daily rice')
  const tip = page.locator('.tip', { hasText: 'Swipe the overview' })
  await page.goto('/')
  await expect(page.getByText('Nothing logged yet')).toBeVisible()
  await expect(tip).toHaveCount(0)
  await log(page, f.id, 'lunch', iso(0))
  await page.goto('/')
  await expect(page.locator('.swrow', { hasText: 'Daily rice' })).toBeVisible()
  await expect(tip).toHaveCount(0)
  await page.goto('/')
  await expect(tip).toBeVisible()
})
