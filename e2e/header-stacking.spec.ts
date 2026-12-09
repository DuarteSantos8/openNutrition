// The sticky food search fills the status-bar strip with a background that extends sat+4 above the
// search. Any content that can sit in that band must paint above the search's z-index 6, or the fill
// covers it (Android 0.3.2 cut the Settings title and the add-page meal pills).
import { expect, test } from '@playwright/test'

const setSafeArea = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    document.documentElement.style.setProperty('--sat', '24px')
    // The app's largest text size is 140%; use it so the title and pills are at their tallest.
    document.documentElement.style.fontSize = '140%'
  })

test('the status-bar fill stays behind the header and the add-page meal pills', async ({ page }) => {
  const r = await page.request.post('/api/v1/auth/register', {
    data: { email: `header-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Header' },
  })
  expect(r.status()).toBe(201)
  await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })

  await page.goto('/settings')
  // AppProvider renders its skeleton until /api/v1/me resolves; wait for the real layout.
  await expect(page.locator('.hdr h1')).toBeVisible()
  await expect(page.locator('.fb-search')).toBeVisible()
  await setSafeArea(page)
  const settings = await page.evaluate(() => {
    const hdr = document.querySelector<HTMLElement>('.hdr')!
    const h1 = document.querySelector<HTMLElement>('.hdr h1')!
    const search = document.querySelector<HTMLElement>('.fb-search')!
    const s = search.getBoundingClientRect()
    return {
      hdrZ: getComputedStyle(hdr).zIndex,
      searchZ: getComputedStyle(search).zIndex,
      searchPosition: getComputedStyle(search).position,
      h1Bottom: h1.getBoundingClientRect().bottom,
      fillTop: s.top - 4 - 24,
    }
  })
  expect(Number(settings.hdrZ)).toBeGreaterThan(Number(settings.searchZ))
  expect(settings.searchPosition).toBe('sticky')
  // The fill and the title do overlap geometrically; the header's stacking context is what keeps
  // the title visible.
  expect(settings.fillTop).toBeLessThan(settings.h1Bottom)

  await page.evaluate(() => window.scrollTo(0, 160))
  await page.waitForFunction(() => window.scrollY >= 160)
  const scrolled = await page.evaluate(() => {
    const hdr = document.querySelector<HTMLElement>('.hdr')!
    const search = document.querySelector<HTMLElement>('.fb-search')!
    return { hdrBottom: hdr.getBoundingClientRect().bottom, searchTop: search.getBoundingClientRect().top }
  })
  expect(scrolled.searchTop).toBeCloseTo(28, 0) // --sat 24 + 4
  expect(scrolled.hdrBottom).toBeLessThanOrEqual(0)

  await page.goto('/add')
  await expect(page.locator('.fs-where')).toBeVisible()
  await expect(page.locator('.fb-search')).toBeVisible()
  await setSafeArea(page)
  const add = await page.evaluate(() => {
    const where = document.querySelector<HTMLElement>('.fs-where')!
    const search = document.querySelector<HTMLElement>('.fb-search')!
    const s = search.getBoundingClientRect()
    return {
      whereZ: getComputedStyle(where).zIndex,
      searchZ: getComputedStyle(search).zIndex,
      whereBottom: where.getBoundingClientRect().bottom,
      fillTop: s.top - 4 - 24,
    }
  })
  expect(Number(add.whereZ)).toBeGreaterThan(Number(add.searchZ))
  expect(add.fillTop).toBeLessThan(add.whereBottom)
})
