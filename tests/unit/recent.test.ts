import { expect, it } from 'vitest'
import { forMeal, mergeRecent } from '@/lib/client/recent'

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
it('for a meal: what is eaten there first, what was already eaten today last', () => {
  const at = (n: string, mealSlot: string, lastAt?: number) => ({ food: { n, lastAt, last: { mealSlot } } })
  const list = [at('rice', 'lunch', 90), at('toast', 'breakfast', 80), at('steak', 'dinner', 40), at('oats', 'breakfast', 30), at('soup', 'dinner', 20)]
  const order = (meal: string, from: number) => forMeal(list, meal, (ms) => ms >= from).map((x) => x.food.n).join(' ')
  expect(order('breakfast', 85)).toBe('toast oats steak soup rice')
  expect(order('breakfast', 75)).toBe('oats steak soup rice toast')
  expect(order('snack', 999)).toBe('rice toast steak oats soup')
  // yesterday's lunch, typed in this morning, was not eaten today
  const late = [{ food: { n: 'stew', lastAt: 95, days: ['2026-12-25'], last: { mealSlot: 'lunch' } } }, { food: { n: 'egg', lastAt: 90, days: ['2026-12-25', '2026-12-26'], last: { mealSlot: 'lunch' } } }, { food: { n: 'jam', lastAt: 10, last: { mealSlot: 'breakfast' } } }]
  expect(forMeal(late, 'lunch', (ms, days) => (days ? days.includes('2026-12-26') : ms >= 85)).map((x) => x.food.n).join(' ')).toBe('stew jam egg')
})
