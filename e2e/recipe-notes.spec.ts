import { expect, test } from '@playwright/test'

// Oven temperature and steps belong to the recipe: typed once, there next time, and gone when cleared.
test('a recipe keeps its notes and links back to its page', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `rnotes-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Cook' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Notes flour', basisUnit: 'g', nutrients: { energy: 340 } } })).json()).food.id as string
  const id = (await (await page.request.post('/api/v1/recipes', { data: { name: 'Notes bread', servings: 4, ingredients: [{ foodId: food, amount: 500, unit: 'g' }] } })).json()).recipe.id as string
  const notes = async () => (await (await page.request.get('/api/v1/recipes')).json()).items.find((x: { id: string }) => x.id === id).notes

  await page.goto(`/recipes/${id}`)
  await page.getByLabel('Preparation and notes').fill('220 °C, 40 minutes\nhttps://example.test/bread')
  await expect(page.getByRole('link', { name: 'Open the original page' })).toHaveAttribute('href', 'https://example.test/bread')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(notes).toBe('220 °C, 40 minutes\nhttps://example.test/bread')
  // saving goes back to where the recipe was opened from
  await page.waitForURL('about:blank')

  await page.goto(`/recipes/${id}`)
  await expect(page.getByLabel('Preparation and notes')).toHaveValue(/220 °C/)
  await page.getByLabel('Preparation and notes').fill('')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(notes).toBeNull()
  await page.waitForURL('about:blank')
})
