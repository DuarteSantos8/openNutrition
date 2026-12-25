// Today asks for the diary and the goals first, and the hints that come later do not push the food down.
import { expect, test } from '@playwright/test'

const today = () => new Date().toLocaleDateString('sv')

// the worker fetches lists of its own on the side
test.use({ serviceWorkers: 'block' })

test('Today: the diary first, and nothing jumps when the rest arrives', async ({ page, baseURL }) => {
  const email = `first-${Date.now()}@example.test`
  const headers = { origin: baseURL! }
  expect((await page.request.post('/api/v1/auth/register', { headers, data: { email, password: 'correct horse battery staple', displayName: 'First' } })).ok()).toBe(true)
  expect((await page.request.patch('/api/v1/me', { headers, data: { settings: { onboarded: true } } })).ok()).toBe(true)
  let asked: string[] = []
  let due = true
  await page.route('**/api/v1/**', async (r) => {
    const path = r.request().url().replace(/.*\/api\/v1\//, '')
    asked.push(path)
    if (/^(diary\/\d{4}-\d\d-\d\d|me|me\/targets.*)$/.test(path)) return r.continue().catch(() => {})
    await new Promise((x) => setTimeout(x, 900))
    // the weekly check-in is ready: its hint stands above the food
    if (path.startsWith('checkin')) return r.fulfill({ json: { due } }).catch(() => {})
    await r.continue().catch(() => {})
  })
  const lunch = page.locator('section[aria-label="Lunch"]')
  const hint = page.locator('.ci-pill')
  await page.goto('/')
  await expect(hint).toBeVisible()
  expect(asked.filter((p) => p !== 'me').slice(0, 2).sort()).toEqual([`diary/${today()}`, `me/targets?date=${today()}`])
  await expect.poll(() => page.evaluate(() => Number((localStorage.getItem('on.topRoom') ?? '').split(':').pop()))).toBeGreaterThan(30)
  // the next time the room is held free until the hint is there
  asked = []
  await page.reload()
  await expect(lunch).toBeVisible()
  await expect(hint).toHaveCount(0)
  const strip = page.locator('.wk-strip')
  const before = (await strip.boundingBox())!.y
  await expect(hint).toBeVisible()
  expect(Math.abs((await strip.boundingBox())!.y - before)).toBeLessThanOrEqual(1)

  // the check-in is done: no gap stays where its hint was
  due = false
  for (let i = 0; i < 2; i++) {
    await page.reload()
    await expect(lunch).toBeVisible()
    await expect.poll(async () => (await strip.boundingBox())!.y).toBeLessThan(before - 30)
  }
  expect((await strip.boundingBox())!.y).toBeLessThan(before - 30)
})
