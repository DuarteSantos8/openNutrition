import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { supplementIngredients, supplements } from '@/db/schema'
import { call, freshDb, runMigration, signUp } from '../helpers'
import { GET as search, POST as create } from '@/app/api/v1/supplements/route'
import { DELETE as delSupp, GET as getSupp, PUT as putSupp } from '@/app/api/v1/supplements/[id]/route'
import { GET as byBarcode } from '@/app/api/v1/supplements/barcode/[code]/route'
import { GET as stack, POST as addStack } from '@/app/api/v1/stack/route'
import { PATCH as patchStack } from '@/app/api/v1/stack/[id]/route'
import { GET as intakes, POST as logIntake } from '@/app/api/v1/intakes/route'
import { DELETE as delIntake } from '@/app/api/v1/intakes/[id]/route'
import { GET as ringsRoute } from '@/app/api/v1/analytics/rings/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { normalizeDsldLabel } from '@/modules/sources/dsld'
import { upsertFoods } from '@/modules/foods/service'
import { upsertSupplements } from '@/modules/supplements/service'

const label = (id: string) => normalizeDsldLabel(JSON.parse(readFileSync(new URL(`../../seed/dsld/${id}.json`, import.meta.url), 'utf8')))!

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let chinese: Awaited<ReturnType<typeof signUp>>
let wheyId: string, d3Id: string, mgCatalogId: string, caseinId: string, fishOilId: string, plantId: string, creatineId: string, vitaminCId: string

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  chinese = await signUp('chinese')
  const { PATCH: patchMe } = await import('@/app/api/v1/me/route')
  await call(patchMe, 'PATCH', '/x', { cookie: chinese.cookie, body: { locale: 'zh-Hans' } })
  ;[wheyId, d3Id, mgCatalogId, caseinId, fishOilId, plantId, creatineId, vitaminCId] = await upsertSupplements(h.db, [label('258811'), label('62813'), label('204235'), label('79900'), label('178317'), label('258877'), label('245197'), label('73206')])
})
afterAll(() => h.close())

const D = '2026-10-06' // a Tuesday

describe('catalogue', () => {
  it('searches the catalogue and finds by barcode', async () => {
    const r = await call(search, 'GET', '/api/v1/supplements?q=whey', { cookie: alice.cookie })
    expect(r.json.items[0].id).toBe(wheyId)
    expect(r.json.items[0].ingredients.find((i: { name: string }) => i.name === 'Protein').elementalAmount).toBe(20)
    const mg = await call(getSupp, 'GET', '/x', { cookie: alice.cookie, params: { id: mgCatalogId } })
    const b = await call(byBarcode, 'GET', '/x', { cookie: alice.cookie, params: { code: mg.json.supplement.barcode } })
    expect(b.json.supplement.id).toBe(mgCatalogId)
  })
  it('converts vitamin D IU (the one form-independent IU) and marks it calculated', async () => {
    const r = await call(getSupp, 'GET', '/x', { cookie: alice.cookie, params: { id: d3Id } })
    const d = r.json.supplement.ingredients.find((i: { nutrientCode: string }) => i.nutrientCode === 'vitamin_d')
    expect(d.amount).toBe(2000)
    expect(d.unit).toBe('IU')
    expect(d.elementalAmount).toBe(50)
    expect(d.elementalSource).toBe('calculated')
  })
  it('catalogue records are read-only', async () => {
    const r = await call(putSupp, 'PUT', '/x', { cookie: alice.cookie, params: { id: wheyId }, body: { name: 'x', category: 'other', form: 'other', servingQuantity: 1, servingUnit: 'g', ingredients: [] } })
    expect(r.status).toBe(403)
  })
  it('rolls back a failed ingredient replace instead of losing the old rows', async () => {
    const before = await h.db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, wheyId))
    const broken = label('258811')
    broken.name = 'Broken'
    broken.ingredients = [{ name: null }] as never
    await expect(upsertSupplements(h.db, [broken])).rejects.toThrow()
    const after = await h.db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, wheyId))
    expect(after).toHaveLength(before.length)
    const [s] = await h.db.select().from(supplements).where(eq(supplements.id, wheyId))
    expect(s.name).not.toBe('Broken')
  })
})

describe('Chinese search terms', () => {
  const searchZh = (q: string) => call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent(q)}`, { cookie: chinese.cookie })
  const ids = (r: { json: { items: { id: string }[] } }) => r.json.items.map((x) => x.id)

  it('finds protein sources by their Chinese names without collapsing them', async () => {
    // the D3 product now carries its Chinese name; 维生素c must not reach it through fuzzy similarity
    const d3 = label('62813')
    d3.names = { 'zh-Hans': '维生素 D3 2,000 IU' }
    await upsertSupplements(h.db, [d3])
    // the words are not adjacent, so 植物蛋白 must match them one by one, not as one phrase
    await h.db.update(supplements).set({ name: 'Plant-Based Protein Powder', searchText: 'plant based protein powder acme' }).where(eq(supplements.id, plantId))

    const whey = await searchZh('乳清蛋白粉')
    expect(ids(whey)).toContain(wheyId)
    // 乳清蛋白粉 is whey only: it must not collapse into a generic protein query that also lists casein or plant
    expect(ids(whey)).not.toContain(caseinId)
    expect(ids(whey)).not.toContain(plantId)
    expect(ids(await searchZh('植物蛋白粉'))).toContain(plantId)

    expect(ids(await searchZh('酪蛋白粉'))).toContain(caseinId)
    expect(ids(await searchZh('鱼油'))).toContain(fishOilId)

    // a bare 蛋白粉 stays generic: it finds products whose name says Protein
    expect(ids(await searchZh('蛋白粉'))).toContain(wheyId)

    // 和 joins two terms: one product must match both, not either
    const both = await searchZh('乳清蛋白粉和肌酸')
    expect(ids(both)).not.toContain(wheyId)
    expect(ids(both)).not.toContain(creatineId)
  })

  it('finds 肌酸 positively and keeps the three protein powders apart', async () => {
    const base = label('258811')
    const soy = { ...base, sourceId: 'test-soy-isolate', name: 'Soy Protein Isolate', brand: null, ingredients: [] }
    const yeast = { ...base, sourceId: 'test-yeast-protein', name: 'Yeast Protein', brand: null, ingredients: [] }
    const [soyId, yeastId] = await upsertSupplements(h.db, [soy, yeast])

    expect(ids(await searchZh('肌酸'))).toContain(creatineId)

    const wheyResults = ids(await searchZh('乳清蛋白粉'))
    expect(wheyResults).toContain(wheyId)
    expect(wheyResults).not.toContain(soyId)
    expect(wheyResults).not.toContain(yeastId)

    const soyResults = ids(await searchZh('大豆蛋白粉'))
    expect(soyResults).toContain(soyId)
    expect(soyResults).not.toContain(wheyId)
    expect(soyResults).not.toContain(yeastId)

    const yeastResults = ids(await searchZh('酵母蛋白粉'))
    expect(yeastResults).toContain(yeastId)
    expect(yeastResults).not.toContain(wheyId)
    expect(yeastResults).not.toContain(soyId)
  })

  it('does not match a vitamin qualifier as a substring', async () => {
    // a generic "维生素" product is close enough for the fuzzy fallback, but it has no "C"
    const [genericId] = await upsertSupplements(h.db, [{
      source: 'user', sourceId: 'vitamin-generic', brand: null, name: '维生素', category: 'vitamin', form: 'tablet',
      servingQuantity: 1, servingUnit: 'tablet', servingWeightG: null, servingsPerContainer: null, barcode: null, barcodeAliases: [],
      license: 'user', attribution: 'test', sourceUrl: null, ingredients: [],
    }])
    const r = await searchZh('维生素c')
    expect(ids(r)).toContain(vitaminCId)
    expect(ids(r)).not.toContain(d3Id)
    expect(ids(r)).not.toContain(genericId)

    // a dosage form after the qualifier keeps the qualifier: 片 is not a loose fuzzy word
    const tablet = ids(await searchZh('维生素c片'))
    expect(tablet).toContain(vitaminCId)
    expect(tablet).not.toContain(d3Id)
    expect(tablet).not.toContain(genericId)
  })

  it('matches a Han prefix and a Latin qualifier with or without a space', async () => {
    const product = async (sourceId: string, name: string) => {
      const [id] = await upsertSupplements(h.db, [{
        source: 'user', sourceId, brand: null, name, category: 'vitamin', form: 'tablet',
        servingQuantity: 1, servingUnit: 'tablet', servingWeightG: null, servingsPerContainer: null, barcode: null, barcodeAliases: [],
        license: 'user', attribution: 'test', sourceUrl: null, ingredients: [],
      }])
      return id
    }
    const d3zh = await product('zh-d3-only', '维生素 D3')
    const d3en = await product('zh-d3-en', 'Vitamin D3')
    const c = await product('zh-c-only', '维生素 C')
    const b1 = await product('zh-b1-only', '维生素 B1')
    const b12 = await product('zh-b12-only', '维生素 B12')
    const pantothenate = await product('zh-d-pantothenate', 'd泛酸钙')

    expect(ids(await searchZh('维生素d3'))).toContain(d3zh)
    expect(ids(await searchZh('维生素d3片'))).toContain(d3zh)
    expect(ids(await searchZh('维生素d3片'))).not.toContain(c)
    expect(ids(await searchZh('维生素d'))).toContain(d3zh)
    expect(ids(await searchZh('维生素d'))).not.toContain(c)
    expect(ids(await searchZh('vitamin d'))).toContain(d3en)
    expect(ids(await searchZh('维生素 c'))).toContain(c)
    expect(ids(await searchZh('维生素c'))).toContain(c)
    expect(ids(await searchZh('维生素c'))).not.toContain(d3zh)
    expect(ids(await searchZh('维生素b12'))).toContain(b12)
    expect(ids(await searchZh('维生素b12'))).not.toContain(b1)
    expect(ids(await searchZh('d-泛酸钙'))).toContain(pantothenate)
    const pantothenateOnly = ids(await searchZh('d泛酸钙'))
    expect(pantothenateOnly).toContain(pantothenate)
    expect(pantothenateOnly).not.toContain(d3zh)
  })

  it('keeps a typed vitamin digit when matching English alternatives (D2 vs D3)', async () => {
    const product = async (sourceId: string, name: string) => {
      const [id] = await upsertSupplements(h.db, [{
        source: 'user', sourceId, brand: null, name, category: 'vitamin', form: 'tablet',
        servingQuantity: 1, servingUnit: 'tablet', servingWeightG: null, servingsPerContainer: null, barcode: null, barcodeAliases: [],
        license: 'user', attribution: 'test', sourceUrl: null, ingredients: [],
      }])
      return id
    }
    const d2en = await product('zh-d2-en', 'Vitamin D2')
    const d2zh = await product('zh-d2-zh', '维生素 D2')
    const d3en = await product('zh-d3-en-b', 'Vitamin D3')
    const d3spaced = await product('zh-d3-spaced', 'Vitamin D 3')

    const d2 = ids(await searchZh('维生素d2'))
    expect(d2).toContain(d2en)
    expect(d2).toContain(d2zh)
    expect(d2).not.toContain(d3en)
    expect(d2).not.toContain(d3Id)

    const d3 = ids(await searchZh('维生素d3'))
    expect(d3).toContain(d3en)
    expect(d3).toContain(d3spaced)
    expect(d3).not.toContain(d2en)
    expect(ids(await searchZh('vitamin d 3'))).toContain(d3spaced)
    expect(ids(await searchZh('vitamin d 3'))).not.toContain(d2en)

    // a space between the letter and the number is the same query, not a loose "2" that hits D3's IU
    for (const q of ['维生素d 2', '维生素 d 2', 'vitamin d 2']) {
      const spaced = ids(await searchZh(q))
      expect(spaced, q).toContain(d2en)
      expect(spaced, q).not.toContain(d3en)
      expect(spaced, q).not.toContain(d3Id)
    }

    // a dosage after the vitamin letter is not a series number: "维生素c 50 mg" keeps 50 and mg
    const c50 = await product('zh-c-50', '维生素 C 50 mg')
    const enC50 = await product('en-c-50', 'Vitamin C 50 mg')
    const dosage = ids(await searchZh('维生素c 50 mg'))
    expect(dosage).toContain(c50)
    expect(dosage).toContain(enC50)
    expect(dosage).not.toContain(d3en)
    expect(dosage).not.toContain(d2en)

    // a bare 维生素d still finds both doses
    const bare = ids(await searchZh('维生素d'))
    expect(bare).toContain(d2en)
    expect(bare).toContain(d3en)
  })

  it('splits a conjunction in a mixed Chinese and Latin term', async () => {
    const r = await searchZh('维生素d和镁')
    expect(ids(r)).not.toContain(d3Id)
    expect(ids(r)).not.toContain(mgCatalogId)
  })

  it('treats 以及 as one conjunction', async () => {
    const product = async (sourceId: string, name: string) => {
      const [id] = await upsertSupplements(h.db, [{
        source: 'user', sourceId, brand: null, name, category: 'vitamin', form: 'tablet',
        servingQuantity: 1, servingUnit: 'tablet', servingWeightG: null, servingsPerContainer: null, barcode: null, barcodeAliases: [],
        license: 'user', attribution: 'test', sourceUrl: null, ingredients: [],
      }])
      return id
    }
    const both = await product('zh-c-and-d', '维生素 C 维生素 D')
    const dOnly = await product('zh-d-and-only', '维生素 D3')
    const r = await searchZh('维生素c以及维生素d')
    expect(ids(r)).toContain(both)
    expect(ids(r)).not.toContain(dOnly)
  })
})

describe('reviewed translations (C)', () => {
  it('stores names, searches them, and freezes them in the intake snapshot', async () => {
    const whey = label('258811')
    whey.names = { 'zh-Hans': '巧克力乳清', 'zh-Hant': '巧克力乳清' }
    const proteinRow = whey.ingredients.find((i) => i.name === 'Protein' && !i.form)!
    proteinRow.names = { 'zh-Hans': '乳清蛋白' }
    const wheyForm = whey.ingredients.find((i) => i.form === 'Whey Protein Isolate')!
    wheyForm.formNames = { 'zh-Hans': '分离乳清蛋白' }
    await upsertSupplements(h.db, [whey])

    const got = await call(getSupp, 'GET', '/x', { cookie: alice.cookie, params: { id: wheyId } })
    expect(got.json.supplement.names).toEqual({ 'zh-Hans': '巧克力乳清', 'zh-Hant': '巧克力乳清' })
    expect(got.json.supplement.ingredients.find((i: { name: string; form: string | null }) => i.name === 'Protein' && !i.form).names).toEqual({ 'zh-Hans': '乳清蛋白' })
    expect(got.json.supplement.ingredients.find((i: { form: string | null }) => i.form === 'Whey Protein Isolate').formNames).toEqual({ 'zh-Hans': '分离乳清蛋白' })

    // 巧克力乳清 is not in the A term table, so only the stored name can find it
    const r = await call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent('巧克力乳清')}`, { cookie: chinese.cookie })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(wheyId)

    const intake = await call(logIntake, 'POST', '/x', { cookie: alice.cookie, body: { supplementId: wheyId, servings: 1, date: '2026-10-10' } })
    expect(intake.status).toBe(201)
    expect(intake.json.intake.snapshot.names).toEqual({ 'zh-Hans': '巧克力乳清', 'zh-Hant': '巧克力乳清' })
    expect(intake.json.intake.snapshot.ingredients.find((i: { form: string | null }) => i.form === 'Whey Protein Isolate').formNames).toEqual({ 'zh-Hans': '分离乳清蛋白' })

    // a query with a failed term group does not fall back to whole-query similarity
    const both = await call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent('分离乳清蛋白和肌酸')}`, { cookie: chinese.cookie })
    expect(both.json.items.map((x: { id: string }) => x.id)).not.toContain(wheyId)

    // the explicit translation import corrects the stored name; history is already frozen
    await h.db.update(supplements).set({ names: { 'zh-Hans': '新名字', 'zh-Hant': '巧克力乳清' } }).where(eq(supplements.id, wheyId))
    const corrected = await call(getSupp, 'GET', '/x', { cookie: alice.cookie, params: { id: wheyId } })
    expect(corrected.json.supplement.names).toEqual({ 'zh-Hans': '新名字', 'zh-Hant': '巧克力乳清' })
    const history = await call(intakes, 'GET', '/api/v1/intakes?from=2026-10-10&to=2026-10-10', { cookie: alice.cookie })
    expect(history.json.items[0].snapshot.names).toEqual({ 'zh-Hans': '巧克力乳清', 'zh-Hant': '巧克力乳清' })

    // a later re-seed with the bundled names keeps the operator correction (seed fills missing locales)
    await upsertSupplements(h.db, [whey])
    const kept = await call(getSupp, 'GET', '/x', { cookie: alice.cookie, params: { id: wheyId } })
    expect(kept.json.supplement.names).toEqual({ 'zh-Hans': '新名字', 'zh-Hant': '巧克力乳清' })
    expect(kept.json.supplement.ingredients.find((i: { name: string; form: string | null }) => i.name === 'Protein' && !i.form).names).toEqual({ 'zh-Hans': '乳清蛋白' })
    expect(kept.json.supplement.ingredients.find((i: { form: string | null }) => i.form === 'Whey Protein Isolate').formNames).toEqual({ 'zh-Hans': '分离乳清蛋白' })
  })

  it('finds a product by a translated ingredient name', async () => {
    const creatine = label('245197')
    creatine.ingredients.find((i) => i.form === 'Creatine Monohydrate')!.formNames = { 'zh-Hans': '一水肌酸' }
    await upsertSupplements(h.db, [creatine])
    const r = await call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent('一水肌酸')}`, { cookie: chinese.cookie })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(creatineId)
  })

  it('does not answer 500 for a query that is only a conjunction', async () => {
    const r = await call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent('和')}`, { cookie: chinese.cookie })
    expect(r.status).toBe(200)
  })
})

describe("a user's own product: compound weight vs elemental amount", () => {
  let mgId: string
  it('creates a product declared as compound weight and calculates elemental magnesium', async () => {
    const r = await call(create, 'POST', '/x', {
      cookie: alice.cookie,
      body: {
        brand: 'Burgerstein', name: 'Magnesium citrate powder', category: 'mineral', form: 'powder', servingQuantity: 3, servingUnit: 'g',
        ingredients: [
          { name: 'Magnesium citrate', amount: 1000, unit: 'mg', amountBasis: 'compound', compoundId: 'magnesium_citrate' },
          { name: 'Vitamin B6', amount: 1.4, unit: 'mg', amountBasis: 'nutrient', nutrientCode: 'vitamin_b6' },
          { name: 'Mystery herb', amount: 50, unit: 'mg', amountBasis: 'ingredient' },
        ],
      },
    })
    expect(r.status).toBe(201)
    mgId = r.json.supplement.id
    const mg = r.json.supplement.ingredients[0]
    expect(mg.nutrientCode).toBe('magnesium')
    expect(mg.elementalAmount).toBeCloseTo(161.6, 0)
    expect(mg.elementalSource).toBe('calculated')
    expect(mg.form).toMatch(/trimagnesium dicitrate/)
  })
  it('is private', async () => {
    expect((await call(getSupp, 'GET', '/x', { cookie: bob.cookie, params: { id: mgId } })).status).toBe(404)
    expect((await call(delSupp, 'DELETE', '/x', { cookie: bob.cookie, params: { id: mgId } })).status).toBe(404)
    const s = await call(search, 'GET', '/api/v1/supplements?q=magnesium', { cookie: bob.cookie })
    expect(s.json.items.map((i: { id: string }) => i.id)).not.toContain(mgId)
  })
  it('logs an intake whose contribution uses the elemental amount', async () => {
    const r = await call(logIntake, 'POST', '/x', { cookie: alice.cookie, body: { supplementId: mgId, servings: 2, date: D } })
    expect(r.status).toBe(201)
    expect(r.json.intake.nutrients.magnesium).toBeCloseTo(323, 0)
    expect(r.json.intake.nutrientFlags.magnesium).toBe('calculated')
    expect(r.json.intake.nutrients.vitamin_b6).toBeCloseTo(2.8)
    expect(Object.keys(r.json.intake.nutrients)).toHaveLength(2) // the herb contributes nothing
    expect(r.json.intake.snapshot.ingredients).toHaveLength(3)
  })
})

describe('stack, schedule and intake history', () => {
  let stackId: string
  it('schedules a supplement and tracks which doses are taken', async () => {
    const a = await call(addStack, 'POST', '/x', { cookie: alice.cookie, body: { supplementId: d3Id, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 }, favourite: true } })
    expect(a.status).toBe(201)
    stackId = a.json.item.id
    await call(logIntake, 'POST', '/x', { cookie: alice.cookie, body: { supplementId: d3Id, servings: 1, date: D, scheduledTime: '08:00' } })
    const s = await call(stack, 'GET', `/api/v1/stack?date=${D}`, { cookie: alice.cookie })
    const item = s.json.items.find((i: { id: string }) => i.id === stackId)
    expect(item.today.doses).toEqual([{ time: '08:00', servings: 1, taken: true }, { time: '20:00', servings: 1, taken: false }])
    const again = await call(logIntake, 'POST', '/x', { cookie: alice.cookie, body: { supplementId: d3Id, servings: 1, date: D, scheduledTime: '08:00' } })
    expect(again.status).toBe(409)
  })
  it('respects weekdays', async () => {
    await call(patchStack, 'PATCH', '/x', { cookie: alice.cookie, params: { id: stackId }, body: { schedule: { times: ['08:00'], days: [1], servings: 1 } } })
    const tue = await call(stack, 'GET', `/api/v1/stack?date=${D}`, { cookie: alice.cookie })
    expect(tue.json.items.find((i: { id: string }) => i.id === stackId).today.doses).toEqual([])
    const mon = await call(stack, 'GET', '/api/v1/stack?date=2026-10-05', { cookie: alice.cookie })
    expect(mon.json.items.find((i: { id: string }) => i.id === stackId).today.doses).toHaveLength(1)
  })
  it('lists history and isolates users', async () => {
    const r = await call(intakes, 'GET', `/api/v1/intakes?from=${D}&to=${D}`, { cookie: alice.cookie })
    expect(r.json.items.length).toBe(2)
    expect((await call(intakes, 'GET', `/api/v1/intakes?from=${D}&to=${D}`, { cookie: bob.cookie })).json.items).toEqual([])
    expect((await call(delIntake, 'DELETE', '/x', { cookie: bob.cookie, params: { id: r.json.items[0].id } })).status).toBe(404)
    expect((await call(patchStack, 'PATCH', '/x', { cookie: bob.cookie, params: { id: stackId }, body: { active: false } })).status).toBe(404)
  })
  it('repeating a past intake logs the same dose on a new day at the top of history', async () => {
    const prevDate = '2026-10-08'
    const newDate = '2026-10-09'
    const first = await call(logIntake, 'POST', '/x', {
      cookie: alice.cookie,
      body: { supplementId: wheyId, servings: 1.5, date: prevDate, takenAt: '2026-10-08T18:20:00Z', countsTowardTotals: false },
    })
    expect(first.status).toBe(201)
    const repeated = await call(logIntake, 'POST', '/x', {
      cookie: alice.cookie,
      body: {
        supplementId: first.json.intake.supplementId,
        servings: first.json.intake.servings,
        date: newDate,
        scheduledTime: null,
        countsTowardTotals: first.json.intake.countsTowardTotals,
      },
    })
    expect(repeated.status).toBe(201)
    const hist = await call(intakes, 'GET', `/api/v1/intakes?from=${prevDate}&to=${newDate}`, { cookie: alice.cookie })
    expect(hist.json.items).toHaveLength(2)
    expect(hist.json.items[0].id).toBe(repeated.json.intake.id)
    expect(hist.json.items[0].date).toBe(newDate)
    expect(hist.json.items[0].servings).toBe(1.5)
    expect(hist.json.items[0].countsTowardTotals).toBe(false)
    expect(new Date(hist.json.items[0].takenAt).getTime()).toBeGreaterThan(new Date(first.json.intake.takenAt).getTime())
  })
  it('feeds the supplements ring: doses taken against doses due, from the day it joined the stack', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    await call(addStack, 'POST', '/x', { cookie: bob.cookie, body: { supplementId: d3Id, schedule: { times: ['08:00', '20:00'], days: [], servings: 1 } } })
    await call(logIntake, 'POST', '/x', { cookie: bob.cookie, body: { supplementId: d3Id, servings: 1, date: today, scheduledTime: '08:00' } })
    const r = await call(ringsRoute, 'GET', `/api/v1/analytics/rings?from=${yesterday}&to=${today}`, { cookie: bob.cookie })
    const [y, t] = r.json.days
    expect(y.targets.supplements).toBeUndefined()
    expect(t).toMatchObject({ values: { supplements: 1 }, targets: { supplements: 2 } })
  })
})

describe('supplements in daily totals', () => {
  it('adds supplement nutrients to the combined total, not to food totals', async () => {
    await call(logIntake, 'POST', '/x', { cookie: bob.cookie, body: { supplementId: wheyId, servings: 1, date: D } })
    const d = await call(day, 'GET', '/x', { cookie: bob.cookie, params: { date: D } })
    expect(d.json.totals.food.totals.protein).toBeUndefined()
    expect(d.json.totals.supplements.totals.protein).toBe(20)
    expect(d.json.totals.combined.totals.protein).toBe(20)
    expect(d.json.totals.combined.totals.energy).toBe(90)
  })
  it('an intake marked as not counting stays out of the totals', async () => {
    await call(logIntake, 'POST', '/x', { cookie: bob.cookie, body: { supplementId: wheyId, servings: 1, date: '2026-10-07', countsTowardTotals: false } })
    const d = await call(day, 'GET', '/x', { cookie: bob.cookie, params: { date: '2026-10-07' } })
    expect(d.json.totals.combined.totals.protein).toBeUndefined()
    expect(d.json.supplementIntakes).toHaveLength(1)
  })
  it('warns when the same product is logged as food and as a supplement', async () => {
    const whey = await call(getSupp, 'GET', '/x', { cookie: bob.cookie, params: { id: wheyId } })
    const barcode = whey.json.supplement.barcode
    const [f] = await upsertFoods(h.db, [{
      source: 'off', sourceId: barcode, name: 'Whey isolate', brand: 'Biochem', category: null, barcode, barcodeAliases: [barcode], basisUnit: 'g',
      nutrients: { energy: 340, protein: 76 }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
      ingredientsText: null, imageUrl: null, imageLicense: null, license: 'ODbL-1.0', attribution: 'OFF', sourceUrl: null, language: null, qualityFlags: [], sourceUpdatedAt: null,
    }])
    await call(addEntry, 'POST', '/x', { cookie: bob.cookie, body: { date: D, mealSlot: 'snacks', foodId: f.id, amount: 26, unit: 'g' } })
    const d = await call(day, 'GET', '/x', { cookie: bob.cookie, params: { date: D } })
    expect(d.json.possibleDoubleCount).toHaveLength(1)
  })
})

describe('dose reminders', () => {
  it('the reminder pass finds opted-in users and their open doses without a device to send to', async () => {
    const { PATCH: patchMe } = await import('@/app/api/v1/me/route')
    const { supplementTick } = await import('@/modules/push/service')
    const carol = await signUp('carol')
    await call(patchMe, 'PATCH', '/x', { cookie: carol.cookie, body: { settings: { supplementReminders: true, timezone: 'UTC' } } })
    await call(addStack, 'POST', '/x', { cookie: carol.cookie, body: { supplementId: d3Id, schedule: { times: ['08:00'], days: [], servings: 1 } } })
    // 08:03 UTC: the 08:00 dose is due, but carol has no device, so nothing goes out
    expect(await supplementTick(h.db, new Date('2026-05-04T08:03:00Z'))).toBe(0)
    // the reminder is claimed in the database, so a restart cannot send it a second time
    const { idempotencyKeys } = await import('@/db/schema')
    const claims = await h.db.select().from(idempotencyKeys)
    expect(claims.filter((c) => c.key === 'push:supp:2026-05-04:08:00')).toHaveLength(1)
    await supplementTick(h.db, new Date('2026-05-04T08:05:00Z'))
    expect((await h.db.select().from(idempotencyKeys)).filter((c) => c.key.startsWith('push:supp:'))).toHaveLength(1)
  })
})

describe('search keys of supplements stored before the đ fold', () => {
  it('migration 0018 repairs them, so "dau ca" finds "Dầu cá"', async () => {
    await h.db.update(supplements).set({ name: 'Đầu cá Omega 3', searchText: 'au ca omega 3' }).where(eq(supplements.id, wheyId))
    await runMigration(h.db, '0018_search_text_fold_d.sql')
    const r = await call(search, 'GET', '/api/v1/supplements?q=dau%20ca', { cookie: alice.cookie })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(wheyId)
  })
})

describe('search keys of supplements stored before Han characters were kept', () => {
  it('migration 0019 repairs them, folding the Latin part the same way', async () => {
    await h.db.update(supplements).set({ name: '鱼油 Omega 3 Müsli', searchText: 'omega 3' }).where(eq(supplements.id, wheyId))
    await runMigration(h.db, '0019_search_text_han.sql')
    const r = await call(search, 'GET', `/api/v1/supplements?q=${encodeURIComponent('鱼油')}`, { cookie: alice.cookie })
    expect(r.json.items.map((x: { id: string }) => x.id)).toContain(wheyId)
    const [row] = await h.db.select({ s: supplements.searchText }).from(supplements).where(eq(supplements.id, wheyId))
    expect(row.s).toBe('鱼油 omega 3 musli biochem')
  })
})
