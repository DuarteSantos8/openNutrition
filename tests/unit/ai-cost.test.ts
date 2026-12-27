import { describe, expect, it } from 'vitest'
import { photoCost, yearlyPhotoCost } from '@/lib/aiCost'

describe('what a year of meal photos costs', () => {
  it('knows the models the settings page offers', () => {
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6-luna', 'gemini-3.5-flash-lite', 'openai/gpt-6-luna']) expect(photoCost(m), m).toBeGreaterThan(0)
  })
  it('four photos a day: Opus about 35 dollars, Sonnet about 20, Haiku under one', () => {
    expect(yearlyPhotoCost('claude-opus-5-5')).toEqual({ usd: 35, underOne: false })
    expect(yearlyPhotoCost('claude-sonnet-5-5')).toEqual({ usd: 18, underOne: false })
    expect(yearlyPhotoCost('claude-haiku-5-5')).toEqual({ usd: 1, underOne: true })
    expect(yearlyPhotoCost('gpt-4o-mini')).toEqual({ usd: 6, underOne: false })
    expect(yearlyPhotoCost('gpt-6-luna')).toEqual({ usd: 1, underOne: true })
    expect(yearlyPhotoCost('gemini-3.5-flash-lite')).toEqual({ usd: 3, underOne: false })
  })
  it('says nothing about a model it has no price for', () => {
    expect(yearlyPhotoCost('some-local-model')).toBeNull()
    expect(yearlyPhotoCost('')).toBeNull()
  })
})
