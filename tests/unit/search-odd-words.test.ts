import { describe, expect, it } from 'vitest'
import { englishFor } from '@/modules/foods/terms'

// Words every JavaScript object already has: a search for one used to answer with an error page.
describe('search words that are also object properties', () => {
  for (const word of ['constructor', 'tostring', 'valueof', '__proto__', 'hasownproperty'])
    it(word, () => {
      for (const locale of [undefined, 'en', 'de', 'vi', 'zh']) expect(englishFor(word, locale)).toEqual([])
    })
  it('still knows the real ones', () => {
    expect(englishFor('apfel', 'de').length).toBeGreaterThan(0)
  })
})
