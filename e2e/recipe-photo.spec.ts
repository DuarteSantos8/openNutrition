// A photo on a recipe: picked in the form, sent with Save, shown in the list, copied, replaced and removed.
import { expect, test, type Page } from '@playwright/test'
import sharp from 'sharp'

const jpeg = (background: string) => sharp({ create: { width: 1200, height: 900, channels: 3, background } }).jpeg().toBuffer()
const pick = async (page: Page, color: string) => page.getByTestId('recipe-photo-input').setInputFiles({ name: 'dish.jpg', mimeType: 'image/jpeg', buffer: await jpeg(color) })
const loaded = (page: Page, selector: string) => expect.poll(() => page.locator(selector).first().evaluate((el) => (el instanceof HTMLImageElement ? el.naturalWidth : 0)).catch(() => 0)).toBeGreaterThan(0)

async function start(page: Page) {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `pic-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Cook' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const food = (await (await page.request.post('/api/v1/foods', { data: { name: 'Photo rice', basisUnit: 'g', nutrients: { energy: 130 } } })).json()).food.id as string
  const recipe = (await (await page.request.post('/api/v1/recipes', { data: { name: 'Photo risotto', servings: 2, ingredients: [{ foodId: food, amount: 200, unit: 'g' }] } })).json()).recipe
  return recipe.id as string
}
const items = async (page: Page) => (await (await page.request.get('/api/v1/recipes')).json()).items as { id: string; name: string; photoId: string | null }[]

test('add, see, copy, replace and remove the photo of a recipe', async ({ page }) => {
  const id = await start(page)
  await page.goto('/foods')
  await page.getByRole('radio', { name: 'Recipes' }).click()
  await page.getByRole('link', { name: 'Edit' }).click()
  await expect(page.locator('#r-name')).toHaveValue('Photo risotto')
  await expect(page.locator('.recipe-photo')).toHaveCount(0)

  // a file that is no photo is turned away at once
  await page.getByTestId('recipe-photo-input').setInputFiles({ name: 'dish.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') })
  await expect(page.getByText('This file cannot be read as a photo')).toBeVisible()

  await pick(page, '#c04020')
  await loaded(page, '.recipe-photo')
  // only Save sends it
  expect((await items(page))[0].photoId).toBeNull()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page))[0].photoId).not.toBeNull()
  await expect(page).toHaveURL(/\/foods/)
  await loaded(page, '.lrow-quick .recipe-thumb')

  // the copy has its own
  await page.goto(`/recipes/new?copy=${id}`)
  await loaded(page, '.recipe-photo')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).filter((x) => x.photoId).length).toBe(2)
  await expect(page).toHaveURL(/\/foods/)

  const first = (await items(page)).find((x) => x.id === id)!.photoId
  await page.goto(`/recipes/${id}`)
  await loaded(page, '.recipe-photo')
  await pick(page, '#2040c0')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).find((x) => x.id === id)!.photoId).not.toBe(first)
  await expect(page).toHaveURL(/\/foods/)

  await page.goto(`/recipes/${id}`)
  await page.getByRole('button', { name: 'Remove photo' }).click()
  await expect(page.locator('.recipe-photo')).toHaveCount(0)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).map((x) => [x.name, !!x.photoId]).sort()).toEqual([['Photo risotto (copy)', true], ['Photo risotto', false]])
})

test('a photo that does not arrive leaves one recipe, not two', async ({ page }) => {
  const id = await start(page)
  await page.goto(`/recipes/new?copy=${id}`)
  await page.locator('#r-name').fill('Lost picture')
  await pick(page, '#208040')
  await page.route('**/api/v1/recipes/*/photo', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()))
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('The recipe is saved, its photo is not')).toBeVisible()
  expect((await items(page)).filter((x) => x.name === 'Lost picture')).toHaveLength(1)
  await page.unroute('**/api/v1/recipes/*/photo')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).filter((x) => x.name === 'Lost picture').map((x) => !!x.photoId)).toEqual([true])
})

test('Save waits for a photo that is still being made smaller', async ({ page }) => {
  const id = await start(page)
  await page.addInitScript(() => {
    const real = window.createImageBitmap.bind(window) as (b: Blob) => Promise<ImageBitmap>
    window.createImageBitmap = (async (b: Blob) => (await new Promise((ok) => setTimeout(ok, 1500)), real(b))) as typeof window.createImageBitmap
  })
  await page.goto(`/recipes/new?copy=${id}`)
  await page.locator('#r-name').fill('Quick picture')
  await page.getByRole('button', { name: 'Remove photo' }).waitFor({ state: 'detached' })
  await pick(page, '#208040')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).filter((x) => x.name === 'Quick picture').map((x) => !!x.photoId)).toEqual([true])
})

test('the photo arrived but its answer did not: taking it out again still can be saved', async ({ page }) => {
  const id = await start(page)
  await page.goto(`/recipes/${id}`)
  await pick(page, '#208040')
  await loaded(page, '.recipe-photo')
  await page.route('**/api/v1/recipes/*/photo', async (r) => {
    if (r.request().method() !== 'PUT') return r.continue()
    await r.fetch()
    await r.abort()
  })
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('The recipe is saved, its photo is not')).toBeVisible()
  expect((await items(page))[0].photoId).not.toBeNull()
  await page.getByRole('button', { name: 'Remove photo' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page))[0].photoId).toBeNull()
})

test('saved without its photo, then deleted elsewhere: Save makes it anew', async ({ page }) => {
  const id = await start(page)
  await page.goto(`/recipes/new?copy=${id}`)
  await page.locator('#r-name').fill('Gone meanwhile')
  await pick(page, '#208040')
  await loaded(page, '.recipe-photo')
  await page.route('**/api/v1/recipes/*/photo', (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()))
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('The recipe is saved, its photo is not')).toBeVisible()
  await page.unroute('**/api/v1/recipes/*/photo')
  await page.request.delete(`/api/v1/recipes/${(await items(page)).find((x) => x.name === 'Gone meanwhile')!.id}`)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(async () => (await items(page)).filter((x) => x.name === 'Gone meanwhile').map((x) => !!x.photoId)).toEqual([true])
})
