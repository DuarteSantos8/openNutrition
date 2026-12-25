// The fasting timer: its own page in Settings, started and ended on Today, the past ones on /fasting.
import { expect, test, type Page } from '@playwright/test'

const H = 3_600_000
async function account(page: Page, fasting?: object) {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `fast-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`, password: 'correct horse battery staple', displayName: 'Faster' } })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true, ...(fasting ? { fasting } : {}) } } })
}
const card = (page: Page) => page.locator('main section.card', { has: page.getByRole('heading', { name: 'Fasting' }) })
const shot = async (page: Page, name: string) => {
  if (process.env.FAST_SHOTS) await page.screenshot({ path: `${process.env.FAST_SHOTS}/${name}.png`, fullPage: true })
}

test('settings: found by the search, on, own goal, no goal', async ({ page }) => {
  await account(page)
  await page.goto('/settings')
  await page.getByRole('searchbox').fill('fasting')
  await page.getByRole('link', { name: 'Fasting', exact: true }).first().click()
  await expect(page).toHaveURL(/\/settings\/fasting$/)
  await page.getByRole('switch', { name: 'Fasting timer' }).click()
  await page.getByRole('radio', { name: 'Own length' }).click()
  await page.getByRole('textbox', { name: 'Fasting goal' }).fill('30')
  const goal = async () => (await (await page.request.get('/api/v1/me')).json()).user.settings.fasting?.goalHours
  await expect.poll(goal).toBe(30)
  await shot(page, 'settings')
  await page.getByRole('radio', { name: 'No goal' }).click()
  await expect.poll(goal).toBeNull()
  await page.goto('/settings/drinks')
  await expect(page.getByText('Water goal').or(page.getByRole('heading', { name: 'Drinks' })).first()).toBeVisible()
  await expect(page.getByText('Fasting timer')).toHaveCount(0)
})

test('start since the last meal, end, undo, history, edit, delete', async ({ page }) => {
  await account(page, { enabled: true, goalHours: 16 })
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'lunch', amount: 1, unit: 'serving', custom: { name: 'Soup', nutrients: { energy: 300 } } } })
  await page.goto('/')
  await expect(card(page).getByRole('button', { name: /^Since my last meal/ })).toBeVisible()
  await shot(page, 'card-idle')
  await card(page).getByRole('button', { name: /^Since my last meal/ }).click()
  await expect(card(page).getByText(/^0:0\d$/)).toBeVisible()
  await expect(card(page).getByText('of 16 h')).toBeVisible()
  await card(page).getByRole('button', { name: 'End fast' }).click()
  await expect(card(page).getByText(/Last fast: 0:0\d h/)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card(page).getByRole('button', { name: 'End fast' })).toBeVisible()

  // forgot to start it earlier: correct the start on the fasting page
  await card(page).getByRole('link', { name: 'History' }).click()
  await expect(page).toHaveURL(/\/fasting$/)
  await card(page).getByRole('button', { name: 'Edit' }).click()
  const at = await page.evaluate((h) => { const d = new Date(Date.now() - 5 * h); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }, H)
  await page.getByRole('dialog').getByLabel('Start').fill(at)
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(card(page).getByText(/^5:0\d$/)).toBeVisible()
  await shot(page, 'page-running')
  // end it, then add an older one
  await card(page).getByRole('button', { name: 'End fast' }).click()
  await expect(page.locator('.swrow')).toHaveCount(1)
  await page.request.post('/api/v1/fasts', { data: { startedAt: new Date(Date.now() - 40 * H).toISOString(), endedAt: new Date(Date.now() - 23 * H).toISOString(), note: 'Long flight' } })
  await page.reload()
  await expect(page.getByText('Your last 2 fasts')).toBeVisible()
  await expect(page.getByText('17:00 h')).toHaveCount(2) // the longest, and its row
  await expect(page.getByLabel('Goal reached')).toHaveCount(1)
  await shot(page, 'page-history')
  await page.getByText('Long flight').click()
  await shot(page, 'sheet-edit')
  await page.getByRole('dialog').getByLabel('Note').fill('Night train')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.locator('.swrow').getByText('Night train')).toBeVisible()
  await page.locator('.swrow').getByText('Night train').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.locator('.swrow').getByText('Night train')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.swrow').getByText('Night train')).toBeVisible()
  if (process.env.FAST_SHOTS) {
    await page.request.patch('/api/v1/me', { data: { theme: 'light', locale: 'de' } })
    await page.reload()
    await expect(page.getByText('Vergangene Fasten')).toBeVisible()
    await shot(page, 'page-light-de')
  }
})

test('automatic: counts since the last food, and can be ended', async ({ page }) => {
  await account(page, { enabled: true, goalHours: 16, auto: true })
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })
  // logged offline nine hours ago; only a fast when that was still today or yesterday's own day
  const day = await page.evaluate((h) => { const d = new Date(Date.now() - 9 * h); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }, H)
  expect([today, day]).toContain(day)
  await page.request.post('/api/v1/diary/entries', { headers: { 'x-outbox-age': String(9 * H) }, data: { date: day, mealSlot: 'dinner', amount: 1, unit: 'serving', custom: { name: 'Pasta', nutrients: { energy: 700 } } } })
  await page.goto('/')
  await expect(card(page).getByText(/^9:0\d$/)).toBeVisible()
  await expect(card(page).getByText('Counted from your diary.')).toBeVisible()
  await card(page).getByRole('button', { name: 'End fast' }).click()
  await expect(card(page).getByText(/Last fast: 9:0\d h/)).toBeVisible()
})

test('offline: start and end are kept and sent later', async ({ page, context }) => {
  await account(page, { enabled: true, goalHours: null })
  await page.goto('/')
  await expect(card(page).getByRole('button', { name: 'Start fast' })).toBeVisible()
  await context.setOffline(true)
  await card(page).getByRole('button', { name: 'Start fast' }).click()
  await expect(card(page).getByText('No goal')).toBeVisible()
  await expect(card(page).getByText(/^0:0\d$/)).toBeVisible()
  await context.setOffline(false)
  await expect.poll(async () => (await (await page.request.get('/api/v1/fasts')).json()).running?.goalHours).toBeNull()
  await expect(card(page).getByRole('button', { name: 'End fast' })).toBeVisible()
  await context.setOffline(true)
  await card(page).getByRole('button', { name: 'End fast' }).click()
  await expect(card(page).getByRole('button', { name: 'Start fast' })).toBeVisible()
  await context.setOffline(false)
  await expect.poll(async () => { const r = await (await page.request.get('/api/v1/fasts')).json(); return [r.running, r.items.length] }).toEqual([null, 1])
})
