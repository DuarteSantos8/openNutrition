// A recipe from the foods already in a meal: from its menu (all of them) or by holding some, check the draft, save.
import { expect, test } from '@playwright/test'

test('make a recipe from a meal', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `rfm-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Cook' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const food = async (name: string) => (await (await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy: 200 } } })).json()).food.id as string
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
  for (const [name, amount] of [['Nonna pasta', 130], ['Nonna sauce', 80], ['Side bread', 40]] as const) {
    await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', foodId: await food(name), amount, unit: 'g' } })
  }
  const quick = await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', custom: { name: 'Quick coffee', nutrients: { energy: 20 } }, amount: 1, unit: 'serving' } })
  expect(quick.status()).toBe(201)

  await page.goto('/')
  await page.getByRole('region', { name: 'Lunch' }).getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Make a recipe' }).click()

  await expect(page).toHaveURL(/\/recipes\/new/)
  await expect(page.locator('#r-name')).toHaveValue('Lunch')
  await expect(page.locator('#r-serv')).toHaveValue('1')
  await expect(page.getByText('Nonna pasta')).toBeVisible()
  await expect(page.getByText('Nonna sauce')).toBeVisible()
  await expect(page.getByText('Side bread')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Put it in Lunch instead' })).toBeChecked()
  await page.locator('#r-name').fill('Nonna lunch')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await (await page.request.get('/api/v1/recipes')).json()).items.map((x: { name: string; ingredients: { amount: number }[] }) => [x.name, x.ingredients.map((i) => i.amount)])).toEqual([['Nonna lunch', [130, 80, 40]]])
  // the three foods are now one portion of the recipe, with the same calories; the quick entry stays
  await expect.poll(async () => {
    const day = await (await page.request.get(`/api/v1/diary/${today}`)).json()
    const lunch = day.meals.find((m: { id: string }) => m.id === 'lunch')
    return [lunch.entries.map((e: { name: string; nutrients: { energy: number } }) => [e.name, Math.round(e.nutrients.energy)]), Math.round(day.totals.food.totals.energy)]
  }).toEqual([[['Nonna lunch', 500], ['Quick coffee', 20]], 520])
})

test('press and hold a food to pick several and make a recipe', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `hold-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Holder' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const food = async (name: string) => (await (await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy: 200 } } })).json()).food.id as string
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
  for (const [name, mealSlot] of [['Held flour', 'lunch'], ['Held egg', 'lunch'], ['Other soup', 'dinner']] as const) {
    await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot, foodId: await food(name), amount: 100, unit: 'g' } })
  }
  await page.goto('/')
  const row = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}`) })
  const press = async (name: string, ms: number, drift = 0) => {
    await row(name).scrollIntoViewIfNeeded()
    const box = (await row(name).boundingBox())!
    await page.mouse.move(box.x + 60, box.y + box.height / 2)
    await page.mouse.down()
    if (drift) await page.mouse.move(box.x + 60, box.y + box.height / 2 + drift)
    await page.waitForTimeout(ms)
    await page.mouse.up()
  }

  // a finger that moves is scrolling: nothing is selected
  await press('Held flour', 700, 40)
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0)

  // a hold selects that food, without opening it
  await press('Held flour', 700)
  await expect(page.getByRole('button', { name: 'Make a recipe from 1' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row('Held flour')).toHaveAttribute('aria-pressed', 'true')

  // then taps pick more; another meal is left alone; taking the last tick off ends it
  await row('Held egg').click()
  await expect(page.getByRole('button', { name: 'Make a recipe from 2' })).toBeVisible()
  // the actions close the meal being picked from, and the other meals cannot be touched
  await expect(page.locator('section[aria-label="Lunch"]').getByRole('button', { name: 'Make a recipe from 2' })).toBeVisible()
  await expect(page.locator('section[aria-label="Dinner"]')).toHaveAttribute('inert', '')
  await row('Held egg').click()
  await row('Held flour').click()
  await expect(page.getByRole('button', { name: /Make a recipe from/ })).toHaveCount(0)

  // Cancel leaves, a plain tap still opens the entry
  await press('Held flour', 700)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await row('Held egg').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')

  // another day ends the picking for good
  await press('Held flour', 700)
  // the week strip is a row of days: a neighbour in the same week and back
  const week = new Date(`${today}T12:00:00`).getDay()
  const days = page.getByRole('tab', { name: /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day \d/ })
  const at = (week + 6) % 7
  const dayButton = (offset: number) => days.nth(at + offset)
  const other = at === 6 ? -1 : 1
  await dayButton(other).click()
  await dayButton(0).click()
  await expect(row('Held flour')).toBeVisible()
  await expect(page.getByRole('button', { name: /Make a recipe from/ })).toHaveCount(0)

  await press('Held flour', 700)
  await row('Held egg').click()
  await page.getByRole('button', { name: 'Make a recipe from 2' }).click()
  await expect(page).toHaveURL(/\/recipes\/new/)
  await expect(page.getByText('Held flour')).toBeVisible()
  await expect(page.getByText('Held egg')).toBeVisible()
})

test('in a long meal the actions stay in sight while picking', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `long-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Longlunch' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'))
  for (let i = 1; i <= 24; i++) {
    const food = (await (await page.request.post('/api/v1/foods', { data: { name: `Long item ${String(i).padStart(2, '0')}`, basisUnit: 'g', nutrients: { energy: 100 } } })).json()).food.id
    await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', foodId: food, amount: 100, unit: 'g' } })
  }
  await page.goto('/')
  const first = page.getByRole('button', { name: /^Long item 01/ })
  await first.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  const box = (await first.boundingBox())!
  await page.mouse.move(box.x + 60, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(700)
  await page.mouse.up()
  const go = page.getByRole('button', { name: 'Make a recipe from 1' })
  // the end of the meal is far below, and the row is on screen all the same, above the tab bar
  await expect(page.getByRole('button', { name: /^Long item 24/ })).not.toBeInViewport()
  await expect(go).toBeInViewport()
  const b = (await go.boundingBox())!
  expect(b.y + b.height).toBeLessThanOrEqual(page.viewportSize()!.height - 80)
})
