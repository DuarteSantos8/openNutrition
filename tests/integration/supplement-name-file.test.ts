import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb } from '../helpers'
import { normalizeDsldLabel } from '@/modules/sources/dsld'
import { upsertSupplements } from '@/modules/supplements/service'
import { applyNameFile } from '@/lib/supplements/name-file'
import { supplementIngredients, supplements } from '@/db/schema'

const label = (id: string) => normalizeDsldLabel(JSON.parse(readFileSync(new URL(`../../seed/dsld/${id}.json`, import.meta.url), 'utf8')))!
let h: Awaited<ReturnType<typeof freshDb>>
let sid: string

beforeAll(async () => {
  h = await freshDb()
  ;[sid] = await upsertSupplements(h.db, [label('258811')])
})
afterAll(() => h.close())

describe('applyNameFile', () => {
  it('applies names, rebuilds search_text, reports unmatched keys and stays idempotent', async () => {
    const file = {
      supplements: { '258811': { 'zh-Hans': '巧克力乳清' }, '999999': { 'zh-Hans': '不存在' } },
      ingredients: { Protein: { 'zh-Hans': '乳清蛋白' }, 'No Such Ingredient': { 'zh-Hans': '无' } },
    }
    const first = await applyNameFile(h.db, file)
    expect(first).toMatchObject({ products: 1, unmatchedProducts: ['999999'], unmatchedIngredients: ['No Such Ingredient'] })
    const [s] = await h.db.select().from(supplements).where(eq(supplements.id, sid))
    expect(s.names).toMatchObject({ 'zh-Hans': '巧克力乳清' })
    expect(s.searchText).toContain('巧克力乳清')
    const ings = await h.db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, sid))
    expect(ings.find((i) => i.name === 'Protein' && !i.form)?.names).toMatchObject({ 'zh-Hans': '乳清蛋白' })
    const second = await applyNameFile(h.db, file)
    expect(second.products).toBe(1)
    expect(second.unmatchedProducts).toEqual(['999999'])
  })

  it('keeps a locale that the next file does not mention', async () => {
    await applyNameFile(h.db, { supplements: { '258811': { 'zh-Hant': '巧克力乳清' } } })
    const [s] = await h.db.select().from(supplements).where(eq(supplements.id, sid))
    expect(s.names).toMatchObject({ 'zh-Hans': '巧克力乳清', 'zh-Hant': '巧克力乳清' })
  })

  it('counts an ingredient row once when both its name and its form match keys', async () => {
    const [id] = await upsertSupplements(h.db, [label('245197')])
    const stats = await applyNameFile(h.db, {
      ingredients: { Creatine: { 'zh-Hans': '肌酸' }, 'Creatine Monohydrate': { 'zh-Hans': '一水肌酸' } },
    })
    expect(stats.ingredients).toBe(1)
    const rows = await h.db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, id))
    expect(rows).toHaveLength(1)
    expect(rows[0].names).toMatchObject({ 'zh-Hans': '肌酸' })
    expect(rows[0].formNames).toMatchObject({ 'zh-Hans': '一水肌酸' })
  })

  it('does not rewrite a user-owned supplement with a catalogue ingredient key', async () => {
    const [owned] = await upsertSupplements(h.db, [{
      source: 'user', sourceId: 'owned-protein', brand: null, name: 'Owned Protein', category: 'other', form: 'other',
      servingQuantity: 1, servingUnit: 'serving', servingWeightG: null, servingsPerContainer: null,
      barcode: null, barcodeAliases: [], license: 'user', attribution: 'test', sourceUrl: null,
      ingredients: [{ name: 'Protein', amount: 10, unit: 'g', form: null, amountBasis: 'ingredient', nutrientCode: null, elementalAmount: null, elementalSource: null, notes: null }],
    }], null)
    await applyNameFile(h.db, { ingredients: { Protein: { 'zh-Hans': '乳清蛋白' } } })
    const rows = await h.db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, owned))
    expect(rows[0].names).toEqual({})
  })
})
