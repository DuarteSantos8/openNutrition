// Every language but English is a file of its own. When it does not arrive, the app opens in English all the
// same, and changes over once the file is there.
import { expect, test, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

// a sentence that is only in the German file
const GERMAN = 'Bei {meal} eintragen'

async function account(page: Page) {
  await page.request.post('/api/v1/auth/register', { data: { email: `language-${Date.now()}@example.test`, password: 'correct horse battery staple', displayName: 'Language' } })
  await page.request.patch('/api/v1/me', { data: { locale: 'de', settings: { onboarded: true, gettingStartedDone: true, seenNews: '2026-12-22' } } })
}

test('the app opens although its language cannot be loaded, and catches up', async ({ page }) => {
  await account(page)
  let lost = true
  let kept = 0
  await page.route(/\.js(\?|$)/, async (route) => {
    const res = await route.fetch()
    if (lost && (await res.text()).includes(GERMAN)) {
      kept++
      return route.abort()
    }
    return route.fulfill({ response: res })
  })
  await page.goto('/')
  // not the heading: that one is in the picture shown while loading, too
  await expect(page.getByText('Nothing logged yet')).toBeVisible()
  expect(kept).toBeGreaterThan(0)
  lost = false
  await expect(page.getByText('Noch nichts eingetragen')).toBeVisible({ timeout: 20_000 })
})

test('a language that takes its time is waited for: no English in between', async ({ page }) => {
  await account(page)
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.innerText.includes('Nothing logged yet')) (window as unknown as { english: boolean }).english = true
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await page.route(/\.js(\?|$)/, async (route) => {
    const res = await route.fetch()
    if ((await res.text()).includes(GERMAN)) await new Promise((ok) => setTimeout(ok, 3000))
    await route.fulfill({ response: res })
  })
  await page.goto('/')
  await expect(page.getByText('Noch nichts eingetragen')).toBeVisible({ timeout: 20_000 })
  expect(await page.evaluate(() => (window as unknown as { english?: boolean }).english ?? false)).toBe(false)
})

test.describe('signed out, with a German browser', () => {
  test.use({ locale: 'de-CH' })
  test('the sign-in page never shows English first', async ({ page }) => {
    await page.route(/\.js(\?|$)/, async (route) => {
      const res = await route.fetch()
      await new Promise((ok) => setTimeout(ok, 1000))
      await route.fulfill({ response: res })
    })
    await page.goto('/login', { waitUntil: 'commit' })
    const seen = new Set<string>()
    await expect(async () => {
      for (const h of await page.locator('h1:visible').allInnerTexts()) seen.add(h)
      expect([...seen].join()).toContain('Willkommen')
    }).toPass({ intervals: [50], timeout: 25_000 })
    expect([...seen]).toHaveLength(1)
  })
})
