import { expect, test } from '@playwright/test'

// One number typed, one tap on the keyboard's tick: saved, once, without reaching for the button.
test('the tick on the keyboard saves a drink and a weight', async ({ page }) => {
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `enter-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Enter' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/stats?weigh=1')
  const weight = page.getByRole('dialog').getByRole('textbox', { name: 'Body weight' })
  // half-typed is not a weight yet
  await weight.fill('7')
  await weight.press('Enter')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Save' })).toBeDisabled()
  await weight.fill('70')
  await weight.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const today = new Date().toLocaleDateString('sv')
  const weighIns = await (await page.request.get(`/api/v1/body-weights?from=${today}&to=${today}`)).json()
  expect(weighIns.items.map((x: { weightKg: number }) => x.weightKg)).toEqual([70])
  // the link did its job once: a reload does not open the scale again
  await page.reload()
  await expect(page.getByRole('img', { name: 'Body weight' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.goto('/')
  await page.getByRole('button', { name: 'Track', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Other', exact: true }).click()
  const amount = page.getByRole('dialog').getByRole('textbox', { name: 'Amount' })
  await amount.fill('340')
  await amount.press('Enter')
  await expect(page.getByText('340 ml', { exact: false }).first()).toBeVisible()
  const day = await (await page.request.get(`/api/v1/diary/${today}`)).json()
  expect(day.drinks.entries.map((e: { amount: number }) => e.amount)).toEqual([340])
})
