import { describe, expect, it } from 'vitest'
import { parseIngredientLine } from '@/lib/import/recipe'
import { pieceOf } from '@/modules/foods/piece'

const food = (name: string, portions: Record<string, number>, source = 'usda') => ({ name, source, servings: Object.entries(portions).map(([label, quantity], i) => ({ id: `s${i}`, label, quantity })) })
const pick = (f: ReturnType<typeof food>, line: string, slices = false) => {
  const p = pieceOf(f, line, slices)
  return p && [p.serving.label, p.per]
}

describe('which portion one of a food is', () => {
  it('counts what a portion already holds', () => {
    expect(pick(food('Raspberries, raw', { '1 cup': 123, '10 raspberries': 19 }), '10 raspberries')).toEqual(['10 raspberries', 10])
    expect(pick(food('Crackers', { '6 crackers': 28, '1 cracker': 4 }), '4 crackers')).toEqual(['1 cracker', 1])
    expect(pick(food('Riegel', { '2 Stück': 50 }, 'user'), '1 Riegel')).toEqual(['2 Stück', 2])
  })
  it('takes the whole, not a part of it, and asks when there is only a part', () => {
    expect(pick(food('Pineapple, raw', { '1 chunk': 18, '1 fruit': 905 }), '1 pineapple')).toEqual(['1 fruit', 1])
    expect(pick(food('Lobster', { '1 claw': 50, '1 lobster': 200 }), '1 lobster')).toEqual(['1 lobster', 1])
    expect(pick(food('Cauliflower, raw', { '1 floweret': 13, '1 piece': 12, '1 cup': 100 }), '1 cauliflower')).toBe(null)
    expect(pick(food('Potato, french fries', { '1 medium, raw, yields': 70, '1 fry, NS as to shape': 5 }), '10 french fries')).toEqual(['1 fry, NS as to shape', 1])
  })
  it('uses the portion that was named, or asks', () => {
    const pizza = food('Pizza, cheese', { '1 personal size pizza': 175, '1 piece, small pizza': 80, '1 piece, NFS': 119 })
    expect(pick(pizza, '1 pizza')).toEqual(['1 personal size pizza', 1])
    expect(pick(pizza, '1 Stück Pizza')).toEqual(['1 piece, NFS', 1])
    expect(pick(pizza, '2 slices of pizza', true)).toEqual(['1 piece, NFS', 1])
    expect(pick(food('Butter', { '1 pat': 5, '1 stick': 113 }), '1 stick butter')).toEqual(['1 stick', 1])
    expect(pick(food('Garlic, raw', { '1 clove': 3 }), '1 head of garlic')).toBe(null)
    const tuna = food('Fish, tuna, canned', { '1 large can': 255, '1 standard can': 115, '1 small can': 75 })
    expect(pick(tuna, '1 can tuna')).toEqual(['1 standard can', 1])
    expect(pick(tuna, '1 large can of tuna')).toEqual(['1 large can', 1])
    expect(pick(food('Energy drink (Red Bull)', { '1 can (16.9 fl oz)': 524, '1 can (8.4 fl oz)': 260, '1 fl oz': 31 }), '1 Red Bull')).toEqual(['1 can (8.4 fl oz)', 1])
    expect(pick(food('Fish, fish sticks', { '1 stick': 28 }), '3 fish sticks')).toEqual(['1 stick', 1])
  })
  it('knows bars by their usual size and drinks by theirs', () => {
    expect(pick(food('SNICKERS Bar', { '1 bar, fun size': 15, '1 bar (2 oz)': 57 }), '1 snickers')).toEqual(['1 bar (2 oz)', 1])
    const coffee = food('Coffee, brewed', { '1 fl oz': 30, '1 small': 360, '1 cup (8 fl oz)': 240, '1 large': 600 })
    expect(pick(coffee, '1 coffee')).toEqual(['1 cup (8 fl oz)', 1])
    expect(pick(coffee, '1 large coffee')).toEqual(['1 large', 1])
    expect(pick(food('Honey', { 'Guideline amount per fl oz of beverage': 3, '1 cup': 339 }), '1 honey')).toBe(null)
  })
  it('reads weights on a packet as weights, however they are spelled', () => {
    for (const label of ['100 grams', '30 GRM', '30 Gramm', '20 gramos', '150 grammi', '30 克', '2 ounces (56 g)', '8 onces', '250 millilitres', '240 MLT (1 cup)', '0.25 cup (30 g)', '2/3 cup (55 g)', '1/8 pizza (120 g)'])
      expect(pick(food('Granola', { [label]: 100 }, 'off'), '1 granola')).toEqual([label, 1])
    expect(pick(food('Cookies', { '3 cookies (30 g)': 30 }, 'off'), '6 cookies')).toEqual(['3 cookies (30 g)', 3])
  })
  it('does not take the whole for a piece of it, nor one berry for a bowl', () => {
    const pine = food('Pineapple, raw', { '1 fruit': 905 })
    expect(pick(pine, '1 Stück Ananas')).toBe(null)
    expect(pick(pine, '1 Ananas')).toEqual(['1 fruit', 1])
    const berry = food('Strawberries, raw', { '1 fruit': 18 })
    for (const l of ['1 bol de fraises', '1 Becher Erdbeeren', '1 punnet of strawberries']) expect(pick(berry, l)).toBe(null)
    expect(pick(food('Sushi roll', { '1 piece': 30, '1 serving': 200 }), '8 sushi')).toEqual(['1 piece', 1])
    const pizza = food('Pizza, cheese', { '1 personal size pizza': 175, '1 piece, small pizza': 80, '1 medium pizza (11-12" diameter)': 691, '1 small pizza (8-10" diameter)': 480 })
    expect(pick(pizza, '1 kleine Pizza')).toEqual(['1 small pizza (8-10" diameter)', 1])
    expect(pick(pizza, '1 medium pizza')).toEqual(['1 medium pizza (11-12" diameter)', 1])
  })
  it('leaves the portions of someone\'s own food alone', () => {
    for (const label of ['1 Tasse', '1 EL', '1 Dose (330 ml)', 'Flasche 500 ml', '1 pot de 125 g', '1 stick', '1 mini', '1 Stück'])
      expect(pick(food('Meins', { [label]: 100 }, 'user'), '1 Meins')).toEqual([label, 1])
    expect(pick(food('Meins', { '100 g': 100, '1 Stück': 40 }, 'user'), '2 Meins')).toEqual(['1 Stück', 1])
  })
})

it('reads a dozen, sizes and what a drink comes in', () => {
  const p = (l: string) => { const r = parseIngredientLine(l); return [r.amount, r.food] }
  expect(p('a dozen eggs')).toEqual([12, 'eggs'])
  expect(p('half a dozen eggs')).toEqual([6, 'eggs'])
  expect(p('2 Dutzend Eier')).toEqual([24, 'Eier'])
  expect(p('1/2 dozen eggs')).toEqual([6, 'eggs'])
  expect(p('half dozen oysters')).toEqual([6, 'oysters'])
  expect(p('three dozen oysters')).toEqual([36, 'oysters'])
  expect(p('deux douzaines d’huîtres')).toEqual([24, 'huîtres'])
  expect(p("une douzaine d'œufs")).toEqual([12, 'œufs'])
  expect(p('2 petites pommes')).toEqual([2, 'pommes'])
  expect(p('100 g petits pois')).toEqual([100, 'petits pois'])
  expect(p('1 manzana pequeña')).toEqual([1, 'manzana'])
  expect(p('1 großer Apfel')).toEqual([1, 'Apfel'])
  expect(p('1 bottle of beer')).toEqual([1, 'beer'])
  expect(p('1 Glas Wein')).toEqual([1, 'Wein'])
  expect(p('2 glass noodles')).toEqual([2, 'glass noodles'])
  expect(p('2 tbsp extra virgin olive oil')).toEqual([2, 'extra virgin olive oil'])
})
