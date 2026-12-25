// A supplement by its barcode (#124): an unknown code starts the label form with the code filled in,
// the form adds the energy of the macros, and the next scan of the same code opens the product.
import { expect, test } from '@playwright/test'

// what the fake camera holds up to the lens (playwright.config.ts)
const CODE = '3017620422003'

test('scan a new supplement, type in its label once, and the next scan finds it', async ({ page }) => {
  await page.request.post('/api/v1/auth/register', { data: { email: `scan-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Scan' } })
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, gettingStartedDone: true } } })

  const scan = async () => {
    await page.goto('/supplements')
    await page.getByRole('button', { name: 'Find a product' }).first().click()
    const sheet = page.getByRole('dialog', { name: 'Find a product' })
    await sheet.getByRole('button', { name: 'Scan barcode' }).click()
    // the fake camera may read the code first: then the sheet is gone before it is typed
    await sheet.getByRole('textbox', { name: 'Type the barcode' }).fill(CODE, { timeout: 3000 }).catch(() => {})
    await sheet.getByRole('button', { name: 'Look up' }).click({ timeout: 3000 }).catch(() => {})
  }
  await scan()
  await page.waitForURL(`**/supplements/new?barcode=${CODE}`)
  await expect(page.getByLabel('Barcode', { exact: true })).toHaveValue(CODE)

  await page.getByLabel('Name', { exact: true }).fill('Vanilla whey')
  await page.getByLabel('Form', { exact: true }).selectOption('powder')
  await expect(page.getByLabel('Serving unit', { exact: true })).toHaveValue('scoop')
  const macros = [['Protein', 24, 'protein'], ['Carbs', 3, 'carbohydrate'], ['Fat', 2, 'fat']] as const
  const energy = page.getByRole('button', { name: /from the macros/ })
  for (const [i, [name, grams, code]] of macros.entries()) {
    await expect(energy).toHaveCount(0)
    if (i) await page.getByRole('button', { name: 'Add ingredient' }).click()
    await page.getByRole('textbox', { name: 'Ingredient', exact: true }).nth(i).fill(name)
    await page.getByRole('textbox', { name: 'Amount', exact: true }).nth(i).fill(String(grams))
    await page.getByRole('combobox', { name: 'Unit', exact: true }).nth(i).selectOption('g')
    await page.getByRole('combobox', { name: 'Nutrient', exact: true }).nth(i).selectOption(code)
  }
  await expect(energy).toContainText('126 kcal')
  await energy.click()
  await expect(energy).toHaveCount(0)
  await page.getByRole('button', { name: 'Save' }).click()
  await page.waitForURL(/product=/)

  await scan()
  await expect(page.getByText('Vanilla whey').first()).toBeVisible()
  await expect(page).toHaveURL(/\/supplements$/)

  // the form says at once that the code is taken
  await page.goto(`/supplements/new?barcode=${CODE}`)
  await expect(page.getByRole('link', { name: /Vanilla whey/ })).toBeVisible()
})
