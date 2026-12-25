import { expect, it } from 'vitest'
import { shortName } from '@/lib/client/foodName'

it('the first part of a name, never cut inside a number', () => {
  expect(shortName('Oats, rolled, raw')).toBe('Oats')
  expect(shortName('Vollmilch 3,5% Fett')).toBe('Vollmilch 3,5% Fett')
  expect(shortName('Milk, 3.5% fat')).toBe('Milk')
})
