import { describe, expect, it } from 'vitest'
import { isBought, parseTicks } from '@/lib/client/shopTicks'

const now = Date.parse('2026-12-24T12:00:00Z')

describe('what is ticked off on the shopping list', () => {
  it('stays when less is planned, not when more is', () => {
    const t = { oats: { n: 200, at: now } }
    expect(isBought(t, 'oats', 200)).toBe(true)
    expect(isBought(t, 'oats', 100)).toBe(true)
    expect(isBought(t, 'oats', 300)).toBe(false)
    expect(isBought(t, 'milk', 1)).toBe(false)
  })
  it('is forgotten before the next shop, and nonsense is no error', () => {
    const at = (h: number) => JSON.stringify({ oats: { n: 200, at: now - h * 3_600_000 } })
    expect(parseTicks(at(20), now)).toHaveProperty('oats')
    expect(parseTicks(at(49), now)).toEqual({})
    for (const raw of [null, 'null', '{', '[1]', '{"oats":3}']) expect(parseTicks(raw, now)).toEqual({})
  })
})
