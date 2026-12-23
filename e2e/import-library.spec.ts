// Own recipes and foods from a file (#163): the template, the preview, one question, import, undo.
import { expect, test } from '@playwright/test'

const FILE = `recipe,portions,name,amount,unit,grams,energy_kcal,protein_g,carbs_g,fat_g
Moon soup,4,Star lentils,300,g,,,,,
Moon soup,,Nebula dust,1,pinch,,,,,
Comet bowl,2,Star lentils,120,g,,,,,
Comet bowl,,Glimmer sauce,30,g,,54,1,6,3
,,Star lentils,100,g,,350,25,50,2
,,Only a name,,,,,,,
`

test('bring own recipes and foods over and take them back', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `lib-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Mover' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings/import')

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Get the template' }).click()
  expect((await download).suggestedFilename()).toBe('opennutrition-library.csv')

  await page.getByLabel('Choose your file').setInputFiles({ name: 'library.csv', mimeType: 'text/csv', buffer: Buffer.from(FILE) })
  await expect(page.getByRole('heading', { name: 'Found in your file' })).toBeVisible()
  await page.getByRole('button', { name: /^Stays out/ }).click()
  await expect(page.getByRole('dialog').getByText('No numbers · Row 7')).toBeVisible()
  await page.keyboard.press('Escape')

  // two ingredients nobody knows: one is left out, the other has its numbers in the file
  await page.getByRole('button', { name: 'Check ingredients (2)' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Nebula dust')).toBeVisible()
  await sheet.getByRole('button', { name: 'Leave it out' }).click()
  await expect(sheet.getByText('Glimmer sauce')).toBeVisible()
  await sheet.getByRole('button', { name: /Use your file's numbers/ }).click()
  await expect(sheet).toHaveCount(0)
  await page.getByRole('button', { name: 'Import (4)' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Recipes: 2, foods: 2' })).toBeVisible()

  const recipes = (await (await page.request.get('/api/v1/recipes')).json()).items as { name: string; servings: number; ingredients: { name: string }[] }[]
  expect(recipes.map((x) => [x.name, x.servings, x.ingredients.map((i) => i.name)]).sort()).toEqual([['Comet bowl', 2, ['Star lentils', 'Glimmer sauce']], ['Moon soup', 4, ['Star lentils']]])

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Taken back. Recipes: 2, foods: 2.' })).toBeVisible()
  expect((await (await page.request.get('/api/v1/recipes')).json()).items).toEqual([])
})
