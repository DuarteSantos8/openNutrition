// Finding own recipes and saved meals: in the food search, by tag and by name in their lists,
// and offline. Plus renaming a saved meal and the tags field of the recipe editor.
import { expect, test, type Page } from '@playwright/test'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function start(page: Page, name: string) {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: name } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Zebra lentils', basisUnit: 'g', nutrients: { energy: 120 } } })).json()).food.id as string
  const recipe = async (n: string, tags: string[] = []) => {
    const x = await page.request.post('/api/v1/recipes', { data: { name: n, servings: 2, tags, ingredients: [{ foodId: food, amount: 200, unit: 'g' }] } })
    expect(x.status()).toBe(201)
  }
  const meal = async (n: string, tags: string[] = []) => {
    const e = await page.request.post('/api/v1/diary/entries', { data: { date: '2026-01-05', mealSlot: 'lunch', foodId: food, amount: 100, unit: 'g' } })
    const x = await page.request.post('/api/v1/saved-meals', { data: { name: n, tags, entryIds: [(await e.json()).entry.id] } })
    expect(x.status()).toBe(201)
  }
  return { recipe, meal }
}

test('the food search finds own recipes and saved meals', async ({ page }) => {
  const { recipe, meal } = await start(page, 'finder')
  await recipe('Crème de zèbre')
  await recipe('Tuesday stew')
  await meal('Zebra lunch box')

  await page.goto(`/add?date=${today()}&meal=lunch`)
  const search = page.getByRole('searchbox').first()
  await search.fill('zebre CREME')
  await expect(page.getByRole('button', { name: /^Crème de zèbre/ })).toBeVisible()
  await search.fill('zebra')
  const own = page.getByRole('region', { name: 'Recipes · Meals' })
  await expect(own.locator('.lrow-t')).toHaveText(['Zebra lunch box', 'Tuesday stew', 'Crème de zèbre'])
  await expect(page.getByRole('region', { name: 'Search' }).getByText('Zebra lentils')).toBeVisible()
  // a recipe opens its sheet as in the Recipes list
  await own.getByRole('button', { name: /^Tuesday stew/ }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Log/ })).toBeVisible()
  await page.keyboard.press('Escape')
  // a saved meal is logged with one tap
  await own.getByRole('button', { name: /^Log Zebra lunch box: / }).click()
  await expect(page.getByText('Logged Zebra lunch box')).toBeVisible()
  await expect(page.locator('section[aria-label="Lunch"]').getByRole('button', { name: /Zebra lentils/ })).toBeVisible()

  // the Foods tab has no meal to fill: recipes only
  await page.goto('/foods')
  await page.getByRole('searchbox').first().fill('zebra')
  await expect(page.getByRole('region', { name: 'Recipes', exact: true }).locator('.lrow-t')).toHaveCount(2)
  await expect(page.getByText('Zebra lunch box')).toHaveCount(0)

  // an ingredient is still a food, never a recipe
  await page.goto('/recipes/new')
  await page.getByRole('button', { name: 'Add ingredient' }).click()
  await page.getByRole('dialog').getByRole('searchbox').fill('zebra')
  await expect(page.getByRole('dialog').getByRole('button', { name: /^Zebra lentils/ })).toBeVisible()
  await expect(page.getByRole('dialog').getByText('Tuesday stew')).toHaveCount(0)
})

test('tags filter the lists, a saved meal is renamed, and both work in the editor', async ({ page }) => {
  const { recipe, meal } = await start(page, 'tagger')
  for (let i = 1; i <= 9; i++) await recipe(`Dish ${i}`, i < 3 ? ['Quick'] : [])
  await meal('Lnch')

  await page.goto('/foods')
  await page.getByRole('radio', { name: 'Recipes' }).click()
  const rows = page.locator('.sect-b .lrow-t', { hasText: 'Dish' })
  await expect(rows).toHaveCount(9)
  const chip = page.getByRole('button', { name: 'Quick', exact: true })
  await chip.click()
  await expect(rows).toHaveCount(2)
  await chip.click()
  await page.getByRole('searchbox', { name: 'Search your recipes' }).fill('dish 7')
  await expect(rows).toHaveText(['Dish 7'])

  // the saved meal: no chips and no search field yet, then renamed and tagged
  await page.goto(`/add?date=${today()}&meal=lunch`)
  await page.getByRole('radio', { name: 'Meals' }).click()
  await expect(page.getByText('Lnch')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Filter by tag' })).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search your meals' })).toHaveCount(0)
  await page.getByRole('button', { name: /^Lnch/ }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: 'Edit meal' }).click()
  await sheet.locator('#sm-name').fill('Lunch box')
  await sheet.getByRole('button', { name: 'Quick', exact: true }).click()
  await sheet.locator('#sm-tags').fill('Meal prep') // not confirmed with Enter: Save takes it along
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Lunch box')).toBeVisible()
  await expect(page.getByRole('group', { name: 'Filter by tag' }).getByRole('button')).toHaveText(['Meal prep', 'Quick'])

  // the editor: a tag used before, a new one, and the copy keeps them
  const id = (await (await page.request.get('/api/v1/recipes')).json()).items.find((x: { name: string }) => x.name === 'Dish 9').id
  await page.goto(`/recipes/${id}`)
  await page.getByRole('button', { name: 'Meal prep', exact: true }).click()
  await page.locator('#r-tags').fill('spicy')
  await page.locator('#r-tags').press('Enter')
  await expect(page.getByRole('button', { name: 'Remove spicy' })).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get(`/api/v1/recipes/${id}`)).json()).recipe.tags).toEqual(['Meal prep', 'spicy'])
  // saved, the editor goes back by itself; a new address meanwhile would run into that
  await expect(page).toHaveURL(/\/add\?/)
  await page.goto(`/recipes/new?copy=${id}`)
  await expect(page.getByRole('button', { name: 'Remove Meal prep' })).toBeVisible()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await (await page.request.get('/api/v1/recipes')).json()).items.filter((x: { tags: string[] }) => x.tags.includes('spicy')).length).toBe(2)
})

test('offline: own recipes and meals are found, and a meal waits to be sent once', async ({ page }) => {
  const { recipe, meal } = await start(page, 'offliner')
  await recipe('Zebra soup')
  await meal('Zebra bowl')
  await page.goto('/')
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15000 }).catch(async () => {
    await page.reload()
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller)
  })
  // the lists were never opened: the worker fetched them on its own
  await expect.poll(() => page.evaluate(async () => !!(await caches.match('/api/v1/saved-meals')) && !!(await caches.match('/api/v1/recipes')) && !!(await caches.match('/add')))).toBe(true)
  await page.waitForTimeout(1500)
  await page.context().setOffline(true)
  await page.goto(`/add?date=${today()}&meal=lunch`)
  await page.getByRole('searchbox').first().fill('zebra')
  const own = page.getByRole('region', { name: 'Recipes · Meals' })
  await expect(own.locator('.lrow-t')).toHaveText(['Zebra soup', 'Zebra bowl'])
  await own.getByRole('button', { name: /^Log Zebra bowl: / }).click()
  // after a page load without a connection Chromium still says it is online, so the pill words it either way
  await expect(page.locator('.sync-pill')).toContainText(/1 (waiting|not sent yet)/)
  await expect(page.locator('section[aria-label="Lunch"]').getByText('Zebra bowl')).toBeVisible()
  await page.context().setOffline(false)
  await expect(page.locator('.sync-pill')).toHaveCount(0, { timeout: 20000 })
  await expect.poll(async () => (await (await page.request.get(`/api/v1/diary/${today()}`)).json()).meals.find((m: { id: string }) => m.id === 'lunch').entries.map((e: { name: string }) => e.name)).toEqual(['Zebra lentils'])
})
