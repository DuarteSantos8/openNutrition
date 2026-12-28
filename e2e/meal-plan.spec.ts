// Meal plan: yesterday's breakfast planned for every day from its meal menu, then ticked off on Today.
import { expect, test } from '@playwright/test'

const iso = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

test('plan a meal and tick it off', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `plan-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Plan' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  await page.request.post('/api/v1/diary/entries', { data: { date: iso(-1), mealSlot: 'breakfast', custom: { name: 'Overnight oats', nutrients: { energy: 420, protein: 22 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })

  await page.goto(`/?date=${iso(-1)}`)
  await page.locator('section[aria-label="Breakfast"]').getByRole('button', { name: 'More' }).click()
  const sheet = page.getByRole('dialog')
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
    const chip = sheet.getByRole('button', { name: d, exact: true })
    if ((await chip.getAttribute('aria-pressed')) !== 'true') await chip.click()
  }
  await sheet.locator('#meal-name').fill('Usual breakfast')
  await sheet.getByRole('button', { name: 'Plan it' }).click()
  await expect(page.getByText('Planned. It shows up on Today on its days.')).toBeVisible()

  await page.goto('/')
  const tick = page.getByRole('button', { name: 'Eaten: log Usual breakfast' })
  await expect(tick).toBeVisible()
  // not this time: gone on this day only, and Undo brings it back (#170)
  const skip = page.getByRole('button', { name: 'Not this time: Usual breakfast' })
  await skip.click()
  await expect(tick).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(tick).toBeVisible()
  await skip.click()
  await expect(tick).toHaveCount(0)
  await page.goto(`/?date=${iso(1)}`)
  await expect(tick).toBeVisible()
  await page.goto('/')
  await expect(page.locator('section[aria-label="Breakfast"]').getByText('yesterday', { exact: false })).toBeVisible()
  await expect(tick).toHaveCount(0)
  const me = (await (await page.request.get('/api/v1/me')).json()).user
  await page.request.patch('/api/v1/me', { data: { settings: { mealPlan: me.settings.mealPlan.map(({ skip: _s, ...p }: { skip?: string[] }) => p) } } })
  await page.reload()
  await tick.click()
  await expect(page.getByText('Usual breakfast logged')).toBeVisible()
  await expect(tick).toHaveCount(0)
  await expect(page.locator('section[aria-label="Breakfast"]').getByRole('button', { name: /Overnight oats/ })).toBeVisible()

  await page.goto('/settings/plan')
  await expect(page.getByText('Breakfast · every day')).toBeVisible()

  // travelling: nothing planned on these days, and the plan is still there
  await page.getByRole('switch', { name: 'Pause the plan' }).click()
  await expect(page.getByText('The plan goes on by itself on')).toBeVisible()
  await page.goto(`/?date=${iso(1)}`)
  await expect(page.locator('section[aria-label="Breakfast"]')).toBeVisible()
  await expect(page.getByText('Overnight oats').first()).toBeVisible()
  await expect(tick).toHaveCount(0)
  await page.goto(`/?date=${iso(7)}`)
  await expect(tick).toBeVisible()
})

test('leaving out planned meals: two in a row, and Undo after the plan was changed', async ({ page }) => {
  await page.request.post('/api/v1/auth/register', { data: { email: `skip-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Skip' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const plan = []
  for (const [i, name] of ['Oats', 'Eggs'].entries()) {
    const e = await page.request.post('/api/v1/diary/entries', { data: { date: iso(-9), mealSlot: 'breakfast', custom: { name, nutrients: { energy: 200 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
    const m = await page.request.post('/api/v1/saved-meals', { data: { name, entryIds: [(await e.json()).entry.id] } })
    plan.push({ id: `p${i}`, mealId: (await m.json()).meal.id, slot: 'breakfast', days: [0, 1, 2, 3, 4, 5, 6] })
  }
  const save = (mealPlan: unknown[]) => page.request.patch('/api/v1/me', { data: { settings: { mealPlan } } })
  const stored = async () => (await (await page.request.get('/api/v1/me')).json()).user.settings.mealPlan.map((p: { id: string; skip?: string[] }) => `${p.id} ${p.skip?.length ?? 0}`)
  await save(plan)
  // the form offers what is not on the plan yet
  await save(plan.slice(1))
  await page.goto('/settings/plan')
  await expect(page.getByRole('combobox', { name: 'Saved meal' }).locator('option:checked')).toHaveText('Oats')
  // and keeps it after Add, for a second slot
  const add = page.getByRole('button', { name: /^Add for/ })
  await add.click()
  await expect(page.locator('.plan-line')).toHaveCount(2)
  // (the list shows it before the server has it, and the plan is replaced below)
  await expect.poll(async () => (await stored()).length).toBe(2)
  await expect(page.getByRole('combobox', { name: 'Saved meal' }).locator('option:checked')).toHaveText('Oats')
  await save(plan)
  await page.route('**/api/v1/me/plan/**', async (r) => {
    await new Promise((ok) => setTimeout(ok, 400))
    await r.continue()
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Not this time: Oats' }).click()
  await page.getByRole('button', { name: 'Not this time: Eggs' }).click()
  await expect(page.locator('.plan-wait')).toHaveCount(0)
  expect(await stored()).toEqual(['p0 1', 'p1 1'])
  // Oats is taken off the plan elsewhere: Undo for Eggs does not bring it back
  await save([{ ...plan[1], skip: [iso(0)] }])
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect.poll(stored).toEqual(['p1 0'])
})

test('the row of a planned meal shows its foods and logs nothing; only the circle logs', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `plan-row-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Plan' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  const snapshot = (name: string, basisUnit: 'g' | 'ml', nutrients: Record<string, number>) => ({ name, source: 'manual', basisUnit, nutrients, servings: [] })
  const foods = [
    { snapshot: snapshot('Rolled oats', 'g', { energy: 400, protein: 10, carbohydrate: 60, fat: 5 }), amount: 50, unit: 'g' },
    { snapshot: snapshot('Whole milk', 'ml', { energy: 60, protein: 3, carbohydrate: 5, fat: 3 }), amount: 200, unit: 'ml' },
    // states no fat, and no energy: unknown, not zero
    { snapshot: snapshot('House spice', 'g', { protein: 0, carbohydrate: 0 }), amount: 5, unit: 'g' },
  ]
  const entryIds: string[] = []
  for (const f of foods) {
    const e = await page.request.post('/api/v1/diary/entries', { data: { date: iso(-1), mealSlot: 'breakfast', sourceKind: 'search', ...f } })
    expect(e.status(), await e.text()).toBe(201)
    entryIds.push((await e.json()).entry.id)
  }
  const saved = await (await page.request.post('/api/v1/saved-meals', { data: { name: 'Oat bowl', entryIds } })).json()
  await page.request.patch('/api/v1/me', { data: { settings: { mealPlan: [{ id: 'p1', mealId: saved.meal.id, slot: 'breakfast', days: [0, 1, 2, 3, 4, 5, 6] }] } } })
  const logged = async () => (await (await page.request.get(`/api/v1/diary/${iso(0)}`)).json()).totals.food.count
  const writes: string[] = []
  page.on('request', (q) => { if (q.method() !== 'GET' && /diary|saved-meals/.test(q.url())) writes.push(q.url()) })

  await page.goto('/')
  const row = page.getByRole('button', { name: 'See the foods in Oat bowl' })
  const tick = page.getByRole('button', { name: 'Eaten: log Oat bowl' })
  await row.click()
  const sheet = page.getByRole('dialog', { name: 'Oat bowl' })
  await expect(sheet.locator('.lrow').filter({ hasText: 'Rolled oats' })).toContainText(/50 g.*200/)
  await expect(sheet.locator('.lrow').filter({ hasText: 'Whole milk' })).toContainText(/200 ml.*120/)
  await expect(sheet.locator('.lrow').filter({ hasText: 'House spice' })).toContainText(/5 g.*\?/)
  await expect(sheet.locator('.lrow').last()).toContainText(/11 g protein · 40 g carbs · ≥ 8\.5 g fat.*≥ 320/)

  // the keyboard: Escape gives the focus back to the row, Enter opens it again
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(row).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  expect(writes).toEqual([])
  expect(await logged()).toBe(0)

  // the circle: a thumb-sized target of its own beside the row, and a key press is enough
  const [a, b] = [(await tick.boundingBox())!, (await row.boundingBox())!]
  expect(a.width).toBeGreaterThanOrEqual(44)
  expect(a.height).toBeGreaterThanOrEqual(44)
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + 0.5)
  await tick.focus()
  await page.keyboard.press('Space')
  await expect(page.getByText('Oat bowl logged')).toBeVisible()
  await expect.poll(logged).toBe(3)
  // eaten: the row stays under what it logged, its circle off, its foods still one tap away
  await expect(page.getByRole('button', { name: 'Oat bowl: Eaten' })).toBeDisabled()
  await expect(tick).toHaveCount(0)
  expect((await row.boundingBox())!.y).toBeGreaterThan((await page.getByRole('button', { name: /^House spice/ }).boundingBox())!.y)
  await page.getByRole('status').filter({ hasText: 'Oat bowl logged' }).getByRole('button', { name: 'Undo' }).click()
  await expect(tick).toBeEnabled()
  await expect.poll(logged).toBe(0)
})
