import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { appConfig } from '@/db/schema'
import { call, freshDb, signUp } from '../helpers'
import { POST as importCsv } from '@/app/api/v1/admin/sources/import/route'
import { DELETE as deleteTable } from '@/app/api/v1/admin/sources/tables/[id]/route'
import { PATCH as toggle } from '@/app/api/v1/admin/sources/route'
import { GET as search } from '@/app/api/v1/foods/route'
import { GET as sources } from '@/app/api/v1/sources/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { POST as createRecipe } from '@/app/api/v1/recipes/route'
import { GET as getRecipe, PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { resetSourceSettingsCache } from '@/modules/sources/settings'
import { clearCsvPreviews } from '@/modules/sources/preview-tokens'
import { clearBarcodeCaches, lookupBarcode, upsertFoods } from '@/modules/foods/service'
import { delimiterOf, mapHeader, normalizeCsvRow, splitLine } from '@/modules/sources/csv'
import { resetRateLimits } from '@/server/ratelimit'

const URL_CSV = 'Name,kcal,Protein,Carbs,Fat\nTofu,144,15,3,8\nEdamame,121,12,9,5\n'
const fetchCalls = vi.hoisted(() => ({ n: 0 }))

// the page fetch is replaced here; the fetcher's own address checks have unit tests (recipe-import.test.ts)
vi.mock('@/server/publicFetch', async (orig) => {
  const real = await orig<typeof import('@/server/publicFetch')>()
  return {
    ...real,
    fetchPublicText: async (url: string) => {
      fetchCalls.n++
      if (url.includes('broken')) {
        const { HttpError } = await import('@/server/http')
        throw new HttpError(502, 'fetch_failed', 'Could not reach that page')
      }
      if (url.includes('huge')) {
        const { HttpError } = await import('@/server/http')
        throw new HttpError(413, 'too_large', 'That page is too large')
      }
      return { url, text: URL_CSV }
    },
  }
})

let h: Awaited<ReturnType<typeof freshDb>>
let admin: Awaited<ReturnType<typeof signUp>>
let alice: Awaited<ReturnType<typeof signUp>>

const FIELDS = { name: 'Test Table', license: 'CC-BY-4.0', attribution: 'Me', sourceUrl: 'https://example.test/table', per: 'g' }
const CSV = 'Name,kcal,Protein,Carbs,Fat\nIdli,132,4.5,27,0.4\nCoconut chutney,250,3,8,23\n'

function form(fields: Record<string, string>, file?: { name: string; text: string }) {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.append(k, v)
  if (file) f.append('file', new File([file.text], file.name, { type: 'text/csv' }))
  return f
}

const findNames = async (q: string) => (await call(search, 'GET', `/api/v1/foods?q=${encodeURIComponent(q)}`, { cookie: admin.cookie })).json.items.map((f: { name: string }) => f.name)

beforeAll(async () => {
  h = await freshDb()
  admin = await signUp('admin')
  alice = await signUp('alice')
})
afterAll(() => h.close())
beforeEach(async () => {
  resetRateLimits()
  fetchCalls.n = 0
  clearBarcodeCaches()
  clearCsvPreviews()
  await h.db.delete(appConfig).where(eq(appConfig.key, 'sources'))
  resetSourceSettingsCache()
})

describe('importing a CSV table from the app', () => {
  it('previews an uploaded file, then imports it and lists the table', async () => {
    const preview = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, tableId: 'ifct', dryRun: '1' }, { name: 'ifct.csv', text: CSV }),
    })
    expect(preview.status, JSON.stringify(preview.json)).toBe(200)
    expect(preview.json).toMatchObject({ dryRun: true, id: 'ifct', name: 'Test Table', rows: 2, foods: 2, skipped: 0, added: 2, updated: 0, sample: ['Idli', 'Coconut chutney'] })
    expect(await findNames('idli')).toHaveLength(0)

    const imported = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, tableId: 'ifct' }, { name: 'ifct.csv', text: CSV }),
    })
    expect(imported.status, JSON.stringify(imported.json)).toBe(201)
    expect(imported.json).toMatchObject({ dryRun: false, id: 'ifct', name: 'Test Table', rows: 2, imported: 2, skipped: 0, updated: 0 })
    expect(await findNames('idli')).toContain('Idli')

    const list = await (await sources()).json()
    expect(list.sources.find((s: { tableId?: string }) => s.tableId === 'ifct')).toEqual({
      id: 'csv:ifct',
      tableId: 'ifct',
      name: 'Test Table',
      live: false,
      enabled: true,
      count: 2,
      license: { id: 'CC-BY-4.0', name: 'CC-BY-4.0', url: 'https://example.test/table', attribution: 'Test Table: Me', redistributable: true },
    })

    const again = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, tableId: 'ifct', dryRun: '1' }, { name: 'ifct.csv', text: CSV }),
    })
    expect(again.json).toMatchObject({ added: 0, updated: 2 })
  })

  it('checks a link once, imports the checked bytes with its token, and reports links that fail', async () => {
    const checked = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Web Table', tableId: 'web', csvUrl: 'https://example.test/foods.csv', dryRun: '1' }),
    })
    expect(checked.status, JSON.stringify(checked.json)).toBe(200)
    expect(checked.json).toMatchObject({ dryRun: true, id: 'web', foods: 2, added: 2 })
    const token = checked.json.previewToken
    expect(typeof token).toBe('string')
    expect(fetchCalls.n).toBe(1)

    const r = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Web Table', tableId: 'web', csvUrl: 'https://example.test/foods.csv', previewToken: token }),
    })
    expect(r.status, JSON.stringify(r.json)).toBe(201)
    expect(r.json).toMatchObject({ id: 'web', imported: 2 })
    expect(await findNames('tofu')).toContain('Tofu')
    expect(fetchCalls.n).toBe(1)

    // the token is one-time and tied to the URL: importing again needs a fresh check
    const reused = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Web Table', tableId: 'web', csvUrl: 'https://example.test/foods.csv', previewToken: token }),
    })
    expect(reused.status).toBe(400)
    expect(reused.json.error.code).toBe('preview_expired')

    const broken = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Broken', tableId: 'broken', csvUrl: 'https://example.test/broken.csv', dryRun: '1' }),
    })
    expect(broken.status).toBe(502)
    expect(broken.json.error.code).toBe('fetch_failed')

    const huge = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Huge', tableId: 'huge', csvUrl: 'https://example.test/huge.csv', dryRun: '1' }),
    })
    expect(huge.status).toBe(413)
    expect(huge.json.error.code).toBe('too_large')
  })

  it('keeps non-Latin foods apart when the CSV has no id column', async () => {
    const fields = { name: '中文食物表', license: 'CC-BY-4.0', per: 'g' }
    const csv = 'name,kcal\n米饭,130\n鸡蛋,155\n'
    const preview = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...fields, dryRun: '1' }, { name: 'zh.csv', text: csv }) })
    expect(preview.status, JSON.stringify(preview.json)).toBe(200)
    expect(preview.json).toMatchObject({ foods: 2, added: 2, sample: ['米饭', '鸡蛋'] })
    const imported = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form(fields, { name: 'zh.csv', text: csv }) })
    expect(imported.status, JSON.stringify(imported.json)).toBe(201)
    expect(imported.json).toMatchObject({ imported: 2 })
    const list = await (await sources()).json()
    expect(list.sources.find((s: { name: string }) => s.name === '中文食物表')).toMatchObject({ count: 2 })
  })

  it('replaces a legacy empty-slug row when a table is re-imported', async () => {
    const head = 'name,kcal'
    const map = mapHeader(splitLine(head, delimiterOf(head)))
    const old = normalizeCsvRow(splitLine('旧菜,50', ','), map, { id: 'zh', name: 'Old Table', license: 'CC-BY-4.0', attribution: '', per: 'g' }, false)!
    await upsertFoods(h.db, [{ ...old, sourceId: 'zh:' }])
    const imported = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Old Table', tableId: 'zh' }, { name: 'zh.csv', text: 'name,kcal\n米饭,130\n鸡蛋,155\n' }),
    })
    expect(imported.status, JSON.stringify(imported.json)).toBe(201)
    const list = await (await sources()).json()
    expect(list.sources.find((s: { tableId?: string }) => s.tableId === 'zh')).toMatchObject({ count: 2 })
  })

  it('removes a barcode moved away from a food on re-import', async () => {
    const x = '3017620422003'
    const y = '5449000000996'
    const header = 'Name,kcal,Protein,Carbs,Fat,Barcode\n'
    const first = header + `Move A,200,20,10,5,${x}\nMove B,100,1,,,${y}\n`
    const second = header + `Move A,200,20,10,5,${y}\nMove B,100,1,,,${x}\n`
    expect((await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Moving', tableId: 'move' }, { name: 'move.csv', text: first }) })).status).toBe(201)
    expect((await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Moving', tableId: 'move' }, { name: 'move.csv', text: second }) })).status).toBe(201)
    const found = await lookupBarcode(h.db, admin.id, x)
    expect(found.status).toBe('found')
    if (found.status === 'found') expect(found.food.name).toBe('Move B')
  })

  it('strips NUL from CSV row ids before de-duplicating and mapping barcodes', async () => {
    const code = '3017620422010'
    const csv = `id,name,kcal,Barcode\nnu\0lid,Nul first,100,${code}\n`
    const preview = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Nul Table', tableId: 'nul', dryRun: '1' }, { name: 'nul.csv', text: csv }),
    })
    expect(preview.status, JSON.stringify(preview.json)).toBe(200)
    expect(preview.json).toMatchObject({ foods: 1, added: 1 })
    const imported = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Nul Table', tableId: 'nul' }, { name: 'nul.csv', text: csv }),
    })
    expect(imported.status, JSON.stringify(imported.json)).toBe(201)
    expect(imported.json).toMatchObject({ imported: 1 })

    // two rows whose ids differ only by a NUL are the same row: no duplicate-key failure, last wins
    const pair = `id,name,kcal,Barcode\nnum\0dup,First row,100,${code}\nnumdup,Second row,110,5449000000989\n`
    const dedupedPreview = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Nul Dedupe', tableId: 'nuld', dryRun: '1' }, { name: 'nuld.csv', text: pair }),
    })
    expect(dedupedPreview.status, JSON.stringify(dedupedPreview.json)).toBe(200)
    expect(dedupedPreview.json).toMatchObject({ foods: 1, added: 1 })
    const deduped = await call(importCsv, 'POST', '/x', {
      cookie: admin.cookie,
      body: form({ ...FIELDS, name: 'Nul Dedupe', tableId: 'nuld' }, { name: 'nuld.csv', text: pair }),
    })
    expect(deduped.status, JSON.stringify(deduped.json)).toBe(201)
    expect(deduped.json).toMatchObject({ imported: 1 })

    const found = await lookupBarcode(h.db, admin.id, code)
    expect(found.status).toBe('found')
    if (found.status === 'found') expect(found.food.name).toBe('Nul first')
  })

  it('refuses non-admins and bad uploads with 4xx', async () => {
    const denied = await call(importCsv, 'POST', '/x', { cookie: alice.cookie, body: form({ ...FIELDS }, { name: 'a.csv', text: CSV }) })
    expect(denied.status).toBe(403)

    const neither = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, tableId: 'x1' }) })
    expect(neither.status).toBe(400)
    expect(neither.json.error.code).toBe('choose_source')

    const noName = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, tableId: 'x2' }, { name: 'a.csv', text: 'kcal,Protein\n10,2\n' }) })
    expect(noName.status).toBe(400)
    expect(noName.json.error.code).toBe('csv_no_name')

    const noRows = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, tableId: 'x3', dryRun: '1' }, { name: 'a.csv', text: 'Name,kcal,Protein\n' }) })
    expect(noRows.status).toBe(400)
    expect(noRows.json.error.code).toBe('csv_no_rows')

    const badId = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, tableId: 'Bad_ID' }, { name: 'a.csv', text: CSV }) })
    expect(badId.status).toBe(400)
    expect(badId.json.error.code).toBe('invalid_table_id')

    const badSource = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, tableId: 'x4', sourceUrl: 'javascript:alert(1)' }, { name: 'a.csv', text: CSV }) })
    expect(badSource.status).toBe(400)
    expect(badSource.json.error.code).toBe('bad_url')
  })

  it('switches one imported table off and on without touching another', async () => {
    await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'One', tableId: 't1' }, { name: 't1.csv', text: 'Name,kcal\nAlpha bar,100\n' }) })
    await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Two', tableId: 't2' }, { name: 't2.csv', text: 'Name,kcal\nBeta bar,120\n' }) })
    expect(await findNames('alpha')).toContain('Alpha bar')

    const off = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: admin.cookie, body: { id: 'csv:t1', enabled: false } })
    expect(off.status).toBe(200)
    expect(await findNames('alpha')).not.toContain('Alpha bar')
    expect(await findNames('beta')).toContain('Beta bar')
    const list = await (await sources()).json()
    expect(list.sources.find((s: { tableId?: string }) => s.tableId === 't1')).toMatchObject({ enabled: false })

    const on = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: admin.cookie, body: { id: 'csv:t1', enabled: true } })
    expect(on.status).toBe(200)
    expect(await findNames('alpha')).toContain('Alpha bar')
  })

  it('deletes a table, hides it from the list and keeps logged days', async () => {
    await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Doomed', tableId: 'del', license: 'L'.repeat(120), attribution: 'A'.repeat(240) }, { name: 'del.csv', text: 'Name,kcal,Protein\nGamma stew,200,20\n' }) })
    const found = await call(search, 'GET', '/api/v1/foods?q=gamma', { cookie: admin.cookie })
    const id = found.json.items[0].id
    const logged = await call(addEntry, 'POST', '/api/v1/diary/entries', {
      cookie: admin.cookie,
      body: { date: '2026-10-02', mealSlot: 'dinner', foodId: id, amount: 100, unit: 'g' },
    })
    expect(logged.status).toBe(201)
    const rec = await call(createRecipe, 'POST', '/x', {
      cookie: admin.cookie,
      body: { name: 'Stew bowl', servings: 1, ingredients: [{ foodId: id, amount: 100, unit: 'g' }] },
    })
    expect(rec.status, JSON.stringify(rec.json)).toBe(201)
    const recipeId = rec.json.recipe.id
    const switchedOff = await call(toggle, 'PATCH', '/api/v1/admin/sources', { cookie: admin.cookie, body: { id: 'csv:del', enabled: false } })
    expect(switchedOff.status).toBe(200)

    const del = await call(deleteTable, 'DELETE', '/x', { cookie: admin.cookie, params: { id: 'del' } })
    expect(del.status).toBe(200)
    expect(del.json).toEqual({ id: 'del', deleted: 1 })
    expect(await findNames('gamma')).not.toContain('Gamma stew')
    const list = await (await sources()).json()
    expect(list.sources.some((s: { tableId?: string }) => s.tableId === 'del')).toBe(false)
    const d = await call(day, 'GET', '/api/v1/diary/2026-10-02', { cookie: admin.cookie, params: { date: '2026-10-02' } })
    const dayNames = (d.json.meals as { entries: { name: string }[] }[]).flatMap((m) => m.entries.map((e) => e.name))
    expect(dayNames).toContain('Gamma stew')

    // a recipe keeps the deleted food's snapshot when it is edited and saved again
    const saved = (await call(getRecipe, 'GET', '/x', { cookie: admin.cookie, params: { id: recipeId } })).json.recipe
    expect(saved.ingredients[0].foodId).toBeNull()
    expect(saved.ingredients[0].name).toBe('Gamma stew')
    const renamed = await call(putRecipe, 'PUT', '/x', {
      cookie: admin.cookie,
      params: { id: recipeId },
      body: { name: 'Stew bowl renamed', servings: 1, ingredients: [{ foodId: null, amount: 100, unit: 'g', snapshot: saved.ingredients[0].snapshot }] },
    })
    expect(renamed.status, JSON.stringify(renamed.json)).toBe(200)
    expect(renamed.json.recipe.ingredients).toHaveLength(1)
    expect(renamed.json.recipe.ingredients[0].name).toBe('Gamma stew')

    // deleting a switched-off table forgets its switch, so importing it again starts switched on
    const again = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Doomed', tableId: 'del' }, { name: 'del.csv', text: 'Name,kcal,Protein\nGamma stew,200,20\n' }) })
    expect(again.status).toBe(201)
    const relisted = await (await sources()).json()
    expect(relisted.sources.find((s: { tableId?: string }) => s.tableId === 'del')).toMatchObject({ enabled: true })
    expect(await findNames('gamma')).toContain('Gamma stew')
  })

  it('keeps a recipe save when the catalogue food is deleted while the editor is open', async () => {
    await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Vanishing', tableId: 'vanish' }, { name: 'vanish.csv', text: 'Name,kcal,Protein\nDelta soup,180,12\n' }) })
    const [food] = (await call(search, 'GET', '/api/v1/foods?q=delta', { cookie: admin.cookie })).json.items
    const rec = await call(createRecipe, 'POST', '/x', {
      cookie: admin.cookie,
      body: { name: 'Delta bowl', servings: 1, ingredients: [{ foodId: food.id, amount: 100, unit: 'g' }] },
    })
    expect(rec.status, JSON.stringify(rec.json)).toBe(201)
    const recipeId = rec.json.recipe.id
    const saved = (await call(getRecipe, 'GET', '/x', { cookie: admin.cookie, params: { id: recipeId } })).json.recipe
    const snapshot = { ...saved.ingredients[0].snapshot, name: 'Delta soup', brand: null, source: 'csv' }
    expect((await call(deleteTable, 'DELETE', '/x', { cookie: admin.cookie, params: { id: 'vanish' } })).status).toBe(200)

    // the editor still holds the deleted food's id; the snapshot it sends with it keeps the save
    const put = await call(putRecipe, 'PUT', '/x', {
      cookie: admin.cookie,
      params: { id: recipeId },
      body: { name: 'Delta bowl renamed', servings: 1, ingredients: [{ foodId: food.id, amount: 100, unit: 'g', snapshot }] },
    })
    expect(put.status, JSON.stringify(put.json)).toBe(200)
    expect(put.json.recipe.ingredients[0]).toMatchObject({ foodId: null, amount: 100, unit: 'g', name: 'Delta soup' })

    // without a snapshot a stale id is still a not-found, as before
    const bare = await call(putRecipe, 'PUT', '/x', {
      cookie: admin.cookie,
      params: { id: recipeId },
      body: { name: 'Delta bowl renamed', servings: 1, ingredients: [{ foodId: food.id, amount: 100, unit: 'g' }] },
    })
    expect(bare.status).toBe(404)
  })

  it('accepts a stored food with many servings when the recipe editor sends its snapshot', async () => {
    await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Many', tableId: 'many' }, { name: 'many.csv', text: 'Name,kcal\nMany-portion food,100\n' }) })
    const [food] = (await call(search, 'GET', '/api/v1/foods?q=many-portion', { cookie: admin.cookie })).json.items
    const servings = Array.from({ length: 21 }, (_, i) => ({ id: `p${i}`, label: `portion ${i + 1}`, quantity: (i + 1) * 10, unit: 'g' }))
    const rec = await call(createRecipe, 'POST', '/x', {
      cookie: admin.cookie,
      body: {
        name: 'Many bowl', servings: 1,
        ingredients: [{ foodId: food.id, amount: 100, unit: 'g', snapshot: { name: 'Many-portion food', brand: null, source: 'csv', basisUnit: 'g', nutrients: { energy: 100 }, servings } }],
      },
    })
    expect(rec.status, JSON.stringify(rec.json)).toBe(201)
    expect(rec.json.recipe.ingredients[0].foodId).toBe(food.id)
  })

  it('keeps long CSV fields in a recipe snapshot after the table is deleted', async () => {
    const longId = 'id-' + 'x'.repeat(150)
    const longName = 'Long ' + '名'.repeat(598)
    const longBrand = 'B'.repeat(400)
    const longServing = 'S'.repeat(250)
    const csv = `id,name,brand,serving,serving_name,kcal\n${longId},${longName},${longBrand},10,${longServing},100\n`
    const imported = await call(importCsv, 'POST', '/x', { cookie: admin.cookie, body: form({ ...FIELDS, name: 'Long Table', tableId: 'long' }, { name: 'long.csv', text: csv }) })
    expect(imported.status, JSON.stringify(imported.json)).toBe(201)
    const [food] = (await call(search, 'GET', '/api/v1/foods?q=Long', { cookie: admin.cookie })).json.items
    const rec = await call(createRecipe, 'POST', '/x', { cookie: admin.cookie, body: { name: 'Long bowl', servings: 1, ingredients: [{ foodId: food.id, amount: 100, unit: 'g' }] } })
    expect(rec.status, JSON.stringify(rec.json)).toBe(201)
    const recipeId = rec.json.recipe.id
    expect((await call(deleteTable, 'DELETE', '/x', { cookie: admin.cookie, params: { id: 'long' } })).status).toBe(200)
    const saved = (await call(getRecipe, 'GET', '/x', { cookie: admin.cookie, params: { id: recipeId } })).json.recipe
    const ing = saved.ingredients[0]
    expect(ing.snapshot).toMatchObject({ name: longName, brand: longBrand, sourceId: 'long:' + longId })
    expect(ing.snapshot.servings[0].label).toBe(longServing)
    const put = await call(putRecipe, 'PUT', '/x', {
      cookie: admin.cookie,
      params: { id: recipeId },
      body: { name: 'Long bowl renamed', servings: 1, ingredients: [{ foodId: null, amount: 100, unit: 'g', snapshot: ing.snapshot }] },
    })
    expect(put.status, JSON.stringify(put.json).slice(0, 500)).toBe(200)
    expect(put.json.recipe.ingredients[0].snapshot.name).toBe(longName)
  })
})
