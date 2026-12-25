import { expect, it, vi } from 'vitest'
import { inOrder } from '@/lib/client/api'
import { makeFormat } from '@/lib/client/format'

it('the diary of the day is asked for before the cards around it', () => {
  const cards = ['/api/v1/checkin?date=2026-12-25', '/api/v1/analytics/rings?from=a&to=b', '/api/v1/diary/2026-12-25', '/api/v1/diary/companions?date=2026-12-25', '/api/v1/stack?date=2026-12-25']
  expect(inOrder(cards)).toEqual([cards[2], cards[0], cards[1], cards[3], cards[4]])
})

it('a year of dates builds one formatter, and language or form still make a difference', () => {
  const made = vi.spyOn(Intl, 'DateTimeFormat')
  const de = makeFormat({ locale: 'de', energyUnit: 'kcal', unitSystem: 'metric' })
  const en = makeFormat({ locale: 'en', energyUnit: 'kcal', unitSystem: 'metric' })
  for (let d = 0; d < 365; d++) de.date(new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10), { month: 'long', day: 'numeric' })
  expect(made).toHaveBeenCalledTimes(1)
  made.mockRestore()
  expect(de.date('2026-03-05', { month: 'long', day: 'numeric' })).toBe('5. März')
  expect(en.date('2026-03-05', { month: 'long', day: 'numeric' })).toMatch(/March/)
  expect(de.date('2026-03-05', { month: 'long' })).toBe('März')
})
