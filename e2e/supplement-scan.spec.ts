// A new supplement's barcode can be scanned instead of typed. The camera and the detector are stand-ins.
import { expect, test } from '@playwright/test'

test('scan the barcode of a new supplement, and be told when it is taken', async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    setInterval(() => canvas.getContext('2d')!.fillRect(0, 0, 64, 64), 50)
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(20)
    class Detector {
      static getSupportedFormats = async () => ['ean_13']
      detect = async () => [{ rawValue: '4006381333931', format: 'ean_13' }]
    }
    Object.assign(window, { BarcodeDetector: Detector })
  })
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `supp-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Supp' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  // from the search sheet: a code nobody has entered leads to the form, already filled in
  await page.goto('/supplements')
  await page.getByRole('button', { name: 'Find a product' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Scan barcode' }).click()
  await expect(page.getByRole('dialog').getByText(/4006381333931/)).toBeVisible()
  await page.getByRole('link', { name: 'Enter from label' }).click()
  await expect(page.locator('#s-bc')).toHaveValue('4006381333931')
  // the form scans too
  await page.locator('#s-bc').fill('')
  await page.getByRole('button', { name: 'Scan barcode' }).click()
  await expect(page.locator('#s-bc')).toHaveValue('4006381333931')
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.locator('#s-name').fill('Creatine')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).toHaveURL(/product=/)

  await page.goto('/supplements/new')
  await page.getByRole('button', { name: 'Scan barcode' }).click()
  await expect(page.getByText('This barcode is already on')).toContainText('Creatine')

  // and a known code opens its product from the search sheet
  await page.goto('/supplements')
  await page.getByRole('button', { name: 'Find a product' }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Scan barcode' }).click()
  await expect(page.getByRole('dialog').filter({ hasText: 'Log intake' })).toContainText('Creatine')
})
