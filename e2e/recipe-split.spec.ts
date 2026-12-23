import { expect, test } from '@playwright/test'

// Pizza without the cheese today: the logged portion becomes its ingredients, and Undo brings it back.
test('split a logged recipe and undo it', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `split-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Split' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const food = async (name: string, energy: number) => (await (await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy } } })).json()).food.id as string
  const id = (await (await page.request.post('/api/v1/recipes', { data: { name: 'Friday pizza', servings: 2, ingredients: [{ foodId: await food('Pizza dough', 250), amount: 400, unit: 'g' }, { foodId: await food('Pizza cheese', 300), amount: 200, unit: 'g' }] } })).json()).recipe.id as string
  const date = new Date().toLocaleDateString('sv')
  expect((await page.request.post('/api/v1/diary/entries', { data: { date, mealSlot: 'lunch', recipeId: id, amount: 1, unit: 'serving:portion', sourceKind: 'recipe' } })).status()).toBe(201)
  const names = async () => (await (await page.request.get(`/api/v1/diary/${date}`)).json()).meals.flatMap((m: { entries: { name: string; amount: number }[] }) => m.entries.map((e) => `${e.name} ${e.amount}`))

  await page.goto('/')
  await page.getByRole('button', { name: /Friday pizza/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Split into ingredients' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('section[aria-label="Lunch"]').getByText('Pizza cheese')).toBeVisible()
  expect(await names()).toEqual(['Pizza dough 200', 'Pizza cheese 100'])
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(names).toEqual(['Friday pizza 1'])
})
