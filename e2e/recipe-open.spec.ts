import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 360, height: 740 } })

// An imported ingredient without an amount used to drop out of the recipe without a word on save.
test('a recipe says what is still open, leads there, and swaps a food in its place', async ({ page }) => {
  const now = Date.now()
  expect((await page.request.post('/api/v1/auth/register', { data: { email: `ropen-${now}@example.test`, password: 'correct horse battery staple', displayName: 'Cook' } })).status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  for (const [name, energy] of [['Zorbflour plain', 340], ['Zorbmeat lean', 110], ['Zorbbutter salted', 740]] as const) await page.request.post('/api/v1/foods', { data: { name, basisUnit: 'g', nutrients: { energy } } })
  await page.goto('/recipes/new')
  await page.getByLabel('Recipe name').fill('Zorb pie')
  await page.getByPlaceholder(/A link, or paste/).fill('500 g zorbflour plain\nzorbmeat lean\n100 g zorbflour plain\n3 qqxyzzy')
  await page.getByRole('button', { name: 'Match' }).click()
  const open = page.getByRole('status').filter({ hasText: 'Still open' })
  await expect(open).toContainText('Still open: 2')
  await page.screenshot({ path: '/mnt/build-fast/tmp/on-auto/recipe-open.png', fullPage: true })

  // straight into the amount that is missing
  await open.getByRole('button').click()
  const meat = page.locator('[data-tour="recipe-ing"]').filter({ hasText: 'Zorbmeat lean' })
  await expect(meat.getByLabel('Amount')).toBeFocused()
  await page.keyboard.type('250')
  await expect(open).toContainText('Still open: 1')

  // the second flour was meant to be butter: another food, same place, same 100 g
  await page.getByRole('button', { name: 'Pick another food: Zorbflour plain' }).last().click()
  await page.getByRole('dialog').getByRole('searchbox').fill('zorbbutter')
  await page.getByRole('dialog').getByRole('button', { name: /Zorbbutter salted/ }).first().click()
  const third = page.locator('[data-tour="recipe-ing"]').nth(2)
  await expect(third).toContainText('Zorbbutter salted')
  await expect(third.getByLabel('Amount')).toHaveValue('100')

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  // saving goes back to where the recipe was opened from
  await page.waitForURL('about:blank')
  const list = async () => (await (await page.request.get('/api/v1/recipes')).json()).items[0]?.ingredients.map((i: { name: string; amount: number }) => [i.name, i.amount])
  await expect.poll(list).toEqual([['Zorbflour plain', 500], ['Zorbmeat lean', 250], ['Zorbbutter salted', 100]])
})
