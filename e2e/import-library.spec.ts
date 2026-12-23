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

const OPEN = `recipe,portions,name,amount,unit,grams,energy_kcal,protein_g,mood
Moon soup,2,Star lentils,300,g,,,,calm
Moon soup,,Star crackers,3,,,,,
Moon soup,,,,,,900,40,
Fog tea,1,Nebula dust,1,pinch,,,,
,,Star lentils,100,g,,350,25,
,,Star crackers,1,box,200,800,20,
`

test('no dead ends: missing amounts, everything left out, and what was decided is still there after going back', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `lib2-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Mover' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings')
  await page.getByRole('link', { name: /Import from another app/ }).or(page.getByRole('button', { name: /Import from another app/ })).first().click()
  const choose = (...files: [string, string][]) => page.getByLabel('Choose your file').setInputFiles(files.map(([name, text]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })))

  // only names: it does not claim that all of it is here
  await choose(['names.csv', 'name,amount,unit,kcal\nStar bar,,,\n'])
  await expect(page.getByText('Nothing in this file can come over yet.')).toBeVisible()
  await expect(page.getByText('1 file chosen')).toBeVisible()
  await expect(page.getByText('You already have all of it')).toHaveCount(0)

  await choose(['library.csv', OPEN], ['other.csv', 'x,y\n1,2\n'])
  await expect(page.getByText('2 files chosen')).toBeVisible()
  await expect(page.getByText('Not readable: other.csv')).toBeVisible()
  await expect(page.getByText('Columns that are not used: mood')).toBeVisible()

  // a line that misses its amount asks for the amount, and refuses one nobody can mean
  const sheet = page.getByRole('dialog')
  await page.getByRole('button', { name: /^Recipes/ }).click()
  await sheet.getByRole('button', { name: /Moon soup/ }).click()
  await page.getByRole('button', { name: /Star crackers/ }).last().click()
  await expect(page.getByRole('heading', { name: 'How much is it?' })).toBeVisible()
  await page.getByLabel('Amount', { exact: true }).fill('200000')
  await expect(page.getByText('At most 100,000')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled()
  await page.getByLabel('Amount', { exact: true }).fill('30')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'How much is it?' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // away and back: the file and the amount are still there, only the tea is open
  await page.goBack()
  await page.getByRole('link', { name: /Import from another app/ }).or(page.getByRole('button', { name: /Import from another app/ })).first().click()
  await page.getByRole('button', { name: 'Check ingredients (1)' }).click()
  await sheet.getByRole('button', { name: 'Leave it out' }).click()
  await expect(sheet).toHaveCount(0)
  await page.getByRole('button', { name: /^Recipes/ }).click()
  await expect(sheet.getByText('Every ingredient is left out')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Import (3)' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Recipes: 1, foods: 2' })).toBeVisible()
})

test('a recipe with an open question can come as one food from there', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `lib3-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Mover' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  await page.goto('/settings/import')
  await page.getByLabel('Choose your file').setInputFiles({ name: 'library.csv', mimeType: 'text/csv', buffer: Buffer.from('recipe,portions,name,amount,unit,energy_kcal\nMoon soup,2,Nebula dust,1,pinch,\nMoon soup,,,,,900\n') })
  await page.getByRole('button', { name: 'Check ingredients (1)' }).click()
  await page.getByRole('button', { name: 'Keep “Moon soup” as one food' }).click()
  await page.getByRole('button', { name: 'Import (1)' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Recipes: 0, foods: 1' })).toBeVisible()
})
