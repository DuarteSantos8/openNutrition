import { describe, expect, it } from 'vitest'
import { libraryTemplate, mergeLibraries, nameKey, readLibrary } from '@/lib/import/library'
import { fitAmount, noChoices, recipeState, type LibraryPlan } from '@/lib/import/library-plan'
import { readExport } from '@/lib/import/parse'
import { decode } from '@/modules/imports/service'

const read = (csv: string) => readLibrary(csv)!
const HEAD = 'recipe,portions,cooked_weight_g,name,brand,amount,unit,grams,energy_kcal,protein_g,carbs_g,fat_g\n'

describe('the library file (#163)', () => {
  it('reads recipes row by row and foods of their own', () => {
    const l = read(`${HEAD}Moon soup,4,1450,Lentils,,300,g,,,,,\nmoon SOUP,,,Carrot,,3,piece,210,,,,\nMoon soup,,,,,,,,1400,80,190,32\n,,,Star biscuit,Example,2,piece,50,220,4,30,9\n`)
    expect(l.unread).toEqual([])
    expect(l.recipes).toHaveLength(1)
    expect(l.recipes[0]).toMatchObject({ name: 'Moon soup', portions: 4, cookedWeightG: 1450 })
    expect(l.recipes[0].lines.map((x) => [x.row, x.name, x.amount, x.unit, x.word, x.grams])).toEqual([[2, 'Lentils', 300, 'g', '', null], [3, 'Carrot', 3, null, 'piece', 210]])
    // the totals are for the whole recipe: one portion weighs 362.5 g and has a quarter of them
    expect(l.recipes[0].whole).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 362.5, unit: 'g' }] })
    expect((l.recipes[0].whole!.nutrients.energy! * 362.5) / 100).toBeCloseTo(350, 0)
    expect(l.foods[0]).toMatchObject({ name: 'Star biscuit', brand: 'Example', basis: { basisUnit: 'g', nutrients: { energy: 440, protein: 8 }, servings: [{ label: 'piece', quantity: 25, unit: 'g' }] } })
  })

  it('takes headers in any case, with spaces and units, semicolons and a decimal comma', () => {
    const l = read('Recipe;Portions;Name;Amount;Unit;Energy (kcal);Protein (g);Salt [g];Sodium (g)\n;;Quark cloud;100;g;66,5;12,125;;0,04\n;;Big batch;1.250,5;g;1.250;10;1,5;\n')
    expect(l.foods[0].basis.nutrients).toEqual({ energy: 66.5, protein: 12.125, sodium: 40 })
    expect(l.foods[1].basis.nutrients.energy).toBeCloseTo(99.96, 1)
    expect(l.foods[1].basis.nutrients.sodium).toBeCloseTo(47.98, 1)
  })

  it('never reads 0,125 as 125, nor 1,234 in a file with decimal points as 1.234', () => {
    expect(read('name;amount;unit;kcal\nA;0,125;kg;100\n').foods[0].basis.nutrients.energy).toBe(80)
    expect(read('name,amount,unit,kcal\nA,"1,234",g,1234.5\n').foods[0].basis.nutrients.energy).toBeCloseTo(100.04, 1)
  })

  it('reads amounts with the unit in the same cell, fractions, kJ and volumes', () => {
    const l = read(`recipe,name,amount,unit,grams,energy_kj\nR,Milk,2 dl,,,\nR,Onion,1/2,,40 g,\nR,Oil,2,EL,,\n,Tea,250,ml,,418.4\n`)
    expect(l.recipes[0].lines.map((x) => [x.amount, x.unit, x.grams])).toEqual([[200, 'ml', null], [0.5, null, 40], [2, 'tbsp', null]])
    expect(l.foods[0].basis).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 40 }, servings: [{ quantity: 250, unit: 'ml' }] })
  })

  it('a food without a weight is per portion, and grams next to 100 g are its portion', () => {
    const l = read(`${HEAD},,,Canteen plate,,1,portion,,640,30,70,22\n,,,Loose oats,,100,g,45,370,13,59,7\n`)
    expect(l.foods[0].basis).toMatchObject({ basisUnit: 'serving', nutrients: { energy: 640 } })
    expect(l.foods[1].basis).toMatchObject({ basisUnit: 'g', nutrients: { energy: 370 }, servings: [{ quantity: 45, unit: 'g' }] })
  })

  it('lists what it cannot read, with the row of the spreadsheet and the reason', () => {
    const l = read(`${HEAD},,,Only a name,,,,,,,,\n\n,,,No calories,,100,g,,,5,,\n,,,Too much,,1,piece,10,500,,,\n,,,,,100,g,,50,,,\n,,,Twin,,100,g,,50,,,\n,,,twin,,100,g,,60,,,\nBad,500,,Rice,,100,g,,,,,\nEmpty,2,,,,,,,,,,\n`)
    expect(l.unread.map((u) => [u.row, u.name, u.reason])).toEqual([
      [2, 'Only a name', 'numbers'], [4, 'No calories', 'energy'], [5, 'Too much', 'tooHigh'], [6, '', 'name'], [8, 'twin', 'twice'], [9, 'Bad', 'portions'], [10, 'Empty', 'empty'],
    ])
    expect(l.foods.map((f) => f.name)).toEqual(['Twin'])
  })

  it('keeps names in other scripts apart', () => {
    expect(nameKey('Борщ')).not.toBe(nameKey('Плов'))
    expect(read('name,amount,unit,kcal\nБорщ,100,g,50\nПлов,100,g,150\n').foods).toHaveLength(2)
  })

  it('leaves diaries and foreign files alone', () => {
    expect(readLibrary('a,b\n1,2\n')).toBeNull()
    expect(readLibrary('Date,Note\n2026-09-03,hi\n')).toBeNull()
    expect(readExport(libraryTemplate('en'))).toBeNull()
  })

  it('the same file picked twice is one library', () => {
    const csv = `${HEAD}Moon soup,2,,Lentils,,300,g,,,,,\n,,,Star biscuit,,100,g,,440,,,\n`
    const m = mergeLibraries([readLibrary(csv, 0)!, readLibrary(csv, 1)!])
    expect([m.recipes.length, m.recipes[0].lines.length, m.foods.length]).toEqual([1, 1, 1])
  })

  it.each(['en', 'de', 'zh-Hans'])('the template reads back without a word of complaint (%s)', (locale) => {
    const l = read('\uFEFF' + libraryTemplate(locale))
    expect(l.unread).toEqual([])
    expect(l.recipes[0]).toMatchObject({ name: 'Lentil stew', portions: 4, cookedWeightG: 1450 })
    expect(l.recipes[0].lines).toHaveLength(4)
    expect(l.foods).toHaveLength(4)
    expect(l.foods.find((f) => f.name === 'Seed crackers')!.basis.nutrients.protein).toBe(17.5)
    expect(l.foods[0].basis.nutrients).toMatchObject({ energy: 290, sodium: 5600 })
  })

  it('reads a file saved by Excel on Windows', () => {
    expect(decode(new Uint8Array([0x4d, 0xfc, 0x65, 0x73, 0x6c, 0x69]))).toBe('Müesli')
    expect(decode(new TextEncoder().encode('Müesli'))).toBe('Müesli')
  })
})

describe('amounts a food understands', () => {
  const egg = { basisUnit: 'g' as const, nutrients: { energy: 143 }, servings: [{ id: 'p1', label: '1 cup', quantity: 243, unit: 'g' as const }, { id: 'p2', label: '1 large', quantity: 50, unit: 'g' as const }] }
  const q = (amount: number | null, unit: string | null, word = '', grams: number | null = null) => ({ amount, unit, word, grams })
  it('takes the weight before a count, and one piece only where the food has one', () => {
    expect(fitAmount(egg, q(3, null, '', 180))).toEqual({ amount: 180, unit: 'g' })
    expect(fitAmount(egg, q(3, null, 'Stück'))).toEqual({ amount: 3, unit: 'serving:p2' })
    expect(fitAmount({ ...egg, servings: egg.servings.slice(0, 1) }, q(3, null, 'piece'))).toBeNull()
  })
  it('asks instead of guessing', () => {
    expect(fitAmount(egg, q(200, 'ml'))).toBeNull()
    expect(fitAmount(egg, q(1, null, 'can'))).toBeNull()
    expect(fitAmount(egg, q(1, null, 'portion'))).toBeNull()
    expect(fitAmount(egg, q(null, null))).toBeNull()
  })
})

describe('when a recipe is complete', () => {
  const food = { id: 'x', name: 'Lentils', brand: null, basis: { basisUnit: 'g' as const, nutrients: { energy: 350 } } }
  const line = (id: string, amount: number | null) => ({ id, row: 2, item: 'lentils', name: 'Lentils', brand: null, amount, unit: amount ? 'g' : null, word: '', grams: null })
  const plan = (sure: boolean, lines = [line('0:2', 100)]): LibraryPlan => ({
    recipes: [{ key: 'r', name: 'R', portions: 1, cookedWeightG: null, lines, whole: food.basis }],
    items: { lentils: { key: 'lentils', name: 'Lentils', brand: null, sure, food, row: null } },
    foods: [], lookalikes: [], have: [], unread: [],
  })
  const state = (p: LibraryPlan, c = noChoices()) => recipeState(p, p.recipes[0], c, {}).state
  it('an uncertain match waits for the person', () => {
    expect(state(plan(true))).toBe('recipe')
    expect(state(plan(false))).toBe('open')
    expect(state(plan(false), { ...noChoices(), items: { lentils: { use: 'food', id: 'x' } } })).toBe('recipe')
    expect(state(plan(false), { ...noChoices(), recipes: { r: 'food' } })).toBe('food')
  })
  it('a missing amount is asked for, and leaving every line out leaves no recipe', () => {
    const p = plan(true, [line('0:2', null)])
    expect(state(p)).toBe('open')
    expect(state(p, { ...noChoices(), lines: { '0:2': { amount: 80, unit: 'g' } } })).toBe('recipe')
    expect(state(p, { ...noChoices(), lines: { '0:2': 'out' } })).toBe('open')
  })
})
