import { expect, it, vi } from 'vitest'
import { makeFormat } from '@/lib/client/format'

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
