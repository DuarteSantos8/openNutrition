import { afterEach, describe, expect, it } from 'vitest'
import { checkedCsvPreview, clearCsvPreviews, consumeCsvPreview, rememberCsvPreview } from '@/modules/sources/preview-tokens'

afterEach(() => clearCsvPreviews())

describe('checked CSV link tokens', () => {
  it('keeps the bytes available for the same admin and URL until the import commits', () => {
    const token = rememberCsvPreview('admin-1', 'https://example.test/foods.csv', 'Name,kcal\nA,1\n', 'https://example.test/foods.csv')
    expect(checkedCsvPreview(token, 'admin-1', 'https://example.test/foods.csv')).toMatchObject({ text: 'Name,kcal\nA,1\n' })
    // another admin or another URL cannot use it; the real owner still can retry after a failure
    expect(checkedCsvPreview(token, 'admin-2', 'https://example.test/foods.csv')).toBeNull()
    expect(checkedCsvPreview(token, 'admin-1', 'https://example.test/other.csv')).toBeNull()
    expect(checkedCsvPreview(token, 'admin-1', 'https://example.test/foods.csv')).not.toBeNull()
    consumeCsvPreview(token)
    expect(checkedCsvPreview(token, 'admin-1', 'https://example.test/foods.csv')).toBeNull()
  })
})
