// Small things that save a tap: macros in every food list, "+" on a food eaten before in the search,
// Undo after every way of logging, and "Show more" that adds to the list instead of replacing it.
import { expect, test, type Page } from '@playwright/test'

test.describe.configure({ mode: 'serial' })

const now = new Date()
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const tag = `zq${Date.now().toString(36)}`
let page: Page

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  const post = async (url: string, data: unknown) => {
    const r = await page.request.post(url, { data })
    expect(r.ok(), url).toBe(true)
    return r.json()
  }
  await post('/api/v1/auth/register', { email: `again-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Again' })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })
  let first = ''
  for (let i = 0; i < 27; i++) {
    const r = await post('/api/v1/foods', { name: `${tag} lentils ${String(i).padStart(2, '0')}`, basisUnit: 'g', nutrients: i === 0 ? { energy: 350, protein: 24, carbohydrate: 60 } : { energy: 100, protein: 1, carbohydrate: 2, fat: 3 } })
    if (i === 0) first = r.food.id
  }
  const e = await post('/api/v1/diary/entries', { date: today, mealSlot: 'lunch', foodId: first, amount: 50, unit: 'g' })
  await post('/api/v1/recipes', { name: 'Lentil stew', servings: 2, ingredients: [{ foodId: first, amount: 200, unit: 'g' }] })
  await post('/api/v1/saved-meals', { name: 'Lentil lunch', entryIds: [e.entry.id] })
})
test.afterAll(async () => page.close())

const count = async () => {
  const d = (await (await page.request.get(`/api/v1/diary/${today}`)).json()) as { meals: { entries: unknown[] }[] }
  return d.meals.reduce((a, m) => a + m.entries.length, 0)
}
const undo = async () => {
  await expect.poll(count).toBe(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(count).toBe(1)
}

test('a food eaten before: its last portion with macros in the search, one tap logs it, Undo takes it back', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('searchbox').first().fill(`${tag} lentils 00`)
  const list = page.getByRole('region', { name: 'Search' })
  const row = list.getByRole('button', { name: /lentils 00/ }).first()
  await expect(row).toContainText('175')
  await expect(row).toContainText('50 g')
  // 24 g of protein in 100 g; the fat nobody knows stays a question mark
  await expect(row.locator('.macros')).toContainText('P 12')
  await expect(row.locator('.macros')).toContainText('F ?')
  await list.getByRole('button', { name: /^(Log|Add)/ }).first().click()
  await undo()
})

test('Show more adds the next foods under the first ones', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('searchbox').first().fill(`${tag} lentils`)
  const rows = page.getByRole('region', { name: 'Search' }).locator('.macros')
  await expect(rows.first()).toBeVisible()
  const before = await rows.count()
  await page.getByRole('button', { name: 'Show more' }).click()
  await expect(rows).toHaveCount(27)
  expect(before).toBeLessThan(27)
})

test('after another portion the search shows that one, and a double tap on + is one entry', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('searchbox').first().fill(`${tag} lentils 07`)
  const list = page.getByRole('region', { name: 'Search' })
  await list.getByRole('button', { name: /lentils 07/ }).first().click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('textbox', { name: 'Amount' }).first().fill('130')
  await sheet.getByRole('button', { name: /^Log\b/ }).click()
  await expect.poll(count).toBe(2)
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('searchbox').first().fill(`${tag} lentils 07`)
  await expect(list.getByText('130 g').first()).toBeVisible()
  await list.getByRole('button', { name: /^Log .* again/ }).first().dblclick()
  await expect.poll(count).toBe(3)
  await page.waitForTimeout(500)
  expect(await count()).toBe(3)
  // leave the day as it was
  const d = (await (await page.request.get(`/api/v1/diary/${today}`)).json()) as { meals: { entries: { id: string; name: string }[] }[] }
  for (const e of d.meals.flatMap((m) => m.entries)) if (e.name.includes('lentils 07')) await page.request.delete(`/api/v1/diary/entries/${e.id}`)
  await expect.poll(count).toBe(1)
})

test('Undo after the food sheet and after a saved meal', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('searchbox').first().fill(`${tag} lentils 05`)
  await page.getByRole('region', { name: 'Search' }).getByRole('button', { name: /lentils 05/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /^Log\b/ }).click()
  await undo()
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('radio', { name: 'Meals' }).click()
  await page.getByRole('button', { name: /^Log Lentil lunch/ }).click()
  await undo()
})

test('the + on a recipe logs one portion and stays on the list', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('radio', { name: 'Recipes' }).click()
  await page.getByRole('button', { name: /^Log Lentil stew: / }).click()
  await expect.poll(async () => {
    const d = (await (await page.request.get(`/api/v1/diary/${today}`)).json()) as { meals: { id: string; entries: { name: string; nutrients: { energy: number } }[] }[] }
    return d.meals.find((m) => m.id === 'dinner')?.entries.map((e) => [e.name, Math.round(e.nutrients.energy)])
  }).toEqual([['Lentil stew', 350]])
  await expect(page.getByRole('radio', { name: 'Recipes' })).toBeVisible()
  await undo()
})

test('half a portion of a recipe: the + offers half again', async () => {
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('radio', { name: 'Recipes' }).click()
  await page.getByRole('button', { name: /^Lentil stew/ }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('textbox', { name: 'Amount' }).first().fill('0.5')
  await sheet.getByRole('button', { name: /^Log\b/ }).click()
  await page.goto(`/add?date=${today}&meal=dinner`)
  await page.getByRole('radio', { name: 'Recipes' }).click()
  await page.getByRole('button', { name: 'Log Lentil stew: 0.5 × serving' }).click()
  const dinner = async () => {
    const d = (await (await page.request.get(`/api/v1/diary/${today}`)).json()) as { meals: { id: string; entries: { id: string; nutrients: { energy: number } }[] }[] }
    return d.meals.find((m) => m.id === 'dinner')!.entries
  }
  await expect.poll(async () => (await dinner()).map((e) => Math.round(e.nutrients.energy))).toEqual([175, 175])
  // the last thing eaten: first among the recent foods, and in the + sheet
  await page.getByRole('radio', { name: 'Recent' }).click()
  await expect(page.locator('main .lrow').first()).toContainText('Lentil stew')
  await page.goto('/')
  await page.getByRole('button', { name: 'Track', exact: true }).click()
  await expect(page.getByRole('dialog').locator('.lrow-quick').first()).toContainText(/Lentil stew.*0\.5 × serving/s)
  // leave the day as it was
  for (const e of await dinner()) await page.request.delete(`/api/v1/diary/entries/${e.id}`)
})

test('a quick entry with a wrong number is corrected from the diary', async () => {
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'snacks', custom: { name: 'Cak', nutrients: { energy: 40, fibre: 2 } }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true } })
  await page.goto('/')
  await page.locator('section[aria-label="Snacks"]').getByRole('button', { name: /Cak/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Correct name or numbers' }).click()
  const form = page.getByRole('dialog').filter({ hasText: 'Correct name or numbers' })
  await form.getByLabel('Name').fill('Cake')
  await form.getByLabel('Energy').fill('400')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('section[aria-label="Snacks"]').getByRole('button', { name: /Cake.*400/s }).first()).toBeVisible()
  const d = await (await page.request.get(`/api/v1/diary/${today}`)).json()
  expect(d.meals.find((m: { id: string }) => m.id === 'snacks').entries[0].nutrients).toMatchObject({ energy: 400, fibre: 2 })
})
