import { describe, expect, it } from 'vitest'
import { overTotal, scaled, type Part } from '@/app/(app)/photo/scale'

const grams = { basisUnit: 'g' }
const serving = { basisUnit: 'serving' }
// rice 200 g, chicken 150 g, sauce 50 g: 400 g estimated
const meal = (): Part[] => [
  { amount: 200, estimatedGrams: 200, match: grams },
  { amount: 150, estimatedGrams: 150, match: grams },
  { amount: 50, estimatedGrams: 50, match: grams },
]
const amounts = (parts: { amount: number | null }[]) => parts.map((p) => p.amount)

describe('fitting the AI estimate to a weighed total', () => {
  it('scales every item to add up to the total, in whole grams', () => {
    expect(amounts(scaled(meal(), 500))).toEqual([250, 188, 62])
    const odd = amounts(scaled(meal(), 457)) as number[]
    expect(odd.every(Number.isInteger)).toBe(true)
    expect(odd.reduce((a, b) => a + b, 0)).toBe(457)
  })

  it('goes back to the AI estimate without a total', () => {
    expect(amounts(scaled(scaled(meal(), 500), null))).toEqual([200, 150, 50])
  })

  it('keeps an amount the user entered and shares the rest', () => {
    const parts = scaled(meal(), 500)
    parts[0] = { ...parts[0], amount: 300, entered: true }
    expect(amounts(scaled(parts, 500))).toEqual([300, 150, 50])
    expect(amounts(scaled(parts, null))).toEqual([300, 150, 50])
  })

  it('counts a serving at the AI estimate and an added item at its amount', () => {
    const parts: Part[] = [...meal(), { amount: 1, estimatedGrams: 100, match: serving }, { amount: 100, match: grams }]
    expect(amounts(scaled(parts, 600))).toEqual([200, 150, 50, 1, 100])
  })

  it('leaves the amounts alone when the entered amounts weigh more than the total', () => {
    const parts = [{ ...meal()[0], amount: 450, entered: true }, ...meal().slice(1)]
    expect(amounts(scaled(parts, 400))).toEqual([450, 150, 50])
    expect(overTotal(parts, 400)).toBe(true)
    expect(overTotal(meal(), 400)).toBe(false)
  })

  it('sets the other items to 0 g when the entered amounts use up the total', () => {
    const parts = [{ ...meal()[0], amount: 400, entered: true }, ...meal().slice(1)]
    expect(amounts(scaled(parts, 400))).toEqual([400, 0, 0])
    expect(overTotal(parts, 400)).toBe(false)
  })

  it('keeps to the total when an item gets less than a gram', () => {
    const parts: Part[] = [{ amount: 200, estimatedGrams: 200, match: grams }, { amount: 1, estimatedGrams: 1, match: grams }, { amount: 1, estimatedGrams: 1, match: grams }]
    expect(amounts(scaled(parts, 100))).toEqual([99, 1, 0])
  })

  it('puts back the exact AI estimate without a total', () => {
    const parts: Part[] = [{ amount: 3, estimatedGrams: 2.5, match: grams }, { amount: 60, estimatedGrams: 50, match: grams }]
    expect(amounts(scaled(parts, null))).toEqual([2.5, 50])
  })

  it('does nothing when no item has an AI estimate left to scale', () => {
    const parts: Part[] = [{ amount: 120, match: grams }]
    expect(scaled(parts, 500)).toBe(parts)
  })
})
