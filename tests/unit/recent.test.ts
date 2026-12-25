import { expect, it } from 'vitest'
import { mergeRecent } from '@/lib/client/recent'

const f = (n: string, lastAt?: number) => ({ n, lastAt })
const names = (x: ReturnType<typeof mergeRecent<{ n: string; lastAt?: number }, { n: string; lastAt?: number }>>) => x.map((r) => (r.food ?? r.recipe)!.n).join(' ')

it('foods and recipes, the last eaten first', () => {
  expect(names(mergeRecent([f('oats', 50), f('milk', 30)], [f('old stew', 10), f('dal', 40), f('soup', 60)]))).toBe('soup oats dal milk old stew')
  expect(names(mergeRecent([], [f('dal', 40), f('soup', 60)]))).toBe('soup dal')
})
it('a recipe older than the last of twenty foods has no place', () => {
  const foods = Array.from({ length: 20 }, (_, i) => f(`f${i}`, 100 - i))
  expect(names(mergeRecent(foods, [f('old', 80), f('new', 99.5)]))).toBe(['f0', 'new', ...foods.slice(1).map((x) => x.n)].join(' '))
})
it('an older server without dates leaves the foods as they are', () => {
  expect(names(mergeRecent([f('oats'), f('milk')], []))).toBe('oats milk')
})
