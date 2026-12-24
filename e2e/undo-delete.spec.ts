import { expect, test } from '@playwright/test'

// Deleted by accident: Undo gives back the same entry, between the same two others and at its time.
test('undo of a deleted entry puts it back where it was', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `undo-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Undo' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const date = new Date().toLocaleDateString('sv')
  for (const [n, name] of ['Lentil soup', 'Rye bread', 'Green apple'].entries())
    expect((await page.request.post('/api/v1/diary/entries', { data: { date, mealSlot: 'lunch', custom: { name, nutrients: { energy: 100 + n } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })).status()).toBe(201)
  type E = { name: string; createdAt: string; position: number; nutrients: { energy: number } }
  const lunch = async () => ((await (await page.request.get(`/api/v1/diary/${date}`)).json()).meals.flatMap((m: { entries: E[] }) => m.entries) as E[]).map((e) => [e.name, e.createdAt, e.position, e.nutrients.energy])
  const before = await lunch()

  await page.goto('/')
  await page.getByRole('button', { name: /Rye bread/ }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: /^(Delete|Remove)/ }).click()
  await expect.poll(async () => (await lunch()).length).toBe(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(lunch).toEqual(before)
  await expect(page.locator('section[aria-label="Lunch"]').getByText('Rye bread')).toBeVisible()
})
