import { describe, expect, it } from 'vitest'
import { matchScore, NO_MATCH, queriesFor } from '@/modules/ai/rank'

const guess = (name: string, searchTerms: string[] = []) => ({ name, searchTerms })
const entry = (name: string, source = 'usda', kcal: number | null = 100) => ({ name, source, kcal })
const best = (name: string, entries: ReturnType<typeof entry>[]) =>
  entries.map((e) => ({ e, s: matchScore(guess(name), e) })).sort((a, b) => b.s - a.s)[0].e.name

describe('ranking catalogue entries for a food on a photo', () => {
  it('puts the plain food before a branded product that shares its words', () => {
    const g = guess('roasted sweet potato', ['sweet potato', 'baked sweet potato'])
    const usda = matchScore(g, entry('Sweet potato, cooked, baked in skin, flesh, without salt'))
    const chips = matchScore(g, entry('Fire roasted sweet corn potato chips', 'off'))
    expect(usda).toBeGreaterThan(chips + 3)
  })

  it('takes the cooked entry for a staple on a plate', () => {
    expect(best('white rice', [entry('Rice, white, long-grain, regular, raw, enriched'), entry('Rice, white, long-grain, regular, enriched, cooked')])).toBe('Rice, white, long-grain, regular, enriched, cooked')
  })

  it('takes the dry entry when the model says so', () => {
    expect(best('dry oats', [entry('Oats, raw'), entry('Cereals, oats, regular and quick, cooked with water')])).toBe('Oats, raw')
  })

  it('puts the food before a product made from it', () => {
    expect(best('apple', [entry('Apple juice, canned or bottled, unsweetened'), entry('Apples, raw, with skin')])).toBe('Apples, raw, with skin')
  })

  it('does not give a cheese pizza an entry without cheese', () => {
    expect(best('cheese pizza', [entry('Pizza, no cheese, thin crust'), entry('Pizza, cheese topping, regular crust, frozen, cooked')])).toBe('Pizza, cheese topping, regular crust, frozen, cooked')
  })

  it('prefers the user’s own food over the same food in the catalogue', () => {
    expect(matchScore(guess('banana'), entry('Banana', 'user'))).toBeGreaterThan(matchScore(guess('banana'), entry('Bananas, raw')))
  })

  it('never matches an entry without calories or without the food', () => {
    expect(matchScore(guess('banana'), entry('Bananas, raw', 'usda', null))).toBeLessThan(NO_MATCH)
    expect(matchScore(guess('banana'), entry('Apples, raw, with skin'))).toBeLessThan(NO_MATCH)
  })

  it('searches for the name, its naming words, its head word and the search terms', () => {
    expect(queriesFor(guess('sliced cherry tomatoes with basil', ['grape tomatoes']))).toEqual(['sliced cherry tomatoes with basil', 'cherry tomato', 'tomato', 'grape tomatoes'])
  })
})
