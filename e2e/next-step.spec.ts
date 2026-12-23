// A new account sees one next step on Today, can put it off, and the weigh-in opens right away.
import { expect, test } from '@playwright/test'

test('getting started: one step at a time', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `next-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Next' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/')
  const card = page.getByRole('region', { name: 'Getting started' })
  await expect(card.getByRole('link')).toHaveCount(1)
  await expect(card.getByRole('link', { name: /Log your first meal/ })).toBeVisible()
  await card.getByRole('button', { name: 'Not now' }).click()
  // a server with openGym next to it offers the link first
  if (await card.getByRole('link', { name: /Link openGym/ }).isVisible()) await card.getByRole('button', { name: 'Not now' }).click()
  await card.getByRole('link', { name: /Weigh in/ }).click()
  await page.getByRole('dialog').locator('input[inputmode=decimal]').fill('70')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  // done and put-off steps stay away, also after a reload
  await page.goto('/')
  await expect(card.getByRole('link', { name: /Add a passkey/ })).toBeVisible()
  // put off everything: the card is gone for good
  for (let i = 0; i < 3; i++) await card.getByRole('button', { name: 'Not now' }).click()
  await expect(card).toBeHidden()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Breakfast' })).toBeVisible()
  await expect(card).toBeHidden()
})
