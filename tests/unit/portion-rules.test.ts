import { describe, expect, it } from 'vitest'
import type { NutritionBasis, Serving } from '@/lib/nutrients/calc'
import {
  DEFAULT_PORTION_RULES,
  isGenericCatalogueServing,
  matchPortionRule,
  ruleForServingUnit,
  type PortionRule,
} from '@/lib/nutrients/portionRules'

const basis = (servings: Serving[], o: Partial<NutritionBasis> = {}): NutritionBasis => ({
  basisUnit: 'g',
  nutrients: {},
  servings,
  defaultServingId: servings[0]?.id ?? null,
  ...o,
})

describe('isGenericCatalogueServing', () => {
  it('flags reference servings, weight/volume units, and multi-item bundles', () => {
    expect(isGenericCatalogueServing({ id: 'p1', label: '1 reference serving', quantity: 50, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p2', label: '1 serving NLEA', quantity: 147, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p3', label: '1 cup', quantity: 158, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p4', label: '1 cup slices', quantity: 140, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p5', label: '2 tablespoon', quantity: 33.9, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p6', label: '1 oz', quantity: 28.4, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p7', label: '100 milliliter', quantity: 91, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p8', label: '5 tomatoes', quantity: 49.7, unit: 'g' })).toBe(true)
    expect(isGenericCatalogueServing({ id: 'p9', label: '3 pieces', quantity: 41.8, unit: 'g' })).toBe(true)
  })

  it('allows single countable portions', () => {
    expect(isGenericCatalogueServing({ id: 'p1', label: '1 egg whole without shell', quantity: 50.3, unit: 'g' })).toBe(false)
    expect(isGenericCatalogueServing({ id: 'p2', label: '1 Banana Peeled', quantity: 115, unit: 'g' })).toBe(false)
    expect(isGenericCatalogueServing({ id: 'p3', label: '1 slice', quantity: 28, unit: 'g' })).toBe(false)
    expect(isGenericCatalogueServing({ id: 'p4', label: '1 each medium', quantity: 178, unit: 'g' })).toBe(false)
    expect(isGenericCatalogueServing({ id: 'p5', label: 'large', quantity: 50, unit: 'g' })).toBe(false)
  })
})

describe('matchPortionRule — eggs', () => {
  it('matches USDA Foundation whole egg, egg white, and egg yolk', () => {
    const whole = basis([
      { id: 'p193781', label: '1 egg whole without shell', quantity: 50.3, unit: 'g' },
      { id: 'p312625', label: '1 reference serving', quantity: 50, unit: 'g' },
    ])
    const m = matchPortionRule(whole, { name: 'Eggs, Grade A, Large, egg whole', category: 'Dairy and Egg Products', source: 'usda' })
    expect(m?.rule.id).toBe('eggs')
    expect(m?.serving.id).toBe('p193781')
    expect(m?.amount).toBe(1)
    expect(m?.rule.step).toBe(1)
    expect(m?.rule.quickAmounts).toEqual([1, 2, 3, 4, 6])

    const white = basis([
      { id: 'p190538', label: '1 egg white', quantity: 34, unit: 'g' },
      { id: 'p312624', label: '1 reference serving', quantity: 50, unit: 'g' },
    ])
    expect(matchPortionRule(white, { name: 'Eggs, Grade A, Large, egg white' })?.serving.id).toBe('p190538')

    const yolk = basis([{ id: 'p192336', label: '1 egg yolk', quantity: 17, unit: 'g' }])
    expect(matchPortionRule(yolk, { name: 'Eggs, Grade A, Large, egg yolk' })?.serving.id).toBe('p192336')
  })

  it('prefers large egg over small/jumbo/cup on multi-size SR Legacy egg records', () => {
    const srEgg = basis([
      { id: 'p1', label: '1 cup', quantity: 243, unit: 'g' },
      { id: 'p2', label: '1 small', quantity: 38, unit: 'g' },
      { id: 'p3', label: '1 jumbo', quantity: 63, unit: 'g' },
      { id: 'p4', label: '1 large', quantity: 50, unit: 'g' },
      { id: 'p5', label: '1 medium', quantity: 44, unit: 'g' },
    ])
    const m = matchPortionRule(srEgg, { name: 'Egg, whole, raw, fresh' })
    expect(m?.rule.id).toBe('eggs')
    expect(m?.serving.id).toBe('p4')
  })

  it('does not match frozen/dried bulk egg products or non-egg dishes like eggplant/egg noodles', () => {
    const frozen = basis([
      { id: 'p1', label: '1 oz', quantity: 28.4, unit: 'g' },
      { id: 'p2', label: '1 reference serving', quantity: 50, unit: 'g' },
    ])
    expect(matchPortionRule(frozen, { name: 'Egg, whole, raw, frozen, pasteurized' })).toBeNull()

    const eggplant = basis([{ id: 'p1', label: '1 large', quantity: 548, unit: 'g' }])
    expect(matchPortionRule(eggplant, { name: 'Eggplant, raw' })).toBeNull()

    const noodles = basis([{ id: 'p1', label: '1 cup', quantity: 160, unit: 'g' }])
    expect(matchPortionRule(noodles, { name: 'Egg noodles, cooked' })).toBeNull()
  })
})

describe('matchPortionRule — whole fruits, slices, baked, discrete & vegetables', () => {
  it('picks whole fruit portions and prefers medium over cup/small/extra large', () => {
    const banana = basis([{ id: 'p1', label: '1 Banana Peeled', quantity: 115, unit: 'g' }])
    expect(matchPortionRule(banana, { name: 'Bananas, ripe and slightly ripe, raw' })?.serving.id).toBe('p1')

    const peach = basis([
      { id: 'p1', label: '1 fruit small (2-1/2" dia)', quantity: 147, unit: 'g' },
      { id: 'p2', label: '1 cup slices with skin', quantity: 154, unit: 'g' },
      { id: 'p3', label: '1 fruit large (2-3/4" dia)', quantity: 173, unit: 'g' },
      { id: 'p4', label: '1 fruit extra large (3" dia)', quantity: 225, unit: 'g' },
      { id: 'p5', label: '1 fruit medium (2-2/3" dia)', quantity: 161, unit: 'g' },
    ])
    expect(matchPortionRule(peach, { name: 'Peaches, yellow, raw' })?.serving.id).toBe('p5')

    const pear = basis([
      { id: 'p1', label: '1 cup slices', quantity: 140, unit: 'g' },
      { id: 'p2', label: '1 each medium', quantity: 178, unit: 'g' },
      { id: 'p3', label: '1 each large', quantity: 230, unit: 'g' },
    ])
    expect(matchPortionRule(pear, { name: 'Pears, raw, bartlett' })?.serving.id).toBe('p2')

    const orange = basis([
      { id: 'p1', label: '1 cup sections no membranes', quantity: 165, unit: 'g' },
      { id: 'p2', label: '1 each 2-7/8" dia', quantity: 140, unit: 'g' },
    ])
    expect(matchPortionRule(orange, { name: 'Oranges, raw, navels' })?.serving.id).toBe('p2')

    const apple = basis([
      { id: 'p1', label: '1 cup sliced', quantity: 109, unit: 'g' },
      { id: 'p2', label: '1 small', quantity: 149, unit: 'g' },
      { id: 'p3', label: '1 medium', quantity: 182, unit: 'g' },
    ])
    expect(matchPortionRule(apple, { name: 'Apples, raw, with skin' })?.serving.id).toBe('p3')
  })

  it('excludes melons, juices, sauces, and banana peppers from whole-fruit matching', () => {
    const cantaloupe = basis([
      { id: 'p1', label: '1 each medium (about 5" dia)', quantity: 552, unit: 'g' },
      { id: 'p2', label: '1 cup cubes', quantity: 160, unit: 'g' },
    ])
    expect(matchPortionRule(cantaloupe, { name: 'Melons, cantaloupe, raw' })).toBeNull()

    const pepper = basis([{ id: 'p1', label: '1 each', quantity: 33, unit: 'g' }])
    expect(matchPortionRule(pepper, { name: 'Peppers, banana or Hungarian wax, seeded, raw' })).toBeNull()

    const sauce = basis([{ id: 'p1', label: '1 each', quantity: 140, unit: 'g' }])
    expect(matchPortionRule(sauce, { name: 'Applesauce, unsweetened' })).toBeNull()
  })

  it('matches slices of bread, cheese, and deli meat and prefers regular over thin', () => {
    const bread = basis([
      { id: 'p1', label: '1 slice', quantity: 28, unit: 'g' },
      { id: 'p2', label: '1 oz', quantity: 28.4, unit: 'g' },
    ])
    expect(matchPortionRule(bread, { name: 'Bread, whole-wheat' })?.serving.id).toBe('p1')

    const swiss = basis([
      { id: 'p1', label: '1 slice thin', quantity: 10.9, unit: 'g' },
      { id: 'p2', label: '1 slice regular', quantity: 21.9, unit: 'g' },
    ])
    expect(matchPortionRule(swiss, { name: 'Cheese, swiss' })?.serving.id).toBe('p2')
  })

  it('matches cookies, tortillas, sausage links (beating package), and discrete items', () => {
    const cookie = basis([{ id: 'p1', label: '1 cookie', quantity: 27, unit: 'g' }])
    expect(matchPortionRule(cookie, { name: 'Cookies, oatmeal, soft, with raisins' })?.serving.id).toBe('p1')

    const tortilla = basis([{ id: 'p1', label: '1 medium', quantity: 45, unit: 'g' }])
    expect(matchPortionRule(tortilla, { name: 'Tortillas, flour' })?.serving.id).toBe('p1')

    const sausage = basis([
      { id: 'p1', label: '1 package', quantity: 450, unit: 'g' },
      { id: 'p2', label: '1 link', quantity: 27.9, unit: 'g' },
    ])
    expect(matchPortionRule(sausage, { name: 'Sausage, turkey, breakfast links, mild, raw' })?.serving.id).toBe('p2')

    const chorizo = basis([
      { id: 'p1', label: '1 link long', quantity: 186, unit: 'g' },
      { id: 'p2', label: '1 cup ground', quantity: 185, unit: 'g' },
      { id: 'p3', label: '1 link medium', quantity: 80.4, unit: 'g' },
    ])
    expect(matchPortionRule(chorizo, { name: 'Sausage, pork, chorizo, link or ground' })?.serving.id).toBe('p3')
  })

  it('keeps bulk meat cuts, grains, dairy cups, and oils on weight/volume', () => {
    const breast = basis([{ id: 'p1', label: '1 piece', quantity: 174, unit: 'g' }])
    expect(matchPortionRule(breast, { name: 'Chicken, broiler or fryers, breast, skinless, boneless' })).toBeNull()

    const roast = basis([{ id: 'p1', label: '1 roast raw', quantity: 788, unit: 'g' }])
    expect(matchPortionRule(roast, { name: 'Beef, round, top round roast' })).toBeNull()

    const fillet = basis([{ id: 'p1', label: '1 fillet', quantity: 176, unit: 'g' }])
    expect(matchPortionRule(fillet, { name: 'Fish, haddock, raw' })).toBeNull()

    const rice = basis([{ id: 'p1', label: '1 cup', quantity: 158, unit: 'g' }])
    expect(matchPortionRule(rice, { name: 'Rice, white, cooked' })).toBeNull()

    const milk = basis([{ id: 'p1', label: '1 cup', quantity: 249, unit: 'g' }])
    expect(matchPortionRule(milk, { name: 'Milk, whole' })).toBeNull()
  })
})

describe('ruleForServingUnit & custom rule extensibility', () => {
  it('resolves the governing rule for an active serving unit', () => {
    const egg = basis([{ id: 'p193781', label: '1 egg whole without shell', quantity: 50.3, unit: 'g' }])
    expect(ruleForServingUnit(egg, 'serving:p193781', { name: 'Eggs, Grade A, Large, egg whole' })?.id).toBe('eggs')
    expect(ruleForServingUnit(egg, 'g', { name: 'Eggs, Grade A, Large, egg whole' })).toBeNull()
  })

  it('supports prepending or supplying custom PortionRule definitions', () => {
    const customRule: PortionRule = {
      id: 'coffee-pod',
      defaultAmount: 2,
      matchServing: (s) => /\bpod\b/i.test(s.label),
    }
    const coffee = basis([{ id: 'p1', label: '1 pod', quantity: 6, unit: 'g' }])
    expect(matchPortionRule(coffee)).toBeNull()
    const m = matchPortionRule(coffee, {}, [customRule, ...DEFAULT_PORTION_RULES])
    expect(m?.rule.id).toBe('coffee-pod')
    expect(m?.amount).toBe(2)
  })
})
