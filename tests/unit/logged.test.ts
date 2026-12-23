import { describe, expect, it } from 'vitest'
import { loggedBy, unloggedBy } from '@/lib/client/logged'

const entry = { id: 'e1', date: '2026-10-11', mealSlot: 'lunch' }

describe('what a call added to the diary', () => {
  it('names the meal of each new entry, auto-plan included', () => {
    expect(loggedBy('POST', '/api/v1/diary/autoplan', { date: entry.date }, { entries: [entry] })).toEqual([{ date: entry.date, meal: 'lunch', id: 'e1' }])
  })
  it('says nothing when nothing was copied', () => {
    expect(loggedBy('POST', '/api/v1/diary/copy', { toDate: entry.date, toMeal: 'lunch' }, { entries: [] })).toEqual([])
  })
  it('keeps the queue id of an entry still waiting offline, so Undo can take it back', () => {
    expect(loggedBy('POST', '/api/v1/diary/entries', {}, { entry: { ...entry, id: 'pending:x' } })).toEqual([{ date: entry.date, meal: 'lunch', id: 'pending:x' }])
    expect(unloggedBy('DELETE', '/api/v1/diary/entries/pending%3Ax')).toBe('pending:x')
  })
  it('knows which entry was taken back', () => {
    expect(unloggedBy('DELETE', '/api/v1/diary/entries/e1')).toBe('e1')
    expect(unloggedBy('PATCH', '/api/v1/diary/entries/e1')).toBeNull()
  })
})
