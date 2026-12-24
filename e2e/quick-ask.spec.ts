// Quick entry with the person's own AI chat: copy the question, paste the answer, log (#142).
import { expect, test } from '@playwright/test'

test('quick entry: the question carries the meal, the pasted answer fills in the numbers', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.request.post('/api/v1/auth/register', { data: { email: `ask-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Ask' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/add?meal=dinner')
  await page.getByRole('button', { name: 'Quick' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByPlaceholder('Name (optional)').fill('Lasagne at the station')
  await sheet.getByRole('button', { name: 'Ask your AI chat' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('My meal: Lasagne at the station')
  const box = sheet.getByLabel('Paste the answer here')
  await expect(box).toBeFocused()
  await expect(sheet.getByRole('status')).toContainText('Question copied')
  // not an answer: said so, and the box stays
  await box.fill('Sorry, I cannot help with that')
  await expect(sheet.getByRole('status')).toContainText('No numbers found')
  await page.screenshot({ path: 'e2e/.tmp/shots/quick-ask-unreadable.png' })
  await box.fill('- Lasagne with wine: 1,240 kcal, 45 g protein, 90 g carbs, 60 g fat, 7 g fibre, 12 g alcohol')
  await expect(box).toHaveCount(0)
  await expect(sheet.getByLabel('Energy')).toHaveValue('1240')
  await expect(sheet.getByText('Also logged: Fibre 7 g, Alcohol 12 g')).toBeVisible()
  await page.screenshot({ path: 'e2e/.tmp/shots/quick-ask-filled.png' })
  await sheet.getByRole('button', { name: 'Log', exact: true }).click()
  await expect(page.locator('section[aria-label="Dinner"]').getByText('Lasagne at the station')).toBeVisible()
  const day = await (await page.request.get(`/api/v1/diary/${new Date().toLocaleDateString('sv')}`)).json()
  const entry = day.meals.find((m: { id: string }) => m.id === 'dinner').entries[0]
  expect(entry.nutrients).toMatchObject({ energy: 1240, protein: 45, fibre: 7, alcohol: 12 })
  expect(entry.estimated).toBe(true)
})
