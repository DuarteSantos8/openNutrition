import { describe, expect, it } from 'vitest'
import { sumNutrients } from '@/lib/nutrients/calc'
import { remaining } from '@/lib/remaining'

describe('remaining', () => {
  it('target minus eaten, with the share of the target reached', () => {
    const t = sumNutrients([{ nutrients: { energy: 600, protein: 45 } }, { nutrients: { energy: 900, protein: 30 } }])
    const r = remaining(t, { energy: 2400, protein: 160 })
    expect(r.energy).toEqual({ target: 2400, consumed: 1500, remaining: 900, percent: 63, partial: false, missingEntries: 0 })
    expect(r.protein).toEqual({ target: 160, consumed: 75, remaining: 85, percent: 47, partial: false, missingEntries: 0 })
  })

  it('an empty day is a real zero, as on Today', () => {
    const r = remaining(sumNutrients([]), { energy: 2000 })
    expect(r.energy).toMatchObject({ consumed: 0, remaining: 2000, percent: 0, partial: false })
  })

  it('a nutrient some entries do not state is partial: the remaining is an upper bound', () => {
    // the bento: only kcal and protein known; carbs come from another entry only
    const t = sumNutrients([{ nutrients: { energy: 600, protein: 45 } }, { nutrients: { energy: 300, protein: 10, carbohydrate: 40 } }])
    const r = remaining(t, { energy: 2000, carbohydrate: 250 })
    expect(r.carbohydrate).toEqual({ target: 250, consumed: 40, remaining: 210, percent: 16, partial: true, missingEntries: 1 })
  })

  it('a nutrient no entry states stays unknown, never zero', () => {
    const t = sumNutrients([{ nutrients: { energy: 600, protein: 45 } }])
    expect(remaining(t, { fat: 70 }).fat).toEqual({ target: 70, consumed: null, remaining: null, percent: null, partial: true, missingEntries: 1 })
  })

  it('going over gives a negative remaining; targets that are not set are left out; water is not a food total', () => {
    const r = remaining(sumNutrients([{ nutrients: { energy: 2600 } }]), { energy: 2400, water: 2500 })
    expect(r.energy?.remaining).toBe(-200)
    expect(Object.keys(r)).toEqual(['energy'])
  })

  it('no targets, nothing to compare', () => {
    expect(remaining(sumNutrients([{ nutrients: { energy: 100 } }]), null)).toEqual({})
  })

  // the combined total as getDay builds it: food plus what supplements add
  const withSupplement = (food: ReturnType<typeof sumNutrients>, code: 'sodium', amount: number) => ({ ...food, totals: { ...food.totals, [code]: (food.totals[code] ?? 0) + amount } })

  it('supplement nutrients count on a day without food', () => {
    const food = sumNutrients([])
    const r = remaining(withSupplement(food, 'sodium', 100), { sodium: 2300 }, food)
    expect(r.sodium).toMatchObject({ consumed: 100, partial: false, missingEntries: 0 })
  })

  it('a food that does not state sodium stays a gap after a supplement adds sodium', () => {
    const food = sumNutrients([{ nutrients: { energy: 500 } }])
    const r = remaining(withSupplement(food, 'sodium', 100), { sodium: 2300 }, food)
    expect(r.sodium).toMatchObject({ consumed: 100, partial: true, missingEntries: 1 })
  })
})
