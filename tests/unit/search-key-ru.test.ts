// Russian names and searches: searchKey used to drop Cyrillic entirely, so a Russian name kept only
// its Latin brand alias and «чай» turned into an empty key. Now Cyrillic stays in the key, ё folds
// to е, and Russian food words reach the English catalogue the way the German ones do.
import { describe, expect, it } from 'vitest'
import { englishFor } from '@/modules/foods/terms'
import { dedupeKey, searchKey } from '@/modules/foods/text'

describe('search keys with Cyrillic', () => {
  it('keeps Russian, Ukrainian and Belarusian names instead of folding them away', () => {
    expect(searchKey('Творог 5 %')).toBe('творог 5 %')
    expect(searchKey('Кетчуп томатный', 'Heinz')).toBe('кетчуп томатныи heinz')
    expect(searchKey('Хлеб бородинский, 400 г')).toBe('хлеб бородинскии, 400 г')
    // ё and й fold the same way on both sides of the search: свёкла finds свекла
    expect(searchKey('Свёкла')).toBe(searchKey('Свекла'))
    expect(searchKey('Мёд')).toBe('мед')
    expect(searchKey('Йогурт')).toBe('иогурт')
    // Ukrainian: ї decomposes to і plus a mark, є and ґ keep their letters
    expect(searchKey('Їжак')).toBe('іжак')
    expect(searchKey('Єнот')).toBe('єнот')
    expect(searchKey('Ґудзик')).toBe('ґудзик')
    // punctuation still separates words; Latin names are unchanged
    expect(searchKey('Борщ, сметана')).toBe('борщ, сметана')
    expect(searchKey('Müsli')).toBe('musli')
    expect(dedupeKey('Курица', null)).toBe('курица')
    expect(dedupeKey('Курица', null)).not.toBe(dedupeKey('Говядина', null))
  })

  it('reads Russian food words into English in any locale', () => {
    expect(englishFor('курица', 'ru')).toEqual(['chicken'])
    expect(englishFor('курица', 'en')).toEqual(['chicken'])
    expect(englishFor('куриная', 'ru')).toEqual(['chicken'])
    expect(englishFor('грудка', 'ru')).toEqual(['chicken breast'])
    expect(englishFor('творог', 'ru')).toEqual(['quark', 'cottage cheese'])
    expect(englishFor('гречка', 'ru')).toEqual(['buckwheat'])
    expect(englishFor('кефир', 'ru')).toEqual(['kefir'])
    // the table writes ё and й the normal way; the lookup gets the folded word
    expect(englishFor(searchKey('мёд'), 'ru')).toEqual(['honey'])
    expect(englishFor(searchKey('йогурт'), 'ru')).toEqual(['yogurt'])
    expect(englishFor(searchKey('варёная'), 'ru')).toEqual(['boiled'])
    expect(englishFor(searchKey('свёкла'), 'ru')).toEqual(['beets'])
    // words the table does not know stay search words only
    expect(englishFor('нетакогослова', 'ru')).toEqual([])
  })

  it('splits a Russian query into words the search can AND together', () => {
    expect(searchKey('  Куриная   грудка 200 ').split(' ')).toEqual(['куриная', 'грудка', '200'])
  })
})
