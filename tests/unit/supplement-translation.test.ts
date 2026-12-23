// Applying reviewed translations (C): merge them onto a row and add their search keys to
// search_text, without touching the English source name.
import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import { mergeNames, searchTextWithNames, supplementSearchText } from '@/lib/supplements/translation'
import { lockTranslationWrites } from '@/lib/supplements/translation-lock'

describe('supplement translation source', () => {
  it('acquires the transaction-scoped lock for translation writes', async () => {
    const execute = vi.fn().mockResolvedValue(undefined)
    const tx = { execute } as never

    await lockTranslationWrites(tx)

    expect(execute).toHaveBeenCalledOnce()
    const query = new PgDialect().sqlToQuery(execute.mock.calls[0][0])
    expect(query.sql).toContain('pg_advisory_xact_lock')
  })

  it('merges new languages without dropping the ones already there', () => {
    expect(mergeNames({ 'zh-Hans': '旧' }, { 'zh-Hant': '舊' })).toEqual({ 'zh-Hans': '旧', 'zh-Hant': '舊' })
    expect(mergeNames(null, { 'zh-Hans': '肌酸' })).toEqual({ 'zh-Hans': '肌酸' })
    expect(mergeNames({ 'zh-Hans': '好' }, { 'zh-Hans': '' })).toEqual({ 'zh-Hans': '好' })
  })

  it('adds a translated name only when it is not in search_text yet', () => {
    expect(searchTextWithNames('creatine powder dc', { 'zh-Hans': '肌酸粉', 'zh-Hant': '肌酸粉' })).toBe('creatine powder dc 肌酸粉')
    expect(searchTextWithNames('creatine powder dc 肌酸粉', { 'zh-Hans': '肌酸粉' })).toBe('creatine powder dc 肌酸粉')
    expect(searchTextWithNames('whey 分离乳清蛋白', { 'zh-Hans': '分离乳清蛋白', 'zh-Hant': '分離乳清蛋白' })).toBe('whey 分离乳清蛋白 分離乳清蛋白')
    expect(searchTextWithNames('creatine powder dc', {})).toBe('creatine powder dc')
  })

  it('builds a product key from its name, brand, translations and ingredients', () => {
    const text = supplementSearchText('Creatine Powder', 'DC', { 'zh-Hans': '肌酸粉' }, [
      { name: 'Creatine', form: 'Creatine Monohydrate', names: { 'zh-Hans': '肌酸' }, formNames: { 'zh-Hans': '一水肌酸' } },
    ])
    expect(text).toBe('creatine powder dc 肌酸粉 creatine creatine monohydrate 肌酸 一水肌酸')
  })
})
