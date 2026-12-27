// The app tour (components/Tour.tsx): offered once after the first setup, Next / Back / Skip, run
// again from Settings, a tutorial that logs only on the user's own tap, and the one-time motion
// hints (a diary row peeks sideways, the overview card nudges) that play once and never twice.
import { expect, test, type Page } from '@playwright/test'

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const password = 'correct horse battery staple'

async function account(page: Page, name: string, { onboarded = true } = {}) {
  const r = await page.request.post('/api/v1/auth/register', { data: { email: `${name}-${Date.now()}@example.test`, password, displayName: 'Tour' } })
  expect(r.status()).toBe(201)
  if (onboarded) await page.request.patch('/api/v1/me', { data: { settings: { onboarded: true } } })
  const today = iso(new Date())
  await page.request.put('/api/v1/me/targets', { data: { effectiveFrom: today, targets: { energy: 2400, protein: 150, carbohydrate: 260, fat: 75 } } })
  await page.request.post('/api/v1/diary/entries', { data: { date: today, mealSlot: 'breakfast', custom: { name: 'Porridge', nutrients: { energy: 600, protein: 30, carbohydrate: 80, fat: 15 } }, amount: 1, unit: 'serving', sourceKind: 'custom' } })
}

const stop = (page: Page) => page.locator('.tour[data-step]')
const card = (page: Page) => page.locator('.tour-card')

test.describe('app tour', () => {
  test.describe.configure({ mode: 'serial' })
  let page: Page
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage()
    await account(page, 'tour', { onboarded: false })
  })
  test.afterAll(async () => page.close())

  test('offered once after the first setup; Next, Back and Skip', async () => {
    await page.goto('/welcome')
    await page.getByRole('button', { name: "Let's go" }).click()
    await page.getByRole('button', { name: /^Stay where I am/ }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Skip the targets' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Finish setup' }).click()
    await page.getByRole('button', { name: 'Look around first' }).click()

    const offer = page.getByRole('dialog', { name: 'Want a 1-minute tour?' })
    await expect(offer).toBeVisible()
    await offer.getByRole('button', { name: 'Show me' }).click()

    await expect(stop(page)).toHaveAttribute('data-step', 'rings')
    await expect(card(page)).toContainText('Step 1 of 8')
    await expect(card(page)).toContainText('Your day in rings')
    await expect(page.getByTestId('tour-hole')).toBeVisible()
    await card(page).getByRole('button', { name: 'Next' }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'week')
    await card(page).getByRole('button', { name: 'Back' }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'rings')
    for (const id of ['week', 'track', 'where']) {
      await card(page).getByRole('button', { name: 'Next' }).click()
      await expect(stop(page)).toHaveAttribute('data-step', id)
    }
    // the tour went to Add food by itself, and points at the meal and day pills
    await expect(page).toHaveURL(/\/add/)
    await expect(card(page)).toContainText('Which meal, which day')
    // the dimmed screen takes no taps: the search field under it is not reached
    await card(page).getByRole('button', { name: 'Skip', exact: true }).click()
    await expect(stop(page)).toHaveCount(0)
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('on-tour') ?? '{}').done)).toBeGreaterThan(0)

    // never offered again on this device
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(page.locator('.tour')).toHaveCount(0)
  })

  test('runs again from Settings, start to end', async () => {
    await page.goto('/settings')
    await page.getByPlaceholder('Search settings').fill('tutorials')
    await page.getByRole('link', { name: 'Tutorials' }).first().click()
    await expect(page).toHaveURL(/\/settings\/tutorials/)
    await page.getByRole('button', { name: /App tour/ }).click()
    await expect(page).toHaveURL(/\/$|\/\?/)
    await expect(stop(page)).toHaveAttribute('data-step', 'rings')
    const seen: string[] = []
    for (let n = 0; n < 15; n++) {
      const id = await stop(page).getAttribute('data-step')
      seen.push(id!)
      if (id === 'done') break
      await card(page).getByRole('button', { name: 'Next' }).click()
      await expect(stop(page)).not.toHaveAttribute('data-step', id!)
    }
    expect(seen).toEqual(['rings', 'week', 'track', 'where', 'search', 'stats', 'look', 'done'])
    await expect(card(page).getByRole('group', { name: 'Tutorials' }).getByRole('button')).toHaveCount(3)
    await card(page).getByRole('button', { name: "Let's go" }).click()
    await expect(page.locator('.tour')).toHaveCount(0)
    await expect(page).toHaveURL(/\/$/)
  })

  test('the meal tutorial logs only on the user\'s own tap', async () => {
    await page.goto('/settings/tutorials')
    await page.getByRole('button', { name: /Log your first meal/ }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-intro')
    await card(page).getByRole('button', { name: 'Next' }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-search')
    await expect(page).toHaveURL(/\/add/)
    // the way on is the app's own search, so the card has no Next that walks past it
    await expect(card(page).getByRole('button', { name: 'Next' })).toHaveCount(0)
    // the screen is the user's: type and pick
    await page.getByPlaceholder('Search foods and brands').fill('oats rolled')
    await page.locator('button.lrow', { hasText: 'Oats' }).first().click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-amount')
    await card(page).getByRole('button', { name: 'Next' }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-log')
    const before = (await (await page.request.get(`/api/v1/diary/${iso(new Date())}`)).json()).meals.flatMap((m: { entries: unknown[] }) => m.entries).length
    await page.waitForTimeout(800)
    // nothing logged by the tour itself
    expect((await (await page.request.get(`/api/v1/diary/${iso(new Date())}`)).json()).meals.flatMap((m: { entries: unknown[] }) => m.entries).length).toBe(before)
    // closed without logging: back to the search, nothing to celebrate
    await expect(card(page).getByRole('button', { name: 'Next' })).toHaveCount(0)
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await expect(stop(page)).toHaveAttribute('data-step', 'm-search')
    await page.locator('button.lrow', { hasText: 'Oats' }).first().click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-amount')
    await card(page).getByRole('button', { name: 'Next' }).click()
    await page.getByRole('dialog').getByRole('button', { name: /^Log/ }).click()
    await expect(stop(page)).toHaveAttribute('data-step', 'm-done')
    expect((await (await page.request.get(`/api/v1/diary/${iso(new Date())}`)).json()).meals.flatMap((m: { entries: unknown[] }) => m.entries).length).toBe(before + 1)
    await card(page).getByRole('button', { name: 'Done' }).click()
    await expect(page.locator('.tour')).toHaveCount(0)
    // and there it is
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('button.lrow', { hasText: 'Oats' }).first()).toBeVisible()
    await page.goto('/settings/tutorials')
    await expect(page.getByRole('button', { name: /Log your first meal/ }).getByRole('img', { name: 'Seen' })).toBeVisible()
  })
})

test('the recipe tutorial: every step as told ends with the recipe in the list', async ({ page }) => {
  await account(page, 'tour-recipe')
  await page.goto('/settings')
  await page.getByPlaceholder('Search settings').fill('tutorials')
  await page.getByRole('link', { name: 'Tutorials' }).first().click()
  await page.getByRole('button', { name: /Make a recipe/ }).click()
  const next = card(page).getByRole('button', { name: 'Next' })
  await next.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-name')
  await expect(next).toBeDisabled()
  await page.locator('#r-name').fill('Tour porridge')
  await next.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-servings')
  await next.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-link')
  await next.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-add')
  await expect(next).toHaveCount(0)
  const add = page.getByRole('button', { name: 'Add ingredient' })
  // closed without picking: asked again
  await add.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-pick')
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await expect(stop(page)).toHaveAttribute('data-step', 'r-add')
  await add.click()
  const picker = page.locator('.sheet[role=dialog]')
  await picker.getByRole('searchbox').or(picker.getByRole('textbox')).first().fill('oats rolled')
  await picker.locator('button.lrow', { hasText: 'Oats' }).first().click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-more')
  // the new ingredient's amount is on screen
  await expect(page.locator('[data-tour="recipe-ing"]').getByRole('textbox', { name: 'Amount' })).toBeInViewport()
  await next.click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-save')
  await page.locator('[data-tour="recipe-save"]').click()
  await expect(stop(page)).toHaveAttribute('data-step', 'r-done')
  await card(page).getByRole('button', { name: 'Done' }).click()
  await expect(page).toHaveURL(/\/add/)
  await expect(page.getByText('Tour porridge')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('on-tour') ?? '{}').tutorials.recipe)).toBeGreaterThan(0)
})

test('the supplement tutorial: closing the sheet adds nothing and says so, the green button does', async ({ page }) => {
  await account(page, 'tour-supps')
  await page.request.post('/api/v1/supplements', { data: { name: 'Tour zinc', category: 'mineral', form: 'capsule', servingQuantity: 1, servingUnit: 'capsule', ingredients: [{ name: 'Zinc', amount: 5, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'zinc' }] } })
  await page.goto('/settings/tutorials')
  await page.getByRole('button', { name: /Set up supplements/ }).click()
  await card(page).getByRole('button', { name: 'Next' }).click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-add')
  const pick = async () => {
    await page.locator('[data-tour="supp-add"]').click()
    await expect(stop(page)).toHaveAttribute('data-step', 's-find')
    const find = page.locator('.sheet[role=dialog]')
    await find.getByRole('searchbox').or(find.getByRole('textbox')).first().fill('Tour zinc')
    await find.locator('button.lrow, .lrow.tap', { hasText: 'Tour zinc' }).first().click()
    await expect(page.getByRole('dialog', { name: 'Tour zinc' })).toBeVisible()
  }
  await pick()
  const save = page.locator('[data-tour="supp-save"]')
  await expect(save).toHaveClass(/primary/)
  // the card is off the buttons
  await save.scrollIntoViewIfNeeded()
  await expect.poll(async () => { const c = (await card(page).boundingBox())!, b = (await save.boundingBox())!; return c.y + c.height <= b.y || b.y + b.height <= c.y }).toBe(true)
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await expect(stop(page)).toHaveAttribute('data-step', 's-add')
  await pick()
  await save.click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-stack')
  await card(page).getByRole('button', { name: 'Next' }).click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-today')
  await card(page).getByRole('button', { name: 'Next' }).click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-done')
  await card(page).getByRole('button', { name: 'Done' }).click()
  await expect(page.locator('.tour')).toHaveCount(0)
})

test('the supplement tutorial: one\'s own by name, one already on the stack, and a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await account(page, 'tour-supps2')
  for (const name of ['Tour iron', 'Tour iron plus']) {
    const { supplement } = await (await page.request.post('/api/v1/supplements', { data: { name, category: 'mineral', form: 'capsule', servingQuantity: 1, servingUnit: 'capsule', ingredients: [{ name: 'Iron', amount: 5, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'iron' }] } })).json()
    if (name === 'Tour iron plus') await page.request.post('/api/v1/stack', { data: { supplementId: supplement.id, schedule: [], countsTowardTotals: true } })
  }
  await page.goto('/settings/tutorials')
  await page.getByRole('button', { name: /Set up supplements/ }).click()
  await card(page).getByRole('button', { name: 'Next' }).click()
  await page.locator('[data-tour="supp-add"]').click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-find')
  await page.getByRole('link', { name: /Add your own supplement/ }).or(page.getByRole('button', { name: /Add your own supplement/ })).first().click()
  await expect(page).toHaveURL(/supplements\/new/)
  await page.waitForTimeout(1200)
  await expect(page).toHaveURL(/supplements\/new/)
  await expect(page.locator('.tour-card')).toHaveCount(0)

  await page.goto('/settings/tutorials')
  await page.getByRole('button', { name: /Set up supplements/ }).click()
  await card(page).getByRole('button', { name: 'Next' }).click()
  await page.locator('[data-tour="supp-add"]').click()
  const find = page.locator('.sheet[role=dialog]')
  await find.getByRole('searchbox').or(find.getByRole('textbox')).first().fill('Tour iron')
  const hit = find.locator('button.lrow, .lrow.tap', { hasText: 'Tour iron plus' }).first()
  await expect(hit).toBeVisible()
  // the last hit can be brought out from under the bar
  await expect.poll(async () => {
    // again each time: the room under the list comes only once the bar has been measured
    await find.evaluate((e) => e.scrollTo(0, e.scrollHeight))
    const c = (await page.locator('.tour-card').boundingBox())!, b = (await hit.boundingBox())!; return b.y + b.height <= c.y
  }).toBe(true)
  await hit.click()
  await page.locator('[data-tour="supp-save"]').click()
  await expect(stop(page)).toHaveAttribute('data-step', 's-stack')
})

test('Skip closes the tutorial, not the food that was just picked', async ({ page }) => {
  await account(page, 'tour-skip')
  await page.goto('/settings/tutorials')
  await page.getByRole('button', { name: /Log your first meal/ }).click()
  await card(page).getByRole('button', { name: 'Next' }).click()
  await page.getByPlaceholder('Search foods and brands').fill('oats rolled')
  await page.locator('button.lrow', { hasText: 'Oats' }).first().click()
  await expect(stop(page)).toHaveAttribute('data-step', 'm-amount')
  await card(page).getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(page.locator('.tour')).toHaveCount(0)
  await expect(page.locator('[data-tour="food-log"]')).toBeVisible()
})

test.describe('motion hints', () => {
  test.use({ reducedMotion: 'no-preference' })
  test('a diary row peeks and the overview nudges, once and not twice', async ({ page }) => {
    await account(page, 'peek')
    await page.goto('/')
    // the overview card nudges once sideways; the first entry, once well on screen, slides a
    // little each way and springs back
    await expect(page.locator('[data-tour="overview"][data-nudging]')).toHaveCount(1, { timeout: 8000 })
    await page.locator('.swrow').first().scrollIntoViewIfNeeded()
    await page.mouse.wheel(0, 200)
    await expect(page.locator('.swrow.swpeek')).toHaveCount(1, { timeout: 8000 })
    await expect(page.locator('.swrow.swpeek')).toHaveCount(0, { timeout: 5000 })
    expect(await page.evaluate(() => [localStorage.getItem('on-peek:entry'), localStorage.getItem('on-peek:day')])).toEqual(['1', '1'])
    // not twice: a new visit plays nothing
    await page.reload()
    await expect(page.locator('.swrow')).not.toHaveCount(0)
    const again = await page.waitForSelector('.swrow.swpeek, [data-nudging]', { timeout: 3500 }).then(() => true, () => false)
    expect(again).toBe(false)
  })
  test('with reduced motion nothing moves and nothing is used up', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await account(page, 'still')
    await page.goto('/')
    await expect(page.locator('.swrow')).not.toHaveCount(0)
    await page.waitForTimeout(2500)
    await expect(page.locator('.swrow.swpeek, [data-nudging]')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('on-peek:entry'))).toBeNull()
  })
})
