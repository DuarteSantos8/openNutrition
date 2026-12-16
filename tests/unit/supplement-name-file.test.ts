import { describe, expect, it } from 'vitest'
import { parseNameFile } from '@/lib/supplements/name-file'
import { mergeNames } from '@/lib/supplements/translation'

describe('name file', () => {
  it('accepts both sections and trims values', () => {
    expect(parseNameFile({
      supplements: { '258811': { 'zh-Hans': ' 乳清蛋白粉 ' } },
      ingredients: { Protein: { 'zh-Hant': '蛋白質' } },
    })).toEqual({
      supplements: { '258811': { 'zh-Hans': '乳清蛋白粉' } },
      ingredients: { Protein: { 'zh-Hant': '蛋白質' } },
    })
  })

  it.each([
    { supplements: { '258811': { 'xx': 'x' } } },
    { supplements: { '258811': { 'zh-Hans': '  ' } } },
    { supplements: { '258811': { 'zh-Hans': 1 } } },
    { unexpected: {} },
  ])('rejects malformed input %#', (raw) => {
    expect(() => parseNameFile(raw)).toThrow()
  })
})

describe('mergeNames', () => {
  it('does not let a blank or non-string value erase a stored name', () => {
    expect(mergeNames({ 'zh-Hans': '好' }, { 'zh-Hans': '  ', 'zh-Hant': '好' })).toEqual({ 'zh-Hans': '好', 'zh-Hant': '好' })
    expect(mergeNames({ 'zh-Hans': '好' }, { 'zh-Hans': 42 as never })).toEqual({ 'zh-Hans': '好' })
  })
})
