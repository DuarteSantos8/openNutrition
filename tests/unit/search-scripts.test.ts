import { describe, expect, it } from 'vitest'
import { SEARCH_SCRIPTS, scriptRegExp, scriptSqlClass } from '@/modules/foods/scripts'
import { dedupeKey, searchKey } from '@/modules/foods/text'

describe('search scripts', () => {
  // scriptRegExp is non-global by default so `.test` can be reused; callers that pass 'gu' for
  // String.replace must make a fresh instance so lastIndex cannot leak between calls.
  const dropped = (text: string, scripts: ('han' | 'cyrillic' | 'kana' | 'hangul')[] = ['han']) => scriptRegExp(scripts).test(text)

  it('keeps Han, including the astral extensions', () => {
    const drop = scriptRegExp(['han'])
    expect(drop.test('鸡')).toBe(false)
    expect(drop.test('𠮷')).toBe(false)
    expect(drop.test('々')).toBe(false)
    expect(drop.test('あ')).toBe(true)
    expect(drop.test('한')).toBe(true)
    // non-global by default: a second call must not be affected by lastIndex
    expect(drop.test('鸡')).toBe(false)
  })

  it('can enable kana and Hangul later without changing the Han class', () => {
    expect(dropped('あ', ['han', 'kana'])).toBe(false)
    expect(dropped('한', ['han', 'kana'])).toBe(true)
    expect(dropped('한', ['han', 'hangul'])).toBe(false)
    expect(dropped('あ', ['han', 'hangul'])).toBe(true)
  })

  it('generates the same literal class that the SQL migrations use', () => {
    const sql = scriptSqlClass(['han'])
    expect(sql).toContain(String.fromCodePoint(0xf900))
    expect(sql).toContain(String.fromCodePoint(0x20000))
    expect(sql).toContain(String.fromCodePoint(0x323af))
    expect(sql).not.toContain(String.fromCodePoint(0x8c48))
    // Cyrillic is active too: U+0400-U+04FF, the whole block
    expect(scriptSqlClass(['han', 'cyrillic'])).toBe(`${sql}Ѐ-ӿ`)
    // Declared for the future packs, but not active in searchKey yet.
    expect(SEARCH_SCRIPTS.kana.ranges.length).toBeGreaterThan(0)
    expect(SEARCH_SCRIPTS.hangul.ranges.length).toBeGreaterThan(0)
  })

  it('keeps Cyrillic in searchKey and folds ё to е and й to и', () => {
    const drop = scriptRegExp(['han', 'cyrillic'])
    expect(drop.test('Ж')).toBe(false)
    expect(drop.test('ї')).toBe(false)
    expect(drop.test('ґ')).toBe(false)
    expect(drop.test('あ')).toBe(true)
    expect(searchKey('Творог 5 %')).toBe('творог 5 %')
    expect(searchKey('Кетчуп томатный', 'Heinz')).toBe('кетчуп томатныи heinz')
    expect(searchKey('Мёд')).toBe('мед')
    expect(searchKey('Свёкла')).toBe(searchKey('Свекла'))
    expect(searchKey('Йогурт')).toBe('иогурт')
    expect(searchKey('Борщ, сметана')).toBe('борщ, сметана')
    // Ukrainian: ї decomposes to і plus a mark, є and ґ stay as they are
    expect(searchKey('Їжак')).toBe('іжак')
    expect(searchKey('Єнот')).toBe('єнот')
    expect(searchKey('Ґудзик')).toBe('ґудзик')
    expect(dedupeKey('Курица', null)).toBe('курица')
  })

  it('keeps Han through searchKey, but not kana or Hangul yet', () => {
    expect(searchKey('𠮷野家')).toBe('𠮷野家')
    expect(searchKey('鸡𠮷')).toBe('鸡𠮷')
    expect(searchKey('あ')).toBe('')
    expect(searchKey('한')).toBe('')
  })
})
